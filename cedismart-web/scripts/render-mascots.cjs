/* Export exactly the same character art used by the mobile app, in six
 * poses per persona. React Native SVG is mapped to its DOM SVG equivalents.
 * Requires the mobile workspace dependencies (React and ReactDOM).
 */
const path=require('node:path');
const fs=require('node:fs');
const Module=require('node:module');
const {spawnSync}=require('node:child_process');
const {build}=require('esbuild');
const mobile=path.resolve('../cedismart-mobile');
const React=require(path.join(mobile,'node_modules/react'));
const {renderToStaticMarkup}=require(path.join(mobile,'node_modules/react-dom/server'));
const folder='/tmp/cedi-mascot-poses';
fs.mkdirSync(folder,{recursive:true});
(async()=>{
 const result=await build({entryPoints:[path.join(mobile,'src/components/shared/VectorMascotArt.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['react'],plugins:[{name:'svg-dom',setup(b){
  b.onResolve({filter:/^react-native-svg$/},()=>({path:'native-svg',namespace:'svg-dom'}));
  b.onLoad({filter:/.*/,namespace:'svg-dom'},()=>({contents:`import React from "react";export default function Svg(props){return React.createElement("svg",props)};export const Circle="circle",ClipPath="clipPath",Defs="defs",Ellipse="ellipse",G="g",LinearGradient="linearGradient",Path="path",Pattern="pattern",RadialGradient="radialGradient",Rect="rect",Stop="stop";`,loader:'js'}));
 }}]});
 const m=new Module(path.join(mobile,'mascot-render.cjs'));m.filename=path.join(mobile,'mascot-render.cjs');m.paths=Module._nodeModulePaths(mobile);m._compile(result.outputFiles[0].text,m.filename);
 const {VectorArm,VectorCoinBody,VectorEyes,VectorMouth}=m.exports;
 const e=React.createElement, names=['akosua','kwame','esi'];
 const poses=[{name:'idle',level:0,closed:false},{name:'blink',level:0,closed:true},{name:'soft',level:.22,closed:false},{name:'mid',level:.49,closed:false},{name:'open',level:.75,closed:false},{name:'wide',level:1,closed:false}];
 for(let i=0;i<3;i++)for(const [frame,pose] of poses.entries()){
  const speaking=pose.level>0;
  const sway=pose.level*(i===1?3:5);
  const art=e('svg',{xmlns:'http://www.w3.org/2000/svg',width:480,height:480,viewBox:'0 0 1000 1000'},
     e('g',{transform:`rotate(${-sway} 246 552)`},e(VectorArm,{index:i,side:'left',size:1000})),
     e('g',{transform:`rotate(${sway} 754 552)`},e(VectorArm,{index:i,side:'right',size:1000})),
     e(VectorCoinBody,{index:i,size:1000}),e(VectorEyes,{index:i,size:1000,closed:pose.closed}),
     e(VectorMouth,{index:i,size:1000,opening:pose.level,motion:speaking?'speaking':'still'}));
  const file=path.join(folder,`${names[i]}-${frame}.svg`);fs.writeFileSync(file,renderToStaticMarkup(art));
  const png=file.replace('.svg','.png');
  const r=spawnSync('inkscape',[file,'--export-type=png','--export-filename='+png],{encoding:'utf8'});
  if(r.status!==0)throw Error(r.stderr);
 }
 console.log('18 authentic app-art poses rendered.');
})().catch(e=>{console.error(e);process.exit(1)});
