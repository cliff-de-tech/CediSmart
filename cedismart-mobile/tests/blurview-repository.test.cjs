const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const { configureBlurViewRepository }=require('../plugins/withBlurViewRepository');
test('Android dependency routing uses official JitPack exclusively for BlurView and preserves other repositories',()=>{
  const base='allprojects { repositories { google(); mavenCentral(); maven { url "https://www.jitpack.io" } } }';
  const result=configureBlurViewRepository(base);
  assert.ok(result.startsWith(base));
  assert.match(result,/exclusiveContent \{[\s\S]*forRepository \{[\s\S]*url = uri\("https:\/\/jitpack.io"\)[\s\S]*filter \{[\s\S]*includeModule\("com.github.Dimezis", "BlurView"\)/);
  assert.equal(configureBlurViewRepository(result),result);
  assert.equal((result.match(/includeModule\(/g)||[]).length,1);
  const {expo}=JSON.parse(fs.readFileSync('app.json','utf8'));
  assert.ok(expo.plugins.includes('./plugins/withBlurViewRepository'));
  assert.ok(expo.plugins.includes('./plugins/withAndroidSmsReceiver'));
});
