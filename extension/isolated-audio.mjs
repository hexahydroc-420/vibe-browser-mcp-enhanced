// Bounded offline PCM extraction. Compression occurs in the local gateway, not the remote transport.
export async function extractAudio(index,seconds,offset,delivery,sampleRate=16000,requestedChannels=1){
 const e=[...document.querySelectorAll('audio,video')][index];if(!e)return {error:'Media element not found'};
 let url;try{url=new URL(e.currentSrc||e.src,location.href)}catch{return {error:'No direct media URL'}}
 if(url.origin!==location.origin||!['http:','https:'].includes(url.protocol)||url.username||url.password)return {error:'Only same-origin direct media URLs supported'};
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),8000);
 try{
  const res=await fetch(url.href,{credentials:'same-origin',redirect:'error',signal:ctrl.signal});
  if(!res.ok||!/^audio\//i.test(res.headers.get('content-type')||''))throw Error('Direct resource is not a supported audio file');
  const limit=8*1024*1024;if(Number(res.headers.get('content-length'))>limit)throw Error('Audio source exceeds 8 MiB limit');
  const rd=res.body.getReader(),chunks=[];let len=0;
  while(true){const {done,value}=await rd.read();if(done)break;len+=value.length;if(len>limit){await rd.cancel();throw Error('Audio source exceeds 8 MiB limit')}chunks.push(value)}
  if(!len)throw Error('Empty audio source');const bytes=new Uint8Array(len);let pos=0;for(const b of chunks){bytes.set(b,pos);pos+=b.length}
  const ctx=new OfflineAudioContext(1,1,sampleRate),data=await ctx.decodeAudioData(bytes.buffer);
  if(!data.length||offset>=data.duration)throw Error('Offset outside media duration');
  const start=Math.floor(offset*data.sampleRate),n=Math.min(Math.floor(seconds*data.sampleRate),data.length-start),channels=Array.from({length:data.numberOfChannels},(_,i)=>data.getChannelData(i)),nc=requestedChannels!==1&&channels.length>1?2:1;
  const wav=new Uint8Array(44+n*2*nc),dv=new DataView(wav.buffer),ascii=(p,s)=>{for(let i=0;i<s.length;i++)wav[p+i]=s.charCodeAt(i)};
  ascii(0,'RIFF');dv.setUint32(4,wav.length-8,true);ascii(8,'WAVEfmt ');dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,nc,true);dv.setUint32(24,data.sampleRate,true);dv.setUint32(28,data.sampleRate*2*nc,true);dv.setUint16(32,2*nc,true);dv.setUint16(34,16,true);ascii(36,'data');dv.setUint32(40,n*2*nc,true);
  let peak=0,sq=0,crossings=0,last=0;
  for(let i=0;i<n;i++){let mix=0;for(const c of channels)mix+=c[start+i]/channels.length;if(i>0&&last<=0&&mix>0)crossings++;last=mix;
    for(let j=0;j<nc;j++){const v=nc===1?mix:channels[j][start+i];peak=Math.max(peak,Math.abs(v));sq+=v*v;dv.setInt16(44+(i*nc+j)*2,Math.round(Math.max(-1,Math.min(1,v))*32767),true)}}
  const result={source:'direct-offline',mimeType:'audio/wav',sampleRate:data.sampleRate,channels:nc,sourceChannels:data.numberOfChannels,sourceDuration:data.duration,offset,seconds:n/data.sampleRate,bytes:wav.length,peak,rms:Math.sqrt(sq/(n*nc)),zeroCrossingHz:crossings/(n/data.sampleRate),signalMeasured:true,nextOffset:start+n<data.length?(start+n)/data.sampleRate:null};
  if(delivery==='base64'){let s='';for(let i=0;i<wav.length;i+=8192)s+=String.fromCharCode(...wav.subarray(i,i+8192));result.encoding='base64';result.data=btoa(s)}
  return result;
 }catch(e){return {error:String(e.message).slice(0,240)}}finally{clearTimeout(timer)}
}
