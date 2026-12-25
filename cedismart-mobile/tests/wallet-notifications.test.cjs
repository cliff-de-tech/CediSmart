const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const native = fs.readFileSync('plugins/native/WalletNotifications.kt','utf8');
const receiver = fs.readFileSync('plugins/native/SmsReceiver.kt','utf8');

test('Android packages a dedicated monochrome notification icon and bumps the native build', () => {
  const { expo } = JSON.parse(fs.readFileSync('app.json'));
  const [, config] = expo.plugins.find(p => Array.isArray(p) && p[0] === 'expo-notifications');
  assert.equal(config.icon, './assets/notification-icon.png');
  assert.equal(config.defaultChannel, 'default');
  const png = fs.readFileSync(config.icon);
  assert.equal(png.readUInt32BE(16), 96);
  assert.equal(png.readUInt32BE(20), 96);
  assert.equal(png[25], 6); // RGBA, including alpha for the status bar.
  assert.match(native,/setSmallIcon\(R\.drawable\.notification_icon\)/);
  assert.doesNotMatch(receiver,/stat_notify_sync/);
  assert.equal(expo.version,JSON.parse(fs.readFileSync('package.json')).version);
  assert.ok(expo.android.versionCode >= 6);
});
test('only new successful SMS syncs alert, while pending and duplicate reports stay quiet', () => {
  assert.match(receiver,/synced: Boolean = false/);
  assert.match(receiver,/WalletNotifications\.post\(context, message, synced\)/);
  assert.match(receiver,/synced = status in 200\.\.299/);
  assert.match(receiver,/409 -> "Wallet transaction already recorded\."/);
  assert.match(native,/RESULT_CHANNEL = "wallet-sync-results"/);
  assert.match(native,/else NotificationManager\.IMPORTANCE_HIGH/);
  assert.match(native,/setPriority\(NotificationCompat\.PRIORITY_HIGH\)/);
  assert.match(native,/setOnlyAlertOnce\(false\)/);
  assert.match(native,/manager\.cancel\(STATUS_ID\)/);
  assert.match(native,/manager\.notify\(RESULT_ID, builder\.build\(\)\)/);
  assert.match(native,/setSilent\(true\)\.setOnlyAlertOnce\(true\)/);
  assert.match(native,/manager\.notify\(STATUS_ID, builder\.build\(\)\)/);
});
test('Android channel controls, permission, privacy and previous user choices are respected', () => {
  assert.match(native,/getNotificationChannel\(RESULT_CHANNEL\) != null\) return/);
  assert.match(native,/legacy\.hasUserSetImportance\(\)/);
  assert.match(native,/legacy\.hasUserSetSound\(\)/);
  assert.match(native,/legacy\.sound == null/);
  assert.match(native,/if \(customImportance\) legacy!!\.importance/);
  assert.match(native,/Manifest\.permission\.POST_NOTIFICATIONS/);
  assert.match(native,/!manager\.areNotificationsEnabled\(\)/);
  assert.match(native,/VISIBILITY_PRIVATE/);
  assert.match(native,/FLAG_IMMUTABLE/);
  assert.match(native,/Settings\.ACTION_CHANNEL_NOTIFICATION_SETTINGS/);
  const settings = fs.readFileSync('src/screens/settings/SettingsScreen.tsx','utf8');
  assert.match(settings,/title="Wallet sync notifications"/);
  assert.match(settings,/openWalletNotificationSettings\(\)/);
  assert.match(fs.readFileSync('src/components/shared/ActivityCenter.tsx','utf8'),/Better Android notifications/);
});
