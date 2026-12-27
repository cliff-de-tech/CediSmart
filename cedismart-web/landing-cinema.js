import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const slots = [...document.querySelectorAll('.cinema-slot')];
const hero = document.querySelector('.hero-copy');
const wrap = document.querySelector('.hero');
let renderer, scene, camera, phone, coin, rear, canvas, environment, disposed = false;
let lite=false,ctx2,phoneAtlas,coinAtlas,viewHeight=6,pixelRatio=1;
let effects, walletSprites, smsSprites, reportBars, offlineSprites, shield, laptop;
let active = null, frame = 0, width = 0, height = 0, lastTime = 0;
const progress = new Map();
const deg = THREE.MathUtils.degToRad;
const phase = {
  hero:      {x:.47,y:.06,z:0,rx:-8,ry:22,rz:8,s:1, cx:-1.05,cy:-1.47,cz:1.25, crx:5,cry:20,crz:-7,cs:1, rear:1},
  wallets:   {x:0,y:0,z:0,rx:-4,ry:-13,rz:-3,s:.91,cx:-1.6,cy:.9,cz:1.1,crx:6,cry:-25,crz:9,cs:.67,rear:0},
  sync:      {x:0,y:0,z:0,rx:3,ry:14,rz:6,s:.94,cx:1.18,cy:.9,cz:1.1,crx:4,cry:20,crz:10,cs:.58,rear:0},
  insights:  {x:0,y:.04,z:0,rx:-5,ry:9,rz:-4,s:.91,cx:1.25,cy:-1.3,cz:1.2,crx:7,cry:-30,crz:0,cs:.64,rear:0},
  offline:   {x:0,y:0,z:0,rx:-2,ry:-23,rz:5,s:.88,cx:-1.05,cy:-1.35,cz:1.15,crx:5,cry:-25,crz:0,cs:.65,rear:0},
  privacy:   {x:0,y:0,z:0,rx:1,ry:12,rz:1,s:.94,cx:1.2,cy:-1.4,cz:1.15,crx:0,cry:22,crz:0,cs:.62,rear:0},
  devices:   {x:1.5,y:-.18,z:1.6,rx:-3,ry:18,rz:6,s:.62,cx:1.9,cy:1.52,cz:1.4,crx:5,cry:-24,crz:0,cs:.48,rear:0},
  finale:    {x:0,y:0,z:0,rx:0,ry:0,rz:0,s:0,cx:0,cy:0,cz:0,crx:0,cry:0,crz:0,cs:1.15,rear:0}
};
const state = {...phase.hero};
let heroInitial = true;
function setProgress(kind,value){progress.set(kind,value);document.dispatchEvent(new CustomEvent('cedismart:cinema-progress',{detail:{kind,progress:value}}));schedule();}
function targetFor(slot) {
  const kind = slot.dataset.model, base=phase[kind], p=progress.get(kind)||0;
  const t={...base};
  // The same physical device and coin are retained between the chapters,
  // with reversible camera/model choreography driven exclusively by scroll.
  if(kind==='hero') {
    const q=THREE.MathUtils.smoothstep(p,.25,1);
    t.ry=22-24*q; t.rz=8-7*q;t.s=1+.13*q;
    t.cx=-1.05+.48*q;t.cy=-1.47+.65*q;t.cry=20+108*q;
    t.cz=1.25+.2*q;
  } else if(kind==='wallets') {
    t.ry=-13+23*p;t.cx=-1.6+1.65*p;t.cy=.9-.34*p;t.cz=1.1-.78*p;
    t.cs=.67*(1-.70*Math.max(0,(p-.62)/.38));t.cry=-25+85*p;
  } else if(kind==='sync') {
    t.ry=14-24*p;t.cx=1.18-1.21*p;t.cy=.9-.72*p;t.cz=1.1-.77*p;
    t.cs=.58*(1-.75*Math.max(0,(p-.55)/.45));t.cry=20+100*p;
  } else if(kind==='insights') {
    t.ry=9-24*p;t.rx=-5+9*p;t.s=.91+.08*p;t.cry=-30+80*p;
  } else if(kind==='offline') {
    t.ry=-23+38*p;t.cx=-1.05+1.7*p;t.cy=-1.35+.8*p;t.cry=120*p;
  } else if(kind==='privacy') {
    t.ry=12-20*p;t.s=.94+.10*p;t.cs=.62-.27*p;t.cry=22+95*p;
  } else if(kind==='devices') {
    t.x=1.55+.25*p;t.ry=18-9*p;t.cry=-24+65*p;
  } else if(kind==='finale') {
    t.cry=245*(1-p); t.cs=1.05+0.12*p;
  }
  return t;
}
function selectSlot() {
  let best=null, score=Infinity;
  const viewport=innerHeight, center=viewport*.51;
  for(const slot of slots) {
    const r=slot.getBoundingClientRect();
    if(r.bottom<0||r.top>viewport||r.width<1||r.height<1)continue;
    const overlap=Math.max(0,Math.min(r.bottom,viewport)-Math.max(r.top,0))/Math.min(viewport,r.height);
    const dist=Math.abs(r.top+r.height/2-center)/(viewport*Math.max(.13,overlap));
    if(dist<score){best=slot;score=dist;}
  }
  return best;
}
function fit(slot) {
  const rect=slot.getBoundingClientRect();
  const w=Math.round(rect.width),h=Math.round(rect.height);
  if(w!==width||h!==height) {
    width=w;height=h;
    if(lite){canvas.width=Math.round(w*pixelRatio);canvas.height=Math.round(h*pixelRatio);ctx2.setTransform(pixelRatio,0,0,pixelRatio,0,0);}else renderer.setSize(w,h,false);
    canvas.style.width=w+'px';canvas.style.height=h+'px';
    const aspect=w/h;
    let viewH=slot.dataset.model==='finale'?2.8:slot.dataset.model==='devices'?Math.max(4.65,6.6/aspect):Math.max(5.6,5.15/aspect);
    viewHeight=viewH;
    if(!lite){camera.top=viewH/2;camera.bottom=-viewH/2;camera.left=-viewH*aspect/2;camera.right=viewH*aspect/2;camera.updateProjectionMatrix();}
  }
  canvas.style.transform='translate3d('+Math.round(rect.left)+'px,'+Math.round(rect.top)+'px,0)';
  return rect;
}
function applyFrame() {
  if(lite){drawLite();return;}
  phone.visible=state.s>.025;
  phone.position.set(state.x,state.y,state.z);
  phone.rotation.set(deg(state.rx),deg(state.ry),deg(state.rz));
  phone.scale.setScalar(Math.max(.001,state.s));
  coin.position.set(state.cx,state.cy,state.cz);
  coin.rotation.set(deg(state.crx),deg(state.cry),deg(state.crz));
  coin.scale.setScalar(Math.max(.001,state.cs));
  rear.visible=state.rear>.02;
  rear.position.set(1.88,1.37,-.30);
  rear.scale.setScalar(Math.max(.001,.61*state.rear));
  rear.rotation.set(deg(18),deg(45+25*(progress.get('hero')||0)),deg(-13));
  updateEffects(active?.dataset.model,progress.get(active?.dataset.model)||0);
  renderer.render(scene,camera);
}
function cardTexture(title,sub,accent='#006533') {
  const c=document.createElement('canvas');c.width=768;c.height=208;
  const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
  ctx.shadowColor='#164b303b';ctx.shadowBlur=18;ctx.shadowOffsetY=10;ctx.fillStyle='#fafdf7';
  ctx.beginPath();ctx.roundRect(14,10,740,180,31);ctx.fill();ctx.shadowColor='transparent';
  ctx.fillStyle=accent;ctx.beginPath();ctx.roundRect(39,36,116,116,26);ctx.fill();
  ctx.font='800 69px system-ui';ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('₵',97,95);
  ctx.textAlign='left';ctx.font='750 43px system-ui';ctx.fillStyle='#102d1b';ctx.fillText(title,185,70);
  ctx.font='500 34px system-ui';ctx.fillStyle='#46624e';ctx.fillText(sub,185,124);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}
function chip(title,sub,accent) {
  const m=new THREE.SpriteMaterial({map:cardTexture(title,sub,accent),transparent:true,depthTest:false,toneMapped:false});
  const sp=new THREE.Sprite(m);sp.scale.set(2.2,.60,1);sp.renderOrder=20;effects.add(sp);return sp;
}
function setupEffects(){
  effects=new THREE.Group();scene.add(effects);
  walletSprites=[chip('MTN MoMo','₵ 2,400','#cb9700'),chip('Telecel Cash','₵ 900','#c62431'),chip('AT Money','₵ 350','#166cd1'),chip('Bank account','₵ 4,500','#174b38'),chip('Cash','₵ 300','#548451')];
  smsSprites=[chip('MTN MoMo','Payment of ₵120.00','#b48605'),chip('Melcom','Merchant','#006533'),chip('Groceries','Smart category','#006533'),chip('MTN MoMo','Paid with','#cb9700'),chip('Expense saved','−₵120.00','#006533')];
  offlineSprites=[chip('Offline','Waiting for internet','#97742e'),chip('Online again','Expense synced','#006533')];
  reportBars=new THREE.Group();effects.add(reportBars);
  const colors=[0x2d9764,0xe8b952,0x7ac28b,0x204b36];
  for(let i=0;i<4;i++){
    const m=new THREE.MeshStandardMaterial({color:colors[i],metalness:.13,roughness:.35});
    const bar=new THREE.Mesh(new THREE.BoxGeometry(.29,1,.24),m);reportBars.add(bar);bar.position.set(-.55+i*.36,0,0);
  }
  reportBars.position.set(1.03,-1.13,1.7);reportBars.rotation.y=-.25;
  // Glass protective shield with a real rounded extruded outline.
  const shape=new THREE.Shape();shape.moveTo(0,1.68);shape.bezierCurveTo(.55,1.46,1.05,1.29,1.26,1.12);shape.lineTo(1.26,-.04);shape.bezierCurveTo(1.24,-.76,.68,-1.35,0,-1.66);shape.bezierCurveTo(-.68,-1.35,-1.24,-.76,-1.26,-.04);shape.lineTo(-1.26,1.12);shape.bezierCurveTo(-1.05,1.29,-.55,1.46,0,1.68);
  shield=new THREE.Group();const skin=new THREE.Mesh(new THREE.ShapeGeometry(shape,20),new THREE.MeshPhysicalMaterial({color:0xb0e8c6,metalness:.13,roughness:.13,transparent:true,opacity:.17,depthWrite:false,side:THREE.DoubleSide}));shield.add(skin);
  const pts=shape.getPoints(40).map(v=>new THREE.Vector3(v.x,v.y,.02));const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:0x89deb0,transparent:true,opacity:.95}));shield.add(line);effects.add(shield);shield.position.set(0,0,1.6);shield.rotation.set(0,-.2,0);
  // Real three-dimensional laptop body with a clearly illustrated public web
  // surface instead of fabricating an authenticated customer dashboard.
  laptop=new THREE.Group();let shell=new THREE.MeshStandardMaterial({color:0xa4a5a0,metalness:.93,roughness:.26});
  let glass=new THREE.MeshStandardMaterial({color:0x101a16,metalness:.45,roughness:.13});
  const panel=new THREE.Group();const lid=new THREE.Mesh(new THREE.BoxGeometry(4.6,2.9,.13),shell);panel.add(lid);
  const bezel=new THREE.Mesh(new THREE.BoxGeometry(4.46,2.77,.06),glass);bezel.position.z=.09;panel.add(bezel);
  const c=document.createElement('canvas');c.width=1140;c.height=680;const ctx=c.getContext('2d');
  const gradient=ctx.createLinearGradient(0,0,1140,680);gradient.addColorStop(0,'#edf7ea');gradient.addColorStop(1,'#f8f9f5');ctx.fillStyle=gradient;ctx.fillRect(0,0,1140,680);ctx.fillStyle='#006743';ctx.font='800 62px system-ui';ctx.fillText('₵ CediSmart Web',66,112);ctx.fillStyle='#102f20';ctx.font='800 65px system-ui';ctx.fillText('Your money,',66,294);ctx.fillText('wherever you are.',66,382);ctx.fillStyle='#076333';ctx.beginPath();ctx.roundRect(66,450,330,82,33);ctx.fill();ctx.fillStyle='#fff';ctx.font='650 34px system-ui';ctx.fillText('Launch web app  ↗',89,502);ctx.fillStyle='#4d6655';ctx.font='22px system-ui';ctx.fillText('Illustrated web surface',66,620);
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
  const web=new THREE.Mesh(new THREE.PlaneGeometry(4.31,2.61),new THREE.MeshBasicMaterial({map:tex,toneMapped:false}));web.position.z=.125;panel.add(web);panel.position.y=.36;laptop.add(panel);
  const base=new THREE.Mesh(new THREE.BoxGeometry(4.85,.11,2.25),shell);base.position.set(0,-1.14,1.03);base.rotation.x=-.10;laptop.add(base);const keyboard=new THREE.Mesh(new THREE.BoxGeometry(3.8,.035,1.4),glass);keyboard.position.set(0,-1.02,.9);keyboard.rotation.x=-.1;laptop.add(keyboard);
  laptop.position.set(-.73,-.04,-.15);laptop.rotation.set(-.05,-.14,-.025);effects.add(laptop);
}
function updateEffects(kind,p){
  if(!effects)return;
  for(const s of [...walletSprites,...smsSprites,...offlineSprites])s.visible=false;
  reportBars.visible=shield.visible=laptop.visible=false;
  if(kind==='wallets')walletSprites.forEach((s,i)=>{
    const t=THREE.MathUtils.clamp((p-i*.14)/.29,0,1);
    s.visible=t>0&&t<1;s.material.opacity=Math.sin(Math.PI*t)*.97;
    const sign=i%2?1:-1;s.position.set(sign*(2.05-1.90*t),1.6-i*.73+.13*t,2.2);
    s.scale.set(2.08*(1-.65*t),.56*(1-.65*t),1);
  });
  if(kind==='sync')smsSprites.forEach((s,i)=>{
    const t=THREE.MathUtils.clamp((p-i*.15)/.33,0,1);s.visible=t>0&&t<1;s.material.opacity=Math.sin(Math.PI*t);
    s.position.set((i%2?-1:1)*(1.7-1.53*t),1.55-i*.63,2.4);
    s.scale.set(2.05*(1-.42*t),.56*(1-.42*t),1);
  });
  if(kind==='insights'){
    reportBars.visible=true;
    const heights=[1.34,.84,.65,.4];
    reportBars.children.forEach((b,i)=>{b.scale.y=Math.max(.01,heights[i]*THREE.MathUtils.smoothstep(p,.04+i*.07,.5+i*.07));b.position.y=b.scale.y/2;});
  }
  if(kind==='offline'){
    const online=p>.62,s=offlineSprites[online?1:0];s.visible=true;s.material.opacity=1;s.position.set(.62,1.68,2.35);s.scale.set(2.18,.59,1);
  }
  if(kind==='privacy'){
    shield.visible=true;shield.scale.setScalar(.92+.35*THREE.MathUtils.smoothstep(p,.08,.72));shield.children[0].material.opacity=.05+.21*p;shield.rotation.y=-.2+.3*p;
  }
  if(kind==='devices'){laptop.visible=true;laptop.position.x=-1.55+1.03*THREE.MathUtils.smoothstep(p,0,.60);laptop.rotation.y=-.32+.18*p;}
}
// Rasterized 3D frames from the *same* Blender models. This keeps the Apple-like
// scroll choreography available on browsers without WebGL or a usable GPU.
function imageReady(url){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=url;});}
function roundedRect(x,y,w,h,r,color,stroke){
  ctx2.beginPath();ctx2.roundRect(x,y,w,h,r);ctx2.fillStyle=color;ctx2.fill();
  if(stroke){ctx2.strokeStyle=stroke;ctx2.lineWidth=1.5;ctx2.stroke();}
}
function drawLite(){
  ctx2.clearRect(0,0,width,height);
  const px=height/viewHeight;
  const xy=(x,y)=>[width/2+x*px,height/2-y*px];
  const kind=active?.dataset.model,p=progress.get(kind)||0;
  function coinFrame(x,y,ry,scale){
    if(scale<.03)return;
    const frame=Math.round((((ry%360)+360)%360)/22.5)%16;
    const [cx,cy]=xy(x,y),d=2.24*px*scale;
    ctx2.drawImage(coinAtlas,(frame%4)*240,Math.floor(frame/4)*240,240,240,cx-d/2,cy-d/2,d,d);
  }
  if(state.rear>.02)coinFrame(1.88,1.37,45+25*(progress.get('hero')||0),.61*state.rear);
  if(kind==='devices'){
    const [x,y]=xy(-1.55+1.03*THREE.MathUtils.smoothstep(p,0,.60),.12),w=4.55*px,h=2.70*px;
    roundedRect(x-w/2,y-h/2,w,h,px*.075,'#3a403b','#94958e');
    roundedRect(x-w*.477,y-h*.46,w*.954,h*.92,px*.034,'#e9f6ea');
    ctx2.fillStyle='#006743';ctx2.font='750 '+Math.max(13,px*.26)+'px system-ui';ctx2.fillText('₵ CediSmart Web',x-w*.40,y-h*.28);
    ctx2.fillStyle='#102f20';ctx2.font='750 '+Math.max(12,px*.26)+'px system-ui';ctx2.fillText('Your money,',x-w*.40,y-h*.02);ctx2.fillText('wherever you are.',x-w*.40,y+h*.13);
    roundedRect(x-w*.4,y+h*.23,w*.37,h*.13,px*.07,'#086b38');
    ctx2.fillStyle='#fff';ctx2.font='600 '+Math.max(9,px*.13)+'px system-ui';ctx2.fillText('Launch web app ↗',x-w*.37,y+h*.315);
    roundedRect(x-w*.54,y+h*.50,w*1.08,px*.14,px*.07,'#979e99');
  }
  if(state.s>.025){
    const frame=Math.max(0,Math.min(10,Math.round((state.ry+40)/8)));
    const [x,y]=xy(state.x,state.y),w=3.011*px*state.s,h=5.52*px*state.s;
    ctx2.drawImage(phoneAtlas,(frame%4)*360,Math.floor(frame/4)*660,360,660,x-w/2,y-h/2,w,h);
  }
  coinFrame(state.cx,state.cy,state.cry,state.cs);
  function card(x,y,title,sub,accent,opacity,scale=1){
    if(opacity<.01)return;
    const [cx,cy]=xy(x,y),w=2.10*px*scale,h=.55*px*scale;
    ctx2.save();ctx2.globalAlpha=opacity;ctx2.shadowBlur=9;ctx2.shadowColor='#143b303c';ctx2.shadowOffsetY=3;
    roundedRect(cx-w/2,cy-h/2,w,h,px*.085*scale,'#fbfff9','#dcebe0');ctx2.shadowColor='transparent';
    roundedRect(cx-w/2+px*.07*scale,cy-h*.34,h*.68,h*.68,px*.07*scale,accent);
    ctx2.fillStyle='#fff';ctx2.font='750 '+Math.max(10,px*.24*scale)+'px system-ui';ctx2.textAlign='center';ctx2.textBaseline='middle';ctx2.fillText('₵',cx-w/2+px*.07*scale+h*.34,cy);
    ctx2.textAlign='left';ctx2.fillStyle='#102d1b';ctx2.font='750 '+Math.max(10,px*.18*scale)+'px system-ui';ctx2.fillText(title,cx-w/2+px*.52*scale,cy-h*.13);
    ctx2.fillStyle='#476050';ctx2.font='500 '+Math.max(9,px*.15*scale)+'px system-ui';ctx2.fillText(sub,cx-w/2+px*.52*scale,cy+h*.20);ctx2.restore();
  }
  if(kind==='wallets'){
    const items=[['MTN MoMo','₵ 2,400','#cb9700'],['Telecel Cash','₵ 900','#c62431'],['AT Money','₵ 350','#166cd1'],['Bank account','₵ 4,500','#174b38'],['Cash','₵ 300','#548451']];
    items.forEach(([label,amount,accent],i)=>{const t=THREE.MathUtils.clamp((p-i*.14)/.29,0,1);card((i%2?1:-1)*(2.05-1.90*t),1.6-i*.73+.13*t,label,amount,accent,Math.sin(Math.PI*t)*.97,1-.65*t);});
  }
  if(kind==='sync'){
    const items=[['MTN MoMo','Payment of ₵120.00','#b48605'],['Melcom','Merchant','#006533'],['Groceries','Smart category','#006533'],['MTN MoMo','Paid with','#cb9700'],['Expense saved','−₵120.00','#006533']];
    items.forEach(([label,detail,accent],i)=>{const t=THREE.MathUtils.clamp((p-i*.15)/.33,0,1);card((i%2?-1:1)*(1.7-1.53*t),1.55-i*.63,label,detail,accent,Math.sin(Math.PI*t),1-.42*t);});
  }
  if(kind==='insights'){
    const colors=['#2d9764','#e8b952','#7ac28b','#204b36'],heights=[1.34,.84,.65,.4];const [x,y]=xy(.62,-1.20);
    heights.forEach((h,i)=>{h=h*px*THREE.MathUtils.smoothstep(p,.04+i*.07,.5+i*.07);roundedRect(x+i*px*.31,y-h,px*.25,Math.max(1,h),px*.035,colors[i]);});
  }
  if(kind==='offline')card(.62,1.68,p>.62?'Online again':'Offline',p>.62?'Expense synced':'Waiting for internet',p>.62?'#006533':'#97742e',1);
  if(kind==='privacy'){
    const [x,y]=xy(0,0),r=(.92+.35*THREE.MathUtils.smoothstep(p,.08,.72))*px;
    ctx2.save();ctx2.translate(x,y);ctx2.scale(r,r);ctx2.beginPath();ctx2.moveTo(0,-1.68);ctx2.bezierCurveTo(.55,-1.46,1.05,-1.29,1.26,-1.12);ctx2.lineTo(1.26,.04);ctx2.bezierCurveTo(1.24,.76,.68,1.35,0,1.66);ctx2.bezierCurveTo(-.68,1.35,-1.24,.76,-1.26,.04);ctx2.lineTo(-1.26,-1.12);ctx2.bezierCurveTo(-1.05,-1.29,-.55,-1.46,0,-1.68);ctx2.fillStyle='rgba(170,234,198,'+(.05+.21*p)+')';ctx2.fill();ctx2.strokeStyle='#77dca1';ctx2.lineWidth=.021;ctx2.stroke();ctx2.restore();
  }
}
async function initLite(){
  if(motion.matches||navigator.connection?.saveData)return;
  try{
    [phoneAtlas,coinAtlas]=await Promise.all([imageReady('assets/landing/phone-poses.webp'),imageReady('assets/landing/coin-poses.webp')]);
    lite=true;disposed=false;canvas=document.createElement('canvas');canvas.id='cinema-canvas';canvas.dataset.renderMode='rendered-frames';canvas.setAttribute('aria-hidden','true');ctx2=canvas.getContext('2d');if(!ctx2)throw Error('Canvas unavailable');pixelRatio=Math.min(devicePixelRatio||1,1.5);
    document.body.appendChild(canvas);setupScroll();
  }catch(err){console.warn('CediSmart static artwork:',err?.message||err);fallback();}
}
function draw(now) {
  frame=0;
  if(disposed||motion.matches||document.hidden)return;
  const slot=selectSlot();
  if(!slot) {
    if(active)active.classList.remove('has-webgl');
    active=null;canvas.style.opacity='0';return;
  }
  if(slot.dataset.model==='hero'&&scrollY<3){
    if(active) active.classList.remove('has-webgl');active=null;canvas.style.opacity='0';return;
  }
  if(slot!==active) {
    if(active)active.classList.remove('has-webgl');
    active=slot; active.classList.add('has-webgl');width=0;
  }
  const rect=fit(slot), desired=targetFor(slot);
  const ratio=Math.max(0,Math.min(1,(Math.min(rect.bottom,innerHeight)-Math.max(rect.top,76))/Math.max(1,Math.min(rect.height,innerHeight-76))));
  // Keep opacity high during the entrance, then fade only as it leaves view.
  canvas.style.opacity=String(Math.min(1,ratio*3));
  const dt=Math.min(48,Math.max(8,now-lastTime||16));lastTime=now;
  const factor=heroInitial?1:1-Math.exp(-dt/95);
  heroInitial=false;
  let pending=false;
  for(const k of Object.keys(state)) {
    state[k]=THREE.MathUtils.lerp(state[k],desired[k],factor);
    if(Math.abs(state[k]-desired[k])>.003)pending=true;
  }
  applyFrame();
  if(pending)schedule();
}
function schedule(){if(!frame&&!disposed&&!motion.matches&&!document.hidden)frame=requestAnimationFrame(draw);}
function fallback(){
  disposed=true;
  if(frame)cancelAnimationFrame(frame);
  slots.forEach(s=>s.classList.remove('has-webgl'));
  if(canvas)canvas.remove();
  renderer?.dispose();environment?.dispose();
}
async function init() {
  if(motion.matches || navigator.connection?.saveData) return;
  try {
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
    renderer.setClearColor(0x000000,0);renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.04;
    canvas=renderer.domElement;canvas.id='cinema-canvas';canvas.dataset.renderMode='webgl';canvas.setAttribute('aria-hidden','true');
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fallback();},{once:true});
    scene=new THREE.Scene();camera=new THREE.OrthographicCamera(-3,3,3,-3,.1,50);camera.position.set(0,0,12);
    const pmrem=new THREE.PMREMGenerator(renderer);const room=new RoomEnvironment();
    environment=pmrem.fromScene(room,.05);scene.environment=environment.texture;scene.environmentIntensity=.95;room.dispose();pmrem.dispose();
    function lamp(color,intensity,x,y,z){const light=new THREE.DirectionalLight(color,intensity);light.position.set(x,y,z);scene.add(light);}
    lamp(0xffe1b0,2.2,-5,5,7);lamp(0xeaffef,2.1,5,2,6);lamp(0xffdd99,.8,0,5,-2);
    const gltf=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('assets/landing/cedi-product.glb');
    phone=gltf.scene.getObjectByName('Phone');coin=gltf.scene.getObjectByName('CediCoin');
    if(!phone||!coin)throw new Error('Missing product objects');
    const screen=phone.getObjectByName('Home display');
    if(screen?.material?.emissiveMap)screen.material=new THREE.MeshBasicMaterial({map:screen.material.emissiveMap,toneMapped:false,side:THREE.DoubleSide});
    // Reparent the two independent physical models; their coordinates are
    // already Y-up for Three.js, and the screen faces the viewer along +Z.
    scene.add(phone,coin);rear=coin.clone(true);scene.add(rear);setupEffects();
    document.body.appendChild(canvas);
    setupScroll();
  } catch (error) {console.warn('Using rendered 3D frames:',error?.message||error);fallback();renderer=undefined;environment=undefined;disposed=false;await initLite();}
}
function setupScroll(){
    for(const slot of slots){
      const section=slot.closest('[data-scene]');
      if(!section)continue;
      if(slot.closest('.product-panel'))continue;
      const isHero=slot.dataset.model==='hero';
      ScrollTrigger.create({trigger:isHero?section:slot,start:isHero?'top top':'top 80%',end:isHero?'bottom top':'bottom 20%',onUpdate:self=>setProgress(slot.dataset.model,self.progress),onRefresh:self=>setProgress(slot.dataset.model,self.progress)});
    }
    const mq=gsap.matchMedia();
    mq.add('(min-width: 761px)',()=>{
      for(const panel of document.querySelectorAll('.product-panel')){
        const section=panel.closest('[data-scene]'), slot=panel.querySelector('.cinema-slot');
        if(!slot)continue;
        ScrollTrigger.create({trigger:panel,start:'top 14%',end:()=>'+='+Math.round(innerHeight*.62),pin:true,pinSpacing:true,anticipatePin:1, invalidateOnRefresh:true,onUpdate:self=>setProgress(slot.dataset.model,self.progress),onRefresh:self=>setProgress(slot.dataset.model,self.progress)});
      }
    });
    mq.add('(max-width: 760px)',()=>{
      for(const slot of document.querySelectorAll('.product-panel .cinema-slot')){
        ScrollTrigger.create({trigger:slot,start:'top 80%',end:'bottom 20%',onUpdate:self=>setProgress(slot.dataset.model,self.progress),onRefresh:self=>setProgress(slot.dataset.model,self.progress)});
      }
    });
    for(const heading of document.querySelectorAll('.story-grid>.chapter-copy, .ai-heading, .devices-copy')){
      gsap.fromTo(heading,{opacity:.24,y:34},{opacity:1,y:0,ease:'none',scrollTrigger:{trigger:heading,start:'top 88%',end:'top 46%',scrub:true}});
    }
    ScrollTrigger.create({trigger:wrap,start:'75% 50%',end:'bottom top',scrub:true,animation:gsap.to(hero,{y:-32,opacity:.15,ease:'none'})});
    addEventListener('scroll',schedule,{passive:true});addEventListener('resize',schedule,{passive:true});
    document.addEventListener('visibilitychange',schedule);
    motion.addEventListener?.('change',()=>{if(motion.matches){ScrollTrigger.getAll().forEach(t=>t.kill());gsap.set('#hero-title,.hero-copy,.chapter-copy,.ai-heading,.devices-copy',{clearProps:'transform,opacity'});fallback();}});
    ScrollTrigger.refresh();schedule();
}
init();
