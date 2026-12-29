// Fixed DOM fallback for hidden renderer tabs; no caller-defined script or OS I/O.
export function domStep(s,state){
 const a=s.action, next={...state,held:[...state.held]}, held=next.held;
 const mod={ctrlKey:held.includes('Control'),altKey:held.includes('Alt'),shiftKey:held.includes('Shift'),metaKey:held.includes('Meta')};
 const deep=(x,y)=>{let e=document.elementFromPoint(x,y);for(let i=0;i<10&&e?.shadowRoot;i++){let q=e.shadowRoot.elementFromPoint(x,y);if(!q||q===e)break;e=q}return e};
 const focus=()=>{let e=document.activeElement;while(e?.shadowRoot?.activeElement)e=e.shadowRoot.activeElement;return e};
 const target=()=>deep(s.x,s.y);
 const emit=(e,type,opts={})=>e.dispatchEvent(new (type.startsWith('pointer')?PointerEvent:type.startsWith('key')?KeyboardEvent:type==='wheel'?WheelEvent:MouseEvent)(type,{bubbles:true,cancelable:true,composed:true,...opts}));
 const keyboard=(type,k)=>emit(focus()||document.body,type,{key:k,...mod});
 const choose=e=>{const f=e.closest?.('input,textarea,button,select,a[href],[contenteditable],[tabindex]')||e;try{f.focus({preventScroll:true})}catch{}return f};
 function insert(text){
  const e=focus();if(!e||e.disabled||e.readOnly)throw Error('No writable focused element');
  if(e instanceof HTMLInputElement||e instanceof HTMLTextAreaElement){
   if(!['text','search','url','tel','email','password','number','textarea'].includes(e.type))throw Error('Unsupported input type');
   const old=e.value,start=e.selectionStart??old.length,end=e.selectionEnd??start,ev=new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertText',data:text,composed:true});
   if(!e.dispatchEvent(ev))throw Error('Input cancelled');
   const proto=e instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;
   Object.getOwnPropertyDescriptor(proto,'value').set.call(e,old.slice(0,start)+text+old.slice(end));
   try{e.setSelectionRange(start+text.length,start+text.length)}catch{}
   e.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:text}));
   return;
  }
  if(e.isContentEditable){if(!document.execCommand('insertText',false,text))throw Error('Contenteditable insert failed');return}
  throw Error('No supported focused editable element');
 }
 function press(k){
  if(!keyboard('keydown',k))return;
  const e=focus();
  if((mod.ctrlKey||mod.metaKey)&&k.toLowerCase()==='a'){if(e?.select)e.select();else if(e?.isContentEditable){const sel=getSelection();sel.selectAllChildren(e)}}
  else if(k==='Backspace'||k==='Delete'){if(e&&typeof e.selectionStart==='number'){let x=e.selectionStart,y=e.selectionEnd;if(x===y){if(k==='Backspace')x=Math.max(0,x-1);else y=Math.min(e.value.length,y+1)}e.setSelectionRange(x,y);insert('')}}
  else if(k==='Enter'){if(e?.tagName==='TEXTAREA'||e?.isContentEditable)insert('\n');else if(e?.tagName==='BUTTON')e.click();else if(e?.form) e.form.requestSubmit()}
  else if(k==='Tab'){const els=[...document.querySelectorAll('a[href],button,input,textarea,select,[tabindex]')].filter(x=>!x.disabled&&x.tabIndex>=0&&x.getClientRects().length);const i=els.indexOf(e);els[(i+(mod.shiftKey?-1:1)+els.length)%els.length]?.focus({preventScroll:true})}
  else if(k.length===1&&!mod.ctrlKey&&!mod.metaKey&&!mod.altKey)insert(mod.shiftKey?k.toUpperCase():k);
  keyboard('keyup',k);
 }
 if(['move','down','up','click','touch','wheel'].includes(a)){
  const e=target();if(!e)throw Error('No element at coordinates');
  const b={left:0,middle:1,right:2}[s.button??'left'],bit={left:1,right:2,middle:4}[s.button??'left'];
  const p={clientX:s.x,clientY:s.y,button:b,buttons:next.buttons,...mod,pointerId:1,pointerType:a==='touch'?'touch':'mouse',isPrimary:true};
  if(a==='move'){emit(e,'pointermove',p);emit(e,'mousemove',p)}
  else if(a==='down'){next.buttons|=bit;emit(e,'pointerdown',{...p,buttons:next.buttons});if(emit(e,'mousedown',{...p,buttons:next.buttons}))choose(e)}
  else if(a==='up'){next.buttons&=~bit;emit(e,'pointerup',{...p,buttons:next.buttons});emit(e,'mouseup',{...p,buttons:next.buttons})}
  else if(a==='click'||a==='touch'){
   for(let i=0;i<(s.count??1);i++){emit(e,'pointerdown',{...p,buttons:bit});const ok=emit(e,'mousedown',{...p,buttons:bit});if(ok&&b===0)choose(e);emit(e,'pointerup',{...p,buttons:0});emit(e,'mouseup',{...p,buttons:0});if(b===0)e.click();else if(b===2)emit(e,'contextmenu',{...p,buttons:0});else emit(e,'auxclick',{...p,buttons:0});}
   if(s.count===2&&b===0)emit(e,'dblclick',{...p,detail:2});
  }else if(a==='wheel'){if(emit(e,'wheel',{...p,deltaX:s.dx??0,deltaY:s.dy??0})){let sc=e;while(sc&&sc!==document.body&&!(sc.scrollHeight>sc.clientHeight+1||sc.scrollWidth>sc.clientWidth+1))sc=sc.parentElement; (sc&&sc!==document.body?sc:window).scrollBy(s.dx??0,s.dy??0)}}
 }else if(a==='text')insert(s.text);
 else if(a==='key')press(s.key);
 else if(a==='keyDown'){held.push(s.key);keyboard('keydown',s.key)}
 else if(a==='keyUp'){keyboard('keyup',s.key);next.held=held.filter(k=>k!==s.key)}
 else if(a==='copy'){const e=focus();next.clip=e?.type==='password'?'':typeof e?.selectionStart==='number'?e.value.slice(e.selectionStart,e.selectionEnd).slice(0,4000):String(getSelection()).slice(0,4000)}
 else if(a==='paste')insert(next.clip);
 return next;
}
