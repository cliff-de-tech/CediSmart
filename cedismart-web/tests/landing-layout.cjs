const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {chromium:pw}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const dist=path.resolve(__dirname,'../dist');
 const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.mp3':'audio/mpeg','.svg':'image/svg+xml'};
 const server=http.createServer((req,res)=>{
   const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
   let file=path.resolve(dist,'.'+pathname);
   if(file!==dist&&!file.startsWith(dist+path.sep)){res.writeHead(403).end();return;}
   if(fs.existsSync(file)&&fs.statSync(file).isDirectory())file=path.join(file,'index.html');
   if(!fs.existsSync(file)){res.writeHead(404).end();return;}
   res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/';
 const launch=()=>pw.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:process.env.SERVERLESS_CHROMIUM==='1'?['--no-sandbox','--single-process','--disable-dev-shm-usage','--disable-gpu']:[],headless:true});
 for(const [w,h] of [[320,690],[390,844],[430,932],[768,1024],[1366,900]]){
  const browser=await launch();
  const page=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:1,isMobile:w<600,hasTouch:w<600, reducedMotion:'no-preference',colorScheme:process.env.TEST_THEME==='dark'?'dark':'light'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('requestfailed',r=>errors.push(r.url()+' '+r.failure()?.errorText));
  await page.goto(url,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>document.documentElement.classList.contains('motion-ready'),{timeout:15000});
  const baseTheme=process.env.TEST_THEME==='dark'?'dark':'light';
  const otherTheme=baseTheme==='dark'?'light':'dark';
  const themeState=()=>page.locator('html').getAttribute('data-theme');
  assert.equal(await themeState(),baseTheme);
  const theme=page.locator('#landing-theme');
  async function chooseTheme(value){
    if(w<=980 && !(await theme.isVisible()))await page.locator('.nav-toggle').click();
    assert(await theme.isVisible());
    const bounds=await theme.boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=w);
    await theme.selectOption(value);
    if(w<=980)await page.locator('.nav-toggle').click();
  }
  await chooseTheme(otherTheme);assert.equal(await themeState(),otherTheme);
  await page.reload({waitUntil:'networkidle'});assert.equal(await themeState(),otherTheme);
  await page.emulateMedia({colorScheme:otherTheme});assert.equal(await themeState(),otherTheme);
  await page.emulateMedia({colorScheme:baseTheme});assert.equal(await themeState(),otherTheme);
  await chooseTheme('system');assert.equal(await themeState(),baseTheme);
  await page.emulateMedia({colorScheme:otherTheme});
  await page.waitForFunction(t=>document.documentElement.dataset.theme===t,otherTheme);
  await page.emulateMedia({colorScheme:baseTheme});
  await page.waitForFunction(t=>document.documentElement.dataset.theme===t,baseTheme);
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'),baseTheme==='dark'?'#0b2017':'#faf8f4');
  assert(await page.locator('.nav-shell').evaluate(el=>[...el.children].filter(c=>getComputedStyle(c).display!=='none' && c.getBoundingClientRect().width).every(c=>c.getBoundingClientRect().right<=innerWidth+1)));
  await page.waitForFunction(()=>document.documentElement.classList.contains('motion-ready'));

  const a=await page.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth,body:document.body.scrollWidth,canvases:document.querySelectorAll('.pose-media canvas').length,pins:document.querySelectorAll('.pin-spacer').length,hero:document.querySelector('.hero-copy h1').getBoundingClientRect().toJSON()}));
  assert.equal(a.w,w);assert(a.scroll<=w+1,'page overflow '+JSON.stringify(a));assert.equal(a.pins,0);assert(a.canvases>=7);
  if(process.env.SCREENSHOT_DIR&&(w===390||w===1366)){fs.mkdirSync(process.env.SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,w+'-hero.png')});}
  for(const kind of ['wallets','sync','insights','offline','privacy','devices','finale']){
   const stage=page.locator('[data-scene="'+kind+'"] [data-motion-stage]');
   await stage.scrollIntoViewIfNeeded();
   await page.waitForTimeout(160);
   // Midpoint and late scroll positions; all graphics must remain in the
   // scene's own layout and no chart bar or label may collide with its peers.
   for(const p of [.25,.65,.9]){
    await page.evaluate(({kind,p})=>{const e=document.querySelector('[data-scene="'+kind+'"] [data-motion-stage]');const r=e.getBoundingClientRect();const y=scrollY+r.top-innerHeight*.86+p*(r.height+innerHeight*.68);window.scrollTo({top:y,behavior:'instant'});},{kind,p});
    await page.waitForTimeout(130);
    const v=await page.evaluate(k=>{
      const section=document.querySelector('[data-scene="'+k+'"]'),r=section.getBoundingClientRect();
      return {kind:k,scroll:document.documentElement.scrollWidth,stage:section.querySelector('[data-motion-stage]').getBoundingClientRect().toJSON(),over:[...section.querySelectorAll('canvas')].filter(c=>{const a=c.getBoundingClientRect(),b=c.closest('.pose-media').getBoundingClientRect(),s=getComputedStyle(c);return s.position==='fixed'||a.left<b.left-1||a.right>b.right+1||a.top<b.top-1||a.bottom>b.bottom+1||a.left<r.left-1||a.right>r.right+1;}).length,chart:[...section.querySelectorAll('.chart-col')].map(c=>{const bar=c.querySelector('.bar-track').getBoundingClientRect(),label=c.querySelector('b').getBoundingClientRect(),value=c.querySelector('.bar-value').getBoundingClientRect();return {overlap:bar.bottom>label.top+1||value.bottom>bar.top+1,barWidth:bar.width};}),p:section.style.getPropertyValue('--studio-p')};
    },kind);
    assert(v.scroll<=w+1,'overflow '+JSON.stringify(v));assert.equal(v.over,0,JSON.stringify(v));assert(v.chart.every(c=>!c.overlap),JSON.stringify(v));
   }
   if(process.env.SCREENSHOT_DIR&&(w===390||w===1366)){await stage.scrollIntoViewIfNeeded();await page.waitForTimeout(150);await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,w+'-'+kind+'.png')});}
  }
  // Exercise true scroll reversal, not just manual buttons.
  async function seek(kind,p){
   await page.evaluate(({kind,p})=>{const e=document.querySelector('[data-scene="'+kind+'"] [data-motion-stage]');const r=e.getBoundingClientRect();const y=scrollY+r.top-innerHeight*.86+p*(r.height+innerHeight*.68);window.scrollTo({top:y,behavior:'instant'});},{kind,p});
   await page.waitForTimeout(160);
  }
  await seek('wallets',1.03);assert.equal(await page.locator('#wallet-total').innerText(),'₵ 8,450.00');
  await seek('wallets',.10);assert.equal(await page.locator('#wallet-total').innerText(),'₵ 0.00');
  await seek('sync',.96);assert.equal(await page.locator('#sync-balance').innerText(),'₵ 8,330.00');
  await seek('sync',.15);assert.equal(await page.locator('#sync-balance').innerText(),'₵ 8,450.00');
  await seek('finale',.99);assert(Number(await page.locator('[data-scene="finale"]').evaluate(e=>e.style.getPropertyValue('--logo-reveal')))>.95,'coin never became logo');
  await seek('finale',.13);assert(Number(await page.locator('[data-scene="finale"]').evaluate(e=>e.style.getPropertyValue('--logo-reveal')))<.05,'coin did not reverse');
  if(w===390||w===1366){
    await page.locator('[data-character="akosua"]').click();
    await page.waitForFunction(()=>{const c=document.querySelector('[data-persona="akosua"] canvas');return c&&Number(c.dataset.pose)>=2;},{timeout:10000});
    assert.equal(await page.locator('[data-voice="akosua"]').getAttribute('aria-pressed'),'true');
    await page.locator('[data-voice="akosua"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-persona="akosua"] canvas')?.dataset.pose==='0');
    assert.equal(await page.locator('[data-voice="akosua"]').getAttribute('aria-pressed'),'false');
    if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,w+'-mascots.png')});
    const call=page.locator('.ai-call-preview');await call.scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>document.querySelector('.ai-call-preview img')?.naturalWidth>0);
    const cb=await call.evaluate(e=>{const a=e.querySelector('img').getBoundingClientRect(),b=e.querySelector('div').getBoundingClientRect();return {image:a.toJSON(),copy:b.toJSON(),overlap:a.right>b.left+1&&a.left<b.right-1&&a.bottom>b.top+1&&a.top<b.bottom-1};});assert(!cb.overlap,JSON.stringify(cb));
    if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,w+'-actual-call.png')});
    const captures=page.locator('.actual-screen-gallery');await captures.scrollIntoViewIfNeeded();assert.equal(await captures.locator('figure').count(),2);
    await captures.locator('figure').last().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>[...document.querySelectorAll('.actual-screen-gallery img')].every(i=>i.naturalWidth>0));
    if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,w+'-actual-reports.png')});

  }
  // User controls: explicitly reset payment, mask, and change budget/pricing.
  await page.locator('#demo-payment').click();let state=await page.locator('#demo-payment').getAttribute('aria-pressed');
  assert.equal(await page.locator('#sync-balance').innerText(),state==='true'?'₵ 8,330.00':'₵ 8,450.00');
  await page.locator('#privacy-toggle').click();let masked=await page.locator('#privacy-toggle').getAttribute('aria-pressed');
  assert.equal(await page.locator('#privacy-value').innerText(),masked==='true'?'₵ ••••':'₵ 8,330.00');
  await page.locator('[data-budget="Groceries"]').click();assert.equal(await page.locator('#budget-remaining').innerText(),'₵ 252.00 remaining');
  await page.locator('[data-cycle="yearly"]').click();assert.equal(await page.locator('[data-plan-price="pro"]').innerText(),'₵120');
  assert.equal(errors.length,0,JSON.stringify(errors));
  console.log('PASS',baseTheme,w+'×'+h,a.canvases+' local poses, no overflow, chart labels clear, controls work');
  await browser.close();
 }
 const browser=await launch(); const reducePage=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 await reducePage.goto(url,{waitUntil:'networkidle'});assert.equal(await reducePage.locator('canvas').count(),0);assert.equal(await reducePage.locator('#wallet-total').innerText(),'₵ 8,450.00');console.log('PASS reduced motion');
 await browser.close();server.close();
})().catch(e=>{console.error(e);process.exit(1)});
