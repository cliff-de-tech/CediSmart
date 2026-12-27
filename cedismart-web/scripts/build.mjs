import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { build } from 'esbuild';
await rm('dist', {recursive:true, force:true});
await mkdir('dist');
const exclude=new Set(['dist','node_modules','scripts','tests','package.json','package-lock.json','landing-cinema.js','landing-personas.js','netlify.toml','README.md']);
for(const entry of await readdir('.', {withFileTypes:true})) {
  if(exclude.has(entry.name)||entry.name.startsWith('.'))continue;
  await cp(entry.name,'dist/'+entry.name,{recursive:true});
}
await build({entryPoints:['landing-cinema.js'],bundle:true,minify:true,format:'esm',target:['es2020'],outfile:'dist/landing-cinema.bundle.js',legalComments:'linked',treeShaking:true});
