import {createAudioStreams} from "./isolated-stream.mjs";
import {extractAudio} from "./isolated-audio.mjs";
import {domStep} from "./isolated-dom.mjs";
// Dedicated, bounded, background-only Vibe inputs. No OS input or arbitrary code.
export const REV='2026-12-14-audio-r2';
const KEY='vibeTabLifecycleSessionV1', sleep=ms=>new Promise(r=>setTimeout(r,ms));
const BUTTON={left:1,right:2,middle:4};
const MOD={Alt:1,Control:2,Meta:4,Shift:8};
const NAMED={Enter:13,Tab:9,Escape:27,Backspace:8,Delete:46,ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,Home:36,End:35,PageUp:33,PageDown:34,Space:32};
const fail=m=>{throw Error(m)};
function keyDef(key,mask=0){
 if(Object.hasOwn(MOD,key))return {key,code:key+'Left',windowsVirtualKeyCode:{Alt:18,Control:17,Meta:91,Shift:16}[key]};
 if(Object.hasOwn(NAMED,key))return {key:key==='Space'?' ':key,code:key,windowsVirtualKeyCode:NAMED[key],...(key==='Space'?{text:' '}:key==='Enter'?{text:'\r'}:{})};
 if(!/^[a-zA-Z0-9]$/.test(key))fail('Unsupported key; use text for Unicode');
 const u=key.toUpperCase(),k=mask&8?u:key.toLowerCase();
 return {key:k,code:/[A-Z]/.test(u)?'Key'+u:'Digit'+u,windowsVirtualKeyCode:u.charCodeAt(0),...(!(mask&7)?{text:k}:{})};
}
const finite=(n,lo,hi)=>typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi;
const points=(s)=>finite(s.x,0,20000)&&finite(s.y,0,20000);
export function validateSteps(steps){
 if(!Array.isArray(steps)||steps.length<1||steps.length>40)fail('1–40 steps required');
 let buttons=0,held=new Set(),wait=0,text=0;
 for(const s of steps){
  if(!s||typeof s!=='object')fail('Invalid step');
  const a=s.action;
  if(['move','down','up','click','wheel','touch'].includes(a)&&!points(s))fail('Invalid viewport coordinates');
  if(['down','up','click'].includes(a)){
   const b=BUTTON[s.button??'left'];if(!Object.hasOwn(BUTTON,s.button??'left'))fail('Invalid button');
   if(a==='down'){if(buttons&b)fail('Duplicate button down');buttons|=b}
   if(a==='up'){if(!(buttons&b))fail('Button not held');buttons&=~b}
   if(a==='click'&&buttons)fail('Click while button held');
   if(s.count!==undefined&&![1,2].includes(s.count))fail('Invalid click count');
  }else if(a==='wheel'){if(!finite(s.dx??0,-3000,3000)||!finite(s.dy??0,-3000,3000))fail('Invalid wheel')}
  else if(['keyDown','keyUp','key'].includes(a)){
   keyDef(s.key??'');
   if(a==='keyDown'){if(held.has(s.key))fail('Duplicate key down');held.add(s.key)}
   if(a==='keyUp'){if(!held.delete(s.key))fail('Key not held')}
   if(a==='key'&&held.has(s.key))fail('Key already held');
   if(a==='key'&&Object.hasOwn(MOD,s.key))fail('Use keyDown/keyUp for modifier');
   // Do not invoke native browser clipboard, browser shortcuts or OS actions.
   if((held.has('Control')||held.has('Meta')||held.has('Alt'))&&!(Object.hasOwn(MOD,s.key))&&!['a','A','z','Z','y','Y','ArrowLeft','ArrowRight','Backspace','Delete'].includes(s.key))fail('Restricted modifier chord; use virtual copy/paste');
  }else if(a==='text'){if(typeof s.text!=='string'||s.text.length>4000||(text+=s.text.length)>8000)fail('Text limit')}
  else if(a==='wait'){if(!finite(s.ms,0,1000)||(wait+=s.ms)>3000)fail('Wait limit')}
  else if(!['move','touch','copy','paste'].includes(a))fail('Unsupported step');
 }
 if(buttons||held.size)fail('All pressed keys/buttons must be released within sequence');
 return steps;
}
async function guarded(api,tabId,identity=null){
 if(!Number.isSafeInteger(tabId)||tabId<0)fail('Explicit tabId required');
 const [t,s,f]=await Promise.all([api.tabs.get(tabId),api.storage.session.get(KEY),api.webNavigation.getFrame({tabId,frameId:0})]);
 if(!s[KEY]?.[tabId]?.owned||s[KEY][tabId].adopted||t.active||t.highlighted||t.pinned||t.incognito||t.discarded||t.frozen||t.pendingUrl||t.status!=='complete'||!/^https?:\/\//.test(t.url||'')||!f?.documentId)fail('Only ready, background, AI-created HTTP(S) tabs allowed');
 if(identity&&(identity.doc!==f.documentId||identity.url!==t.url))fail('Tab changed during operation');
 return {doc:f.documentId,url:t.url,muted:t.mutedInfo?.muted===true};
}
export function createIsolatedRuntime(api,cdp){
 const locks=new Set(),streams=createAudioStreams(api,guarded);
 async function run(id,fn){if(locks.has(id))fail('Tab operation already running');locks.add(id);try{return await fn()}finally{locks.delete(id)}}
 async function input({tabId,steps,engine='dom',frameId=0}){
  validateSteps(steps);
  return run(tabId,async()=>{
   const identity=await guarded(api,tabId);
   if(engine==='dom'){
    const frame=await api.webNavigation.getFrame({tabId,frameId});if(!frame?.documentId||!/^https?:\/\//.test(frame.url))fail('HTTP(S) frame required');
    let state={buttons:0,held:[],clip:''},done=0;
    for(const s of steps){await guarded(api,tabId,identity);if(s.action==='wait'){await sleep(s.ms)}else{const r=await api.scripting.executeScript({target:{tabId,documentIds:[frame.documentId]},world:'ISOLATED',func:domStep,args:[s,state]});if(r.length!==1||r[0].documentId!==frame.documentId||!r[0].result)fail('DOM step failed or document changed');state=r[0].result}done++}
    await guarded(api,tabId,identity);
    return {ok:true,tabId,steps:done,virtualClipboardChars:state.clip.length,engine:'dom',trustedEvents:false,revision:REV};
   }
   if(engine!=='cdp'||frameId!==0)fail('CDP supports main viewport only');
   let buttons=0,x=0,y=0,held=new Map(),clip='',done=0,touch=false,attached=false;
   const send=(m,p)=>cdp.send(tabId,m,p);
   const mask=()=>[...held.keys()].reduce((v,k)=>v|(MOD[k]||0),0);
   const mouse=(type,button='none',extra={})=>send('Input.dispatchMouseEvent',{type,x,y,button,buttons,modifiers:mask(),...extra});
   const key=(type,k,def)=>send('Input.dispatchKeyEvent',{...def,type,modifiers:mask(),...(type==='keyUp'?{text:undefined}:{})});
   try{
    attached=await cdp.acquire(tabId);await send("Emulation.setFocusEmulationEnabled",{enabled:true});
    for(const s of steps){
     await guarded(api,tabId,identity);
     if(points(s)){x=s.x;y=s.y}
     const a=s.action,b=s.button??'left';
     if(a==='move')await mouse('mouseMoved');
     else if(a==='down'){buttons|=BUTTON[b];await mouse('mousePressed',b,{clickCount:s.count??1})}
     else if(a==='up'){buttons&=~BUTTON[b];try{await mouse('mouseReleased',b,{clickCount:s.count??1})}catch(e){buttons|=BUTTON[b];throw e}}
     else if(a==='click'){await mouse('mouseMoved');for(let n=1;n<=(s.count??1);n++){buttons|=BUTTON[b];await mouse('mousePressed',b,{clickCount:n});buttons&=~BUTTON[b];try{await mouse('mouseReleased',b,{clickCount:n})}catch(e){buttons|=BUTTON[b];throw e}}}
     else if(a==='wheel')await mouse('mouseWheel','none',{deltaX:s.dx??0,deltaY:s.dy??0});
     else if(a==='touch'){touch=true;await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}],modifiers:mask()});await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],modifiers:mask()});touch=false}
     else if(a==='keyDown'||a==='key'){const def=keyDef(s.key,mask());held.set(s.key,def);await key('keyDown',s.key,def);if(a==='key'){await key('keyUp',s.key,def);held.delete(s.key)}}
     else if(a==='keyUp'){await key('keyUp',s.key,held.get(s.key));held.delete(s.key)}
     else if(a==='text'||a==='paste'){await send('Input.insertText',{text:a==='paste'?clip:s.text})}
     else if(a==='copy'){const r=await send('Runtime.evaluate',{expression:"(()=>{let e=document.activeElement;if(e?.type==='password')return '';if(e&&typeof e.selectionStart==='number')return e.value.slice(e.selectionStart,e.selectionEnd).slice(0,4000);return String(getSelection()).slice(0,4000)})()",returnByValue:true});clip=String(r?.result?.value??'').slice(0,4000)}
     else if(a==='wait')await sleep(s.ms);
     done++;
    }
    await guarded(api,tabId,identity);
    return {ok:true,tabId,steps:done,virtualClipboardChars:clip.length,engine:'cdp',trustedEvents:true,revision:REV};
   }finally{
    if(touch)await send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]}).catch(()=>{});
    for(const [k,def] of [...held].reverse()){await key('keyUp',k,def).catch(()=>{});held.delete(k)}
    for(const b of Object.keys(BUTTON))if(buttons&BUTTON[b]){buttons&=~BUTTON[b];await mouse('mouseReleased',b,{clickCount:1}).catch(()=>{})}
    await send("Emulation.setFocusEmulationEnabled",{enabled:false}).catch(()=>{});if(attached)await cdp.release(tabId).catch(()=>{});
   }
  })
 }
 async function audio({tabId,action,seconds=3,index=0,frameId=0,offset=0,delivery='analysis',sampleRate=16000,channels=1,bitrate=64,bitrateMode='variable',streamId,maxSeconds=20,chunkMs=500,maxBytes=256000,waitMs=300}){
  if(!['status','record','play','pause','extract','stream_start','stream_read','stream_stop','stream_status'].includes(action)||!Number.isInteger(index)||index<0||index>50||!Number.isInteger(frameId)||frameId<0||!finite(seconds,1,10)||!finite(offset,0,86400)||!['analysis','base64'].includes(delivery)||![16000,24000,48000].includes(sampleRate)||![0,1,2].includes(channels)||!Number.isInteger(bitrate)||bitrate<12||bitrate>256||!['variable','constant'].includes(bitrateMode))fail('Invalid audio arguments');
  return run(tabId,async()=>{
   if(action.startsWith('stream_'))return streams.run({tabId,action,frameId,index,bitrate,bitrateMode,streamId,maxSeconds,chunkMs,maxBytes,waitMs});
   if(action==='record'){const result=await streams.record({tabId,frameId,index,bitrate,bitrateMode,seconds});if(delivery==='analysis')delete result.data;return {revision:REV,...result};}
   const identity=await guarded(api,tabId);
   if(['record','play','pause'].includes(action)&&!identity.muted)fail('Tab must already be muted; no audio captured');
   const frame=await api.webNavigation.getFrame({tabId,frameId});if(!frame?.documentId||!/^https?:\/\//.test(frame.url))fail('HTTP(S) frame required');
   if(action==='extract'){const out=await api.scripting.executeScript({target:{tabId,documentIds:[frame.documentId]},world:'ISOLATED',func:extractAudio,args:[index,seconds,offset,delivery,sampleRate,channels]});await guarded(api,tabId,identity);if(out.length!==1||out[0].documentId!==frame.documentId||!out[0].result)fail('Audio source extraction failed');if(out[0].result.error)fail(out[0].result.error);return {tabId,frameId,tabMuted:identity.muted,revision:REV,...out[0].result}}if(action==='play'||action==='pause'){
    if(frameId!==0)fail('Playback control supports the main frame only');
    const acquired=await cdp.acquire(tabId);
    try{
     if(!(await guarded(api,tabId,identity)).muted)fail('Tab must be muted');
     const expression=`(async()=>{const e=document.querySelectorAll('audio,video')[${index}];if(!e)throw Error('Media not found');${action==='play'?'await Promise.race([e.play(),new Promise((_,r)=>setTimeout(()=>r(Error("Playback did not start")),2500))])':'e.pause()'};return {paused:e.paused,position:e.currentTime}})()`;
     const result=await cdp.send(tabId,'Runtime.evaluate',{expression,awaitPromise:true,userGesture:action==='play',returnByValue:true});
     const after=await guarded(api,tabId,identity);if(!after.muted)fail('Tab mute changed');if(result?.exceptionDetails||!result?.result?.value)fail('Playback action failed: '+(result?.exceptionDetails?.exception?.description||'no result').slice(0,200));
     return {tabId,frameId,tabMuted:true,revision:REV,...result.result.value};
    }finally{if(acquired)await cdp.release(tabId).catch(()=>{})}
   }
   const r=await api.scripting.executeScript({target:{tabId,documentIds:[frame.documentId]},world:'ISOLATED',func:mediaOperation,args:[action,seconds,index,bitrate,bitrateMode]});
   const after=await guarded(api,tabId,identity);if(action==='record'&&!after.muted)fail('Mute state changed; recording discarded');
   if(r.length!==1||r[0].documentId!==frame.documentId||!r[0].result)fail('Frame changed or capture failed');
   if(r[0].result.error)fail(r[0].result.error);const result=r[0].result;if(delivery==='analysis')delete result.data;return {tabId,frameId,tabMuted:after.muted,revision:REV,...result};
  })
 }
 return {input,audio};
}
// Self-contained isolated-world operation; never connects to speakers or microphone.
export async function mediaOperation(action,seconds,index,bitrate=64,bitrateMode='variable'){
 const elements=[...document.querySelectorAll('audio,video')].slice(0,51);
 if(action==='status')return {media:elements.map((e,i)=>({index:i,kind:e.tagName.toLowerCase(),paused:e.paused,muted:e.muted,volume:e.volume,position:e.currentTime,duration:Number.isFinite(e.duration)?e.duration:null,captureSupported:typeof e.captureStream==='function'}))};
 const e=elements[index];if(!e||e.paused||e.ended||typeof e.captureStream!=='function')return {error:'Select a playing captureStream-compatible media element'};
 let source,stream,rec,timer,ctx,peak=0,rmsSum=0,n=0,monitor;
 try{
  source=e.captureStream();const tracks=source.getAudioTracks();if(!tracks.length)throw Error('No capturable audio track (possibly cross-origin or protected)');
  stream=new MediaStream(tracks.map(t=>t.clone()));
  const mime=['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
  if(!mime)throw Error('No supported recorder format');
  try{ctx=new AudioContext();const analyser=ctx.createAnalyser();analyser.fftSize=1024;ctx.createMediaStreamSource(stream).connect(analyser);const samples=new Float32Array(1024);monitor=setInterval(()=>{analyser.getFloatTimeDomainData(samples);for(const v of samples){peak=Math.max(peak,Math.abs(v));rmsSum+=v*v;n++}},100)}catch{}
  rec=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:bitrate*1000,audioBitrateMode:bitrateMode});
  const chunks=[];const data=await new Promise((resolve,reject)=>{
   rec.ondataavailable=ev=>{if(ev.data.size)chunks.push(ev.data)};
   rec.onerror=()=>reject(Error('Recorder error'));
   rec.onstop=()=>resolve(new Blob(chunks,{type:rec.mimeType}));
   rec.start(250);timer=setTimeout(()=>{if(rec.state!=='inactive')rec.stop()},seconds*1000);
  });
  if(!data.size||data.size>400000)throw Error('Recording empty or exceeds limit');
  const bytes=new Uint8Array(await data.arrayBuffer());let str='';for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return {mimeType:data.type,encoding:'base64',bytes:data.size,data:btoa(str),seconds,peak,rms:n?Math.sqrt(rmsSum/n):null,signalMeasured:n>0};
 }finally{clearTimeout(timer);clearInterval(monitor);if(rec&&rec.state!=='inactive')rec.stop();stream?.getTracks().forEach(t=>t.stop());source?.getTracks().forEach(t=>t.stop());await ctx?.close().catch(()=>{})}
}
export function createIsolationTools(z,api,cdp){
 const r=createIsolatedRuntime(api,cdp),tabId=z.number().int().nonnegative();
 const step=z.object({action:z.enum(['move','down','up','click','wheel','touch','keyDown','keyUp','key','text','copy','paste','wait']),x:z.number().optional(),y:z.number().optional(),button:z.enum(['left','right','middle']).optional(),count:z.number().int().optional(),dx:z.number().optional(),dy:z.number().optional(),key:z.string().max(32).optional(),text:z.string().max(4000).optional(),ms:z.number().optional()}).strict();
 return [
 {name:'virtual_input',description:'Background-only input on an explicit AI-created tab. DOM default for hidden tabs; optional CDP trusted input, bounded mouse, wheel, touch, keyboard, Unicode and same-sequence virtual copy/paste. All held inputs must be released before sequence end. Never activates windows or uses OS clipboard.',schema:z.object({tabId,pageId:tabId.optional(),engine:z.enum(['dom','cdp']).optional(),frameId:z.number().int().nonnegative().optional(),steps:z.array(step).min(1).max(40)}).strict(),call:a=>{if(a.pageId!==undefined&&a.pageId!==a.tabId)fail("Conflicting tab IDs");return r.input(a)}},
 {name:'virtual_audio',description:'Status, explicit play/pause or short audio recording from a media element in a muted AI-created background tab; no microphone or unmute. Extract decodes a bounded same-origin audio file offline to WAV without playback. Analysis default, base64 opt-in. Record and stream actions capture only already-playing media on muted background tabs; stream chunks concatenate in sequence. Play/pause local experimental. Does not capture arbitrary Web Audio or protected media.',schema:z.object({tabId,pageId:tabId.optional(),action:z.enum(['status','record','play','pause','extract','stream_start','stream_read','stream_stop','stream_status']),seconds:z.number().min(1).max(10).optional(),index:z.number().int().min(0).max(50).optional(),offset:z.number().min(0).max(86400).optional(),delivery:z.enum(['analysis','base64']).optional(),frameId:z.number().int().nonnegative().optional(),sampleRate:z.union([z.literal(16000),z.literal(24000),z.literal(48000)]).optional(),channels:z.union([z.literal(0),z.literal(1),z.literal(2)]).optional(),bitrate:z.number().int().min(12).max(256).optional(),bitrateMode:z.enum(['variable','constant']).optional(),streamId:z.string().uuid().optional(),maxSeconds:z.number().int().min(1).max(30).optional(),chunkMs:z.number().int().min(250).max(2000).optional(),maxBytes:z.number().int().min(16000).max(400000).optional(),waitMs:z.number().int().min(0).max(1000).optional()}).strict(),call:a=>{if(a.pageId!==undefined&&a.pageId!==a.tabId)fail("Conflicting tab IDs");return r.audio(a)}}
 ];
}
