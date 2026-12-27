const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const code = readFileSync(require('node:path').join(__dirname, '../landing-v2.js'), 'utf8');
function harness(reduced = false) {
  class Element {
    constructor(dataset = {}) {
      this.dataset = dataset; this.attrs = {}; this.events = {}; this.style = {setProperty: (k,v) => {this.style[k] = v;}};
      this.classes = new Set(); this.classList = {toggle:(k,v) => v ? this.classes.add(k) : this.classes.delete(k)};
      this.top = 1000; this.height = 1000;
    }
    addEventListener(k,fn) {this.events[k] = fn;}
    setAttribute(k,v) {this.attrs[k] = v;}
    getAttribute(k) {return this.attrs[k] || null;}
    closest() {return this.parent || this;}
    getBoundingClientRect() {return {top:this.top,height:this.height};}
    click() {return this.events.click?.({target:this});}
    focus() {}
  }
  const nodes = new Map(), get = k => nodes.get(k) || (nodes.set(k,new Element()),nodes.get(k));
  const groups = {
    '[data-scene]': ['hero','wallets','sync'].map(scene => new Element({scene})),
    '[data-voice]': ['akosua','kwame','esi'].map(voice => new Element({voice})),
    '[data-language]': ['en','twi','pidgin'].map(language => new Element({language})),
    '[data-budget]': [new Element({spent:'120',limit:'500',budget:'Groceries'})],
    '[data-cycle]': ['monthly','yearly'].map(cycle => new Element({cycle})),
    '[data-period]': [new Element(),new Element()]
  };
  const audio = get('voice-player'); audio.paused = true;
  audio.play = async () => {audio.paused = false;}; audio.pause = () => {audio.paused = true; audio.events.pause?.();};
  const doc = {getElementById:get,querySelector:get,querySelectorAll:k=>groups[k] || [],documentElement:get('root'),addEventListener(){}};
  const w = {innerHeight:800,matchMedia:k => ({matches:k.includes('reduced')?reduced:false,addEventListener(){}}),events:{},addEventListener(k,f){this.events[k]=f;}};
  let frame; runInNewContext(code,{document:doc,window:w,localStorage:{getItem:()=>null,setItem(){}},requestAnimationFrame:f=>{frame=f;return 1;}});
  const scroll = (scene,top) => {groups['[data-scene]'].find(e=>e.dataset.scene===scene).top=top; w.events.scroll(); frame();};
  return {get,groups,scroll,init:()=>frame(),audio};
}
test('sample wallet total and payment reverse with scrolling, and manual reset takes control',()=>{
 const h=harness(); h.init(); h.scroll('wallets',-1000); assert.match(h.get('wallet-total').textContent,/8,450.00/);
 h.scroll('sync',-1000); assert.match(h.get('sync-balance').textContent,/8,330.00/);
 h.scroll('sync',1000); assert.match(h.get('sync-balance').textContent,/8,450.00/);
 h.get('demo-payment').click(); assert.match(h.get('sync-balance').textContent,/8,330.00/);
 h.scroll('sync',1000); assert.match(h.get('sync-balance').textContent,/8,330.00/);
 h.get('demo-payment').click(); assert.match(h.get('sync-balance').textContent,/8,450.00/);
});
test('reduced motion uses full wallet total and manual payment only',()=>{
 const h=harness(true);h.init();assert.match(h.get('wallet-total').textContent,/8,450.00/);h.scroll('sync',-1000);
 assert.notEqual(h.get('demo-payment').getAttribute('aria-pressed'),'true');
 h.get('demo-payment').click();assert.match(h.get('sync-balance').textContent,/8,330.00/);
});
test('offline reconnect, privacy, budget and plan controls',()=>{
 const h=harness();h.init();
 h.get('offline-toggle').click();assert.equal(h.get('offline-label').textContent,'Expense synced');
 h.get('offline-toggle').click();assert.equal(h.get('offline-label').textContent,'Waiting for internet');
 h.get('privacy-toggle').click();assert.equal(h.get('privacy-value').textContent,'₵ ••••');
 h.get('privacy-toggle').click();assert.match(h.get('privacy-value').textContent,/8,330.00/);
 h.groups['[data-budget]'][0].click();assert.equal(h.get('budget-fill').style.width,'24%');assert.match(h.get('budget-remaining').textContent,/380.00/);
 h.groups['[data-cycle]'][1].click();assert.equal(h.get('[data-plan-price="pro"]').textContent,'₵120');assert.equal(h.get('[data-plan-price="business"]').textContent,'₵399');
 h.groups['[data-cycle]'][0].click();assert.equal(h.get('[data-plan-price="pro"]').textContent,'₵15');
});
test('voice is opt-in, switching characters and languages works',async()=>{
 const h=harness();h.init();assert.equal(h.audio.paused,true);
 const [akosua,kwame]=h.groups['[data-voice]'];await akosua.click();
 assert.equal(h.audio.src,'assets/landing/akosua-intro.mp3');assert.equal(akosua.getAttribute('aria-pressed'),'true');
 await kwame.click();assert.equal(h.audio.src,'assets/landing/kwame-intro.mp3');assert.equal(akosua.getAttribute('aria-pressed'),'false');
 await kwame.click();assert.equal(h.audio.paused,true);
 h.groups['[data-language]'][2].click();assert.match(h.get('sample-question').textContent,/How much I spend/);
 h.groups['[data-language]'][1].click();assert.equal(h.get('sample-question').lang,'ak');
});
