/* The portrait is made from the same vector character rig as the app. Speech
   cues were measured from the existing greeting MP3s, not randomized lip-sync.
   Audio playback remains strictly opt-in. */
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const audio=document.getElementById('voice-player');
const cards=[...document.querySelectorAll('[data-persona]')];
const imgs=new Map(), inflight=new Map();
let cues=null, cuesPromise=null, activeName=null, frame=0, visible=false, blinkIndex=0;
const nameSet=new Set(cards.map(c=>c.dataset.persona));
function imageReady(name){
  if(imgs.has(name))return Promise.resolve(imgs.get(name));
  if(inflight.has(name))return inflight.get(name);
  const promise=new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>{imgs.set(name,img);resolve(img);};img.onerror=reject;img.src='assets/landing/'+name+'-poses.webp';});
  inflight.set(name,promise);promise.catch(()=>inflight.delete(name));return promise;
}
function loadCues(){
  if(cues)return Promise.resolve(cues);
  if(!cuesPromise)cuesPromise=fetch('assets/landing/mascot-voice-cues.json').then(r=>{if(!r.ok)throw Error('Voice timeline unavailable');return r.json();}).then(j=>{cues=j;return j;}).catch(e=>{cuesPromise=null;throw e;});
  return cuesPromise;
}
function paint(name,pose){
  if(reduced.matches)return;
  const img=imgs.get(name), card=cards.find(c=>c.dataset.persona===name);
  if(!img||!card)return;
  const portrait=card.querySelector('.mascot-portrait');
  let canvas=portrait.querySelector('canvas');
  if(!canvas){canvas=document.createElement('canvas');canvas.width=384;canvas.height=384;canvas.setAttribute('aria-hidden','true');canvas.className='mascot-animation';portrait.append(canvas);}
  if(canvas.dataset.pose===String(pose))return;
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.clearRect(0,0,384,384);
  ctx.drawImage(img,(pose%3)*384,Math.floor(pose/3)*384,384,384,0,0,384,384);
  canvas.dataset.pose=String(pose);portrait.classList.add('has-mascot-poses');
}
async function prepare(name){try{await Promise.all([imageReady(name),loadCues()]);paint(name,0);}catch{}}
function tick(){
  frame=0;
  if(!activeName||audio?.paused||reduced.matches||document.hidden)return;
  const trace=cues?.personas?.[activeName],ms=cues?.frameMs||40;
  if(trace){const index=Math.floor(audio.currentTime*1000/ms);paint(activeName,trace[Math.min(trace.length-1,index)]||0);}
  frame=requestAnimationFrame(tick);
}
function stop(name){
  if(frame)cancelAnimationFrame(frame);frame=0;
  if(name)paint(name,0);
}
document.addEventListener('cedismart:voice-state',async event=>{
  const {name,playing}=event.detail||{};
  if(activeName&&activeName!==name)stop(activeName);
  if(!playing){stop(activeName||name);activeName=null;return;}
  if(!nameSet.has(name)||reduced.matches)return;
  activeName=name;await prepare(name);
  if(activeName===name&&!audio?.paused&&!frame)frame=requestAnimationFrame(tick);
});
for(const card of cards){
  const portrait=card.querySelector('[data-character]');
  // The explicit voice button is the accessible keyboard control; tapping
  // the art is a convenience that triggers the very same action.
  portrait?.addEventListener('click',()=>card.querySelector('[data-voice]')?.click());
}
const grid=document.querySelector('.mascot-grid');
if(grid&&'IntersectionObserver' in window){
  const observer=new IntersectionObserver(entries=>{
    visible=entries[0]?.isIntersecting||false;
    if(visible&&!reduced.matches&&!navigator.connection?.saveData)cards.forEach(c=>prepare(c.dataset.persona));
  },{rootMargin:'180px 0px',threshold:0});
  observer.observe(grid);
}
// Blink once in a while, using the app's real closed-eye vector pose, not a
// pasted opaque overlay. No animation while the section is offscreen.
setInterval(()=>{
  if(!visible||reduced.matches||document.hidden)return;
  const name=cards[blinkIndex++%cards.length]?.dataset.persona;
  if(!name||name===activeName||!imgs.has(name))return;
  paint(name,1);setTimeout(()=>{if(name!==activeName)paint(name,0);},130);
},3300);
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&activeName&&!audio?.paused&&!frame)frame=requestAnimationFrame(tick);
});
reduced.addEventListener?.('change',()=>{
 if(reduced.matches){stop(activeName);for(const card of cards)card.querySelector('.mascot-portrait')?.classList.remove('has-mascot-poses');}
});
