// Bounded, opt-in audio stream on an existing muted AI-owned tab.
// Each WebM chunk is part of ONE container; consumers concatenate in sequence.
export async function streamPage(action,opt){
 const key='__vibeAudioStreamR2',now=()=>performance.now();
 let s=globalThis[key];
 const b64=async blob=>{const b=new Uint8Array(await blob.arrayBuffer());let a='';for(let i=0;i<b.length;i+=8192)a+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(a)};
 const error=e=>({error:String(e?.message??e).slice(0,240)});
 function dispose(x,drop=false){
  if(!x)return;clearTimeout(x.timer);clearTimeout(x.expire);
  if(drop){x.parts=[];x.bytes=0;x.aborted=true}
  if(x.rec?.state!=='inactive'){try{x.rec.stop()}catch{}}
  for(const track of x.stream?.getTracks()??[])track.stop();
  for(const track of x.source?.getTracks()??[])track.stop();
  if(drop&&globalThis[key]===x)delete globalThis[key];
 }
 if(action==='start'){
  if(s)return {error:'Previous stream still exists; stop and drain first'};
  const media=[...document.querySelectorAll('audio,video')][opt.index];
  if(!media||media.paused||media.ended||typeof media.captureStream!=='function')return {error:'Select an already playing media element'};
  let source,stream,rec;
  try{
   source=media.captureStream();const tracks=source.getAudioTracks();
   if(!tracks.length)throw Error('No capturable audio track');
   stream=new MediaStream(tracks.map(t=>t.clone()));
   const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus'].find(x=>MediaRecorder.isTypeSupported(x));
   if(!mime)throw Error('Browser Opus recorder unsupported');
   rec=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:opt.bitrate*1000,audioBitrateMode:opt.bitrateMode});
   s={id:opt.id,media,source,stream,rec,mime:rec.mimeType,parts:[],bytes:0,total:0,seq:0,readSeq:0,started:now(),limit:opt.maxSeconds*1000,done:false,aborted:false,err:null,signal:[],actualBitrate:rec.audioBitsPerSecond,actualMode:rec.audioBitrateMode??null};
   globalThis[key]=s;s.stopPromise=new Promise(r=>s.stopResolve=r);s.trackSettings=tracks[0].getSettings?.()??{};
   const notify=()=>{for(const fn of s.signal.splice(0))fn()};
   const finish=()=>{if(s.rec.state!=='inactive'){try{s.rec.stop()}catch{}}};
   rec.ondataavailable=ev=>{
    if(s.aborted)return;
    if(ev.data.size){
     if(s.bytes+ev.data.size>700000||s.total+ev.data.size>1800000){s.err='Stream buffer or total limit reached';dispose(s,true);notify();return}
     s.parts.push({seq:s.seq++,blob:ev.data});s.bytes+=ev.data.size;s.total+=ev.data.size;
    }
    notify();if(now()-s.started>=s.limit)finish();
   };
   rec.onerror=ev=>{s.err=String(ev.error?.message??'MediaRecorder error');finish();notify()};
   rec.onstop=()=>{s.done=true;s.stopResolve?.();clearTimeout(s.timer);for(const t of [...stream.getTracks(),...source.getTracks()])t.stop();notify();if(!s.aborted)s.expire=setTimeout(()=>dispose(s,true),15000)};
   for(const t of stream.getAudioTracks())t.addEventListener('ended',finish,{once:true});
   rec.start(opt.chunkMs);s.timer=setTimeout(finish,s.limit);
   return {streamId:s.id,mimeType:s.mime,format:'container-chunks',requestedBitrateKbps:opt.bitrate,encoderBitrateKbps:s.actualBitrate/1000,bitrateMode:s.actualMode,maxSeconds:opt.maxSeconds,chunkMs:opt.chunkMs,captureSampleRate:s.trackSettings.sampleRate??null,captureChannels:s.trackSettings.channelCount??null};
  }catch(e){if(s)dispose(s,true);else{stream?.getTracks().forEach(t=>t.stop());source?.getTracks().forEach(t=>t.stop())}return error(e)}
 }
 if(!s||s.id!==opt.id)return {error:'Stream expired or unavailable'};
 if(action==='abort'){dispose(s,true);return {aborted:true}}
 if(action==='stop'){
  if(s.rec.state!=='inactive')try{s.rec.stop()}catch(e){return error(e)}
  if(!s.done)await Promise.race([s.stopPromise,new Promise(r=>setTimeout(r,800))]);
 }
 if(action==='read'&&!s.parts.length&&!s.done&&opt.waitMs>0)await Promise.race([new Promise(r=>s.signal.push(r)),new Promise(r=>setTimeout(r,opt.waitMs))]);
 if(s.aborted||s.err)return {error:s.err??'Stream aborted'};
 const meta=()=>({streamId:s.id,mimeType:s.mime,format:'container-chunks',recording:!s.done,elapsedMs:Math.round(now()-s.started),totalBytes:s.total,queuedBytes:s.bytes,nextSequence:s.readSeq,encoderBitrateKbps:s.actualBitrate/1000,bitrateMode:s.actualMode});
 if(action!=='read')return meta();
 const parts=[];let size=0;
 while(s.parts.length&&size+s.parts[0].blob.size<=opt.maxBytes){const x=s.parts.shift();s.bytes-=x.blob.size;size+=x.blob.size;parts.push({sequence:x.seq,bytes:x.blob.size,data:await b64(x.blob)});s.readSeq=x.seq+1;}
 if(!parts.length&&s.parts.length)return {error:'Single chunk exceeds read limit; increase maxBytes'};
 const out={...meta(),chunks:parts,bytes:size,endOfStream:s.done&&!s.parts.length};
 if(out.endOfStream)dispose(s,true);
 return out;
}

export function createAudioStreams(api,guard){
 const sessions=new Map();
 const exec=async(s,action,opt={})=>{
  const r=await api.scripting.executeScript({target:{tabId:s.tabId,documentIds:[s.doc]},world:'ISOLATED',func:streamPage,args:[action,{id:s.id,...opt}]});
  if(r.length!==1||r[0].documentId!==s.doc||!r[0].result)throw Error('Stream document changed');
  const x=r[0].result;if(x.error)throw Error(x.error);return x;
 };
 const remove=s=>{if(sessions.get(s.tabId)===s)sessions.delete(s.tabId);clearTimeout(s.timer)};
 const abort=async s=>{s.invalid=true;remove(s);await exec(s,'abort').catch(()=>{})};
 const invalidate=id=>{const s=sessions.get(id);if(s)void abort(s)};
 api.tabs.onActivated?.addListener(({tabId})=>invalidate(tabId));
 api.tabs.onUpdated?.addListener((id,c)=>{if(c.url!==undefined||c.pendingUrl!==undefined||c.status==='loading'||c.discarded||c.frozen||c.mutedInfo?.muted===false)invalidate(id)});
 api.tabs.onRemoved?.addListener(invalidate);
 async function run(a){
  const {tabId,action,frameId=0,index=0,bitrate=48,bitrateMode='variable',maxSeconds=20,chunkMs=500,maxBytes=256000,waitMs=300}=a;
  if(!['stream_start','stream_read','stream_stop','stream_status'].includes(action))throw Error('Invalid stream action');
  if(action==='stream_start'){
   if(sessions.size>=2||sessions.has(tabId))throw Error('Audio stream limit: two tabs, one per tab');
   if(!Number.isInteger(maxSeconds)||maxSeconds<1||maxSeconds>30||!Number.isInteger(chunkMs)||chunkMs<250||chunkMs>2000||!Number.isInteger(bitrate)||bitrate<12||bitrate>256)throw Error('Invalid stream limits');
   const identity=await guard(api,tabId);if(!identity.muted)throw Error('Tab must already be muted');
   const f=await api.webNavigation.getFrame({tabId,frameId});if(!f?.documentId||!/^https?:\/\//.test(f.url))throw Error('HTTP(S) frame required');
   const s={tabId,identity,doc:f.documentId,id:crypto.randomUUID(),invalid:false};sessions.set(tabId,s);
   s.timer=setTimeout(()=>void abort(s),(maxSeconds+16)*1000);
   try{const out=await exec(s,'start',{index,bitrate,bitrateMode,maxSeconds,chunkMs});const after=await guard(api,tabId,identity);if(!after.muted||s.invalid)throw Error('Tab state changed during stream start');return {...out,tabId,frameId,tabMuted:true}}catch(e){await abort(s);throw e}
  }
  const s=sessions.get(tabId);if(!s||s.id!==a.streamId||s.invalid)throw Error('Unknown stream ID for this tab');
  try{
   const before=await guard(api,tabId,s.identity);if(!before.muted)throw Error('Tab mute changed');
   if(!Number.isInteger(maxBytes)||maxBytes<16000||maxBytes>400000||!Number.isInteger(waitMs)||waitMs<0||waitMs>1000)throw Error('Invalid read limits');
   const op=action.slice(7),out=await exec(s,op,{maxBytes,waitMs});
   const after=await guard(api,tabId,s.identity);if(!after.muted||s.invalid)throw Error('Tab state changed during stream');
   if(out.endOfStream)remove(s);
   return {...out,tabId,tabMuted:true};
  }catch(e){await abort(s);throw e}
 }
 async function record(a){
  const seconds=a.seconds??3,start=await run({...a,action:'stream_start',maxSeconds:Math.ceil(seconds),chunkMs:250});
  const id=start.streamId;try{
   await new Promise(r=>setTimeout(r,seconds*1000+100));
   await run({...a,action:'stream_stop',streamId:id});
   const parts=[];let total=0,last;
   for(let i=0;i<8;i++){last=await run({...a,action:'stream_read',streamId:id,maxBytes:400000,waitMs:500});for(const p of last.chunks){const b=Uint8Array.from(atob(p.data),c=>c.charCodeAt(0));parts.push(b);total+=b.length}if(last.endOfStream)break}
   if(!last?.endOfStream||!total||total>700000)throw Error('Incomplete or empty recording');
   const all=new Uint8Array(total);let pos=0;for(const b of parts){all.set(b,pos);pos+=b.length}
   let str='';for(let i=0;i<all.length;i+=8192)str+=String.fromCharCode(...all.subarray(i,i+8192));
   return {tabId:a.tabId,frameId:a.frameId??0,tabMuted:true,source:'live-media',codec:'opus',mimeType:start.mimeType.split(';')[0],bytes:total,encoding:'base64',data:btoa(str),seconds,elapsedMs:last.elapsedMs,captureSampleRate:start.captureSampleRate,captureChannels:start.captureChannels,encoderBitrateKbps:start.encoderBitrateKbps,bitrateMode:start.bitrateMode};
  }finally{const s=sessions.get(a.tabId);if(s?.id===id)await abort(s)}
 }
 return {run,record};
}
