const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const { configureBlurViewRepository, configureNativeDependencies }=require('../plugins/withBlurViewRepository');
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

test('Expo Updates compatible existing provider version is deterministic, without forcing unrelated dependencies',()=>{
  const base='allprojects { repositories { google(); mavenCentral() } }';
  const result=configureNativeDependencies(base);
  assert.match(result,/details.requested.group == "org.bouncycastle"/);
  assert.match(result,/details.requested.name == "bcprov-jdk15to18"/);
  assert.ok(result.includes('details.requested.version == "[1.81,1.82)"'));
  assert.match(result,/details.useVersion\("1.81"\)/);
  assert.doesNotMatch(result,/resolutionStrategy.force/);
  assert.equal(configureNativeDependencies(result),result);
  assert.match(fs.readFileSync('node_modules/expo-updates/android/build.gradle','utf8'),/org.bouncycastle:bcutil-jdk15to18:1.81/);
});
