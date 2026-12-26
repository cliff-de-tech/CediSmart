const { test } = require('node:test');
const assert = require('node:assert/strict');
const configure = require('../app.config');
const { expo } = require('../app.json');
const { build } = require('../eas.json');

test('Beta is independently installable and cannot import a second copy of wallet SMS', t => {
  const previous = process.env.CEDISMART_VARIANT;
  t.after(() => {
    if (previous === undefined) delete process.env.CEDISMART_VARIANT;
    else process.env.CEDISMART_VARIANT = previous;
  });
  process.env.CEDISMART_VARIANT = build.beta.env.CEDISMART_VARIANT;
  const beta = configure({ config: expo });
  assert.equal(beta.name, 'CediSmart Beta');
  assert.equal(beta.android.package, 'com.cedismart.app.beta');
  assert.equal(beta.runtimeVersion.policy, 'appVersion');
  assert.equal(beta.updates.requestHeaders['expo-channel-name'], build.beta.channel);
  assert.equal(build.beta.channel, 'ai-beta');
  assert.equal(build.beta.extends, 'preview');
  assert.equal(build.beta.env.CEDISMART_APK_INSTALLER, '0');
  assert.ok(beta.android.permissions.includes('RECORD_AUDIO'));
  assert.ok(!beta.plugins.includes('./plugins/withAndroidSmsReceiver'));
  assert.ok(beta.android.blockedPermissions.includes('android.permission.RECEIVE_SMS'));
  delete process.env.CEDISMART_VARIANT;
  assert.strictEqual(configure({ config: expo }), expo);
  assert.equal(expo.android.package, 'com.cedismart.app');
  assert.ok(expo.plugins.includes('./plugins/withAndroidSmsReceiver'));
  assert.equal(expo.updates.requestHeaders, undefined);
});
