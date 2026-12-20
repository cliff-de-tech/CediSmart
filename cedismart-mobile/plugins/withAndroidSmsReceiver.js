const { withAndroidManifest, withAppBuildGradle, withDangerousMod, withMainApplication } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function withAndroidSmsReceiver(config) {
  // Only the internally distributed APK may request installs. Play builds use the store.
  const preview = process.env.CEDISMART_APK_INSTALLER === '1';
  withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const permissions = (manifest['uses-permission'] ??= []);
    const names = ['RECEIVE_SMS', 'POST_NOTIFICATIONS'];
    if (preview) names.push('REQUEST_INSTALL_PACKAGES');
    for (const name of names) {
      const permission = 'android.permission.' + name;
      if (!permissions.some(p => p.$['android:name'] === permission)) {
        permissions.push({ $: { 'android:name': permission } });
      }
    }
    const receivers = (manifest.application[0].receiver ??= []);
    if (!receivers.some(r => r.$['android:name'] === '.SmsReceiver')) {
      receivers.push({
        $: {
          'android:name': '.SmsReceiver',
          'android:exported': 'true',
          'android:permission': 'android.permission.BROADCAST_SMS',
        },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.provider.Telephony.SMS_RECEIVED' } }] }],
      });
    }
    return mod;
  });

  withAppBuildGradle(config, (mod) => {
    const marker = 'dependencies {';
    if (!mod.modResults.contents.includes(marker)) throw new Error('Missing app dependencies block');
    if (!mod.modResults.contents.includes('androidx.work:work-runtime:')) {
      mod.modResults.contents = mod.modResults.contents.replace(marker,
        marker + '\n    implementation("androidx.work:work-runtime:2.10.5")');
    }
    return mod;
  });

  withMainApplication(config, (mod) => {
    const marker = 'PackageList(this).packages.apply {';
    if (!mod.modResults.contents.includes(marker)) throw new Error('Unexpected MainApplication template');
    if (!mod.modResults.contents.includes('add(MomoSyncPackage())')) {
      mod.modResults.contents = mod.modResults.contents.replace(marker, marker + '\n          add(MomoSyncPackage())');
    }
    return mod;
  });

  return withDangerousMod(config, ['android', (mod) => {
    const pkg = mod.android.package;
    const dest = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java', ...pkg.split('.'));
    fs.mkdirSync(dest, { recursive: true });
    for (const file of fs.readdirSync(path.join(__dirname, 'native')).filter(f => f.endsWith('.kt'))) {
      const target = path.join(dest, file);
      if (file === 'ApkInstaller.kt' && !preview) {
        fs.rmSync(target, { force: true });
        continue;
      }
      const source = fs.readFileSync(path.join(__dirname, 'native', file), 'utf8')
        .replace('package com.cedismart.app', 'package ' + pkg)
        .replace('/* preview modules */', preview ? ', ApkInstaller(reactContext)' : '');
      fs.writeFileSync(target, source);
    }
    return mod;
  }]);
};
