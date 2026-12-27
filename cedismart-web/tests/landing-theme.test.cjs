const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const code = readFileSync(require('node:path').join(__dirname, '../landing-theme.js'), 'utf8');
function harness({saved=null, dark=false, blocked=false}={}) {
  const root={dataset:{}}, storage={value:saved}, meta={setAttribute(k,v){this[k]=v;}}, select={value:'',addEventListener(k,fn){this[k]=fn;}};
  const media={matches:dark,addEventListener(k,fn){this[k]=fn;}};
  const doc={documentElement:root,querySelector:()=>meta,getElementById:()=>select,addEventListener(k,fn){this[k]=fn;}};
  runInNewContext(code,{document:doc,window:{matchMedia:()=>media},localStorage:{getItem(){if(blocked)throw Error();return storage.value;},setItem(k,v){if(blocked)throw Error();storage.value=v;}}});
  return {root,storage,meta,select,ready:()=>doc.DOMContentLoaded(),choose(v){select.value=v;select.change();},system(v){media.matches=v;media.change();}};
}
test('system appearance applies before DOM ready, follows OS changes',()=>{
  const h=harness({dark:true});assert.equal(h.root.dataset.theme,'dark');assert.equal(h.meta.content,'#0b2017');
  h.ready();assert.equal(h.select.value,'system');h.system(false);assert.equal(h.root.dataset.theme,'light');
});
test('explicit preferences persist and system restores live tracking',()=>{
  const h=harness({saved:'light',dark:true});h.ready();assert.equal(h.root.dataset.theme,'light');
  h.choose('dark');assert.equal(h.storage.value,'dark');h.system(false);assert.equal(h.root.dataset.theme,'dark');
  h.choose('system');assert.equal(h.storage.value,'system');assert.equal(h.root.dataset.theme,'light');h.system(true);assert.equal(h.root.dataset.theme,'dark');
});
test('invalid or unavailable storage cannot prevent theme selection',()=>{
  const h=harness({saved:'invalid',blocked:true});h.ready();assert.equal(h.root.dataset.themePreference,'system');
  h.choose('dark');assert.equal(h.root.dataset.theme,'dark');h.choose('invalid');assert.equal(h.root.dataset.theme,'dark');
});
