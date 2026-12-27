/* Local, scroll-scrubbed product photography. Each animation is clipped inside
 * its own scene, uses the same physical Blender model, and never escapes into
 * another scene. No viewport-fixed canvas, no overflow or pinning.
 */
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import './landing-personas.js';
gsap.registerPlugin(ScrollTrigger);

const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const saveData=navigator.connection?.saveData;
const scenes=[...document.querySelectorAll('.cinema-scene')];
const poseElements=[...document.querySelectorAll('[data-pose]')];
const sceneProgress=new Map();
const assets={
  phone:{url:'assets/landing/phone-poses.webp',w:432,h:792,columns:4,count:11},
  coin:{url:'assets/landing/coin-poses.webp',w:288,h:288,columns:4,count:16}
};
let atlasReady=false;
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,n));
const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
const mix=(a,b,p)=>a+(b-a)*p;
function frameFor(kind, angle){
  if(kind==='phone')return clamp(Math.round((angle+40)/8),0,10);
  return ((Math.round(angle/22.5)%16)+16)%16;
}
function angleFor(el,p){
  switch(el.dataset.motion){
    case 'hero-phone': return mix(27,-15,ease(p));
    case 'hero-front': return 18+125*p;
    case 'hero-back': return 45+155*p;
    case 'wallet-phone': return mix(-18,12,ease(p));
    case 'sync-phone': return mix(20,-10,ease(p));
    case 'offline-phone': return mix(-24,14,ease(p));
    case 'privacy-phone': return mix(12,-4,ease(p));
    case 'chapter-coin': return Number(el.dataset.angle||0)+160*ease(p);
    case 'finale-coin': return 350*(1-ease(p));
    default:return Number(el.dataset.angle||0);
  }
}
function paintPose(el,p){
  if(!atlasReady||reduce.matches)return;
  const a=assets[el.dataset.pose],f=frameFor(el.dataset.pose,angleFor(el,p));
  let canvas=el.querySelector('canvas');
  if(!canvas){
    canvas=document.createElement('canvas');canvas.width=a.w;canvas.height=a.h;canvas.setAttribute('aria-hidden','true');
    el.append(canvas);
  }
  if(canvas.dataset.frame===String(f))return;
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.clearRect(0,0,a.w,a.h);
  ctx.drawImage(a.image,(f%a.columns)*a.w,Math.floor(f/a.columns)*a.h,a.w,a.h,0,0,a.w,a.h);
  canvas.dataset.frame=String(f);
  el.classList.add('is-ready');
}
function syncWalletFlights(scene,p){
  const chips=[...scene.querySelectorAll('.flight-chip')];
  // The pills approach the phone edges and disappear before crossing its
  // center. Never use screen-relative coordinates for these moving elements.
  const coords=[[15,13,27,34],[85,25,73,44],[15,44,27,50],[85,62,73,57],[15,77,27,65]];
  chips.forEach((chip,i)=>{
    const phase=clamp((p-i*.153)/.235),t=ease(phase),[x,y,dx,dy]=coords[i];
    const opacity=Math.sin(Math.PI*phase);
    chip.style.left=mix(x,dx,t)+'%';chip.style.top=mix(y,dy,t)+'%';
    chip.style.transform='translate(-50%,-50%) scale('+mix(1,.62,t)+')';
    chip.style.opacity=String(Math.max(0,opacity));
  });
}
function syncReport(scene,p){
  for(const [i,bar] of [...scene.querySelectorAll('.bar-track i')].entries()){
    const f=ease((p-.10-i*.082)/.58);bar.style.setProperty('--bar-grow',f.toFixed(4));
  }
  scene.querySelector('.budget-ring')?.style.setProperty('--budget-grow',ease((p-.15)/.65).toFixed(4));
}
function publish(scene,value){
  const p=clamp(value),kind=scene.dataset.scene;
  sceneProgress.set(kind,p);
  scene.style.setProperty('--studio-p',p.toFixed(4));
  // The semantic demo state matches the animation exactly; explicit user
  // controls take priority over automatic scroll updates in landing-v2.js.
  document.dispatchEvent(new CustomEvent('cedismart:cinema-progress',{detail:{kind,progress:p}}));
  if(kind==='hero'){
    const live=atlasReady?ease((p-.013)/.10):0;
    scene.style.setProperty('--live',live.toFixed(4));
  }
  if(kind==='wallets')syncWalletFlights(scene,p);
  if(kind==='insights')syncReport(scene,p);
  if(kind==='finale')scene.style.setProperty('--logo-reveal',(atlasReady?ease((p-.55)/.39):0).toFixed(4));
  if(atlasReady)for(const el of scene.querySelectorAll('[data-pose]:not([data-bridge])'))paintPose(el,p);
}
function initScroll(){
  if(reduce.matches)return;
  for(const scene of scenes){
    const kind=scene.dataset.scene;
    const bridge=scene.querySelector('[data-bridge]');
    if(bridge){
      const update=self=>{const p=clamp(self.progress);bridge.dataset.progress=String(p);bridge.style.setProperty('--bridge-p',p.toFixed(4));if(atlasReady)paintPose(bridge,p);};
      ScrollTrigger.create({trigger:scene,start:'top 98%',end:'top 32%',onUpdate:update,onRefresh:update,invalidateOnRefresh:true});
    }
    if(kind==='ai'){
      const grid=scene.querySelector('.mascot-grid');
      const reveal=self=>{for(const [i,card] of [...grid.querySelectorAll('.mascot-card')].entries()){const p=ease((self.progress-i*.16)/.52);card.style.setProperty('--persona-reveal',p.toFixed(4));}};
      ScrollTrigger.create({trigger:grid,start:'top 92%',end:'bottom 32%',onUpdate:reveal,onRefresh:reveal,invalidateOnRefresh:true});
    }
    const stage=scene.querySelector('[data-motion-stage]')||scene;
    const hero=kind==='hero';
    const stageStart=hero?'top top':'top 86%';
    const stageEnd=hero?'bottom top':'bottom 18%';
    ScrollTrigger.create({trigger:hero?scene:stage,start:stageStart,end:stageEnd,invalidateOnRefresh:true,onUpdate:self=>publish(scene,self.progress),onRefresh:self=>publish(scene,self.progress)});
    for(const capture of scene.querySelectorAll('[data-feature-capture]')){
      ScrollTrigger.create({trigger:capture,start:'top 92%',end:'top 42%',onUpdate:self=>capture.style.setProperty('--screen-reveal',ease(self.progress).toFixed(4)),onRefresh:self=>capture.style.setProperty('--screen-reveal',ease(self.progress).toFixed(4))});
    }
    const title=scene.querySelector('.feature-heading');
    if(title){
      // A subtle entrance, not text that is unreadable until a forced scroll.
      gsap.fromTo(title,{y:18,opacity:.76},{y:0,opacity:1,ease:'none',scrollTrigger:{trigger:title,start:'top 94%',end:'top 55%',scrub:true}});
    }
  }
  ScrollTrigger.refresh();
}
function imageReady(a){
  return new Promise((resolve,reject)=>{
    const image=new Image();image.onload=()=>{a.image=image;resolve();};image.onerror=reject;image.src=a.url;
  });
}
async function loadPoses(){
  if(reduce.matches||saveData)return;
  try{
    await Promise.all(Object.values(assets).map(imageReady));atlasReady=true;
    document.documentElement.classList.add('motion-ready');
    for(const scene of scenes)publish(scene,sceneProgress.get(scene.dataset.scene)||0);
    for(const el of document.querySelectorAll('[data-bridge]'))paintPose(el,Number(el.dataset.progress||0));
  }catch{document.documentElement.classList.remove('motion-ready');}
}
reduce.addEventListener?.('change',()=>{
  if(reduce.matches){
    ScrollTrigger.getAll().forEach(t=>t.kill());document.documentElement.classList.remove('motion-ready');
    poseElements.forEach(el=>el.classList.remove('is-ready'));
    gsap.set('.feature-heading',{clearProps:'transform,opacity'});
    for(const card of document.querySelectorAll('.mascot-card'))card.style.setProperty('--persona-reveal','1');
    for(const scene of scenes)scene.style.setProperty('--logo-reveal','0');
    document.querySelectorAll('.bar-track i').forEach(el=>el.style.setProperty('--bar-grow','1'));
  }else{
    initScroll();loadPoses();
  }
});
initScroll();
if('requestIdleCallback' in window)requestIdleCallback(loadPoses,{timeout:1000});else setTimeout(loadPoses,220);
