const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ui = read('src/components/shared/InsightsPilotModal.tsx');
const settings = read('src/screens/settings/SettingsScreen.tsx');

test('insights grant management is profile-scoped and requires consent plus PIN', () => {
  assert.match(ui, /profileGet<Status>\(ownerId, '\/insights\/status'/);
  assert.match(ui, /profilePost<Created>\(ownerId, '\/insights\/grant', \{ pin: enteredPin, consent: true \}/);
  assert.match(ui, /profileDelete\(ownerId, '\/insights\/grant'/);
  assert.match(ui, /!consent \|\| pin.length !== 6/);
  assert.match(ui, /secureTextEntry/);
  assert.match(settings, /InsightsPilotModal key=\{user.id\} ownerId=\{user.id\}/);
});

test('one-time key cannot be persisted or displayed after background/profile transition', () => {
  assert.doesNotMatch(ui, /AsyncStorage|SecureStore|console\.|\.log\(/);
  assert.match(ui, /AppState.addEventListener\('change'/);
  assert.match(ui, /if \(state !== 'active'\)/);
  assert.match(ui, /generation.current === revision/);
  assert.match(ui, /useAuthStore.getState\(\).user\?\.id === ownerId/);
  assert.match(ui, /setKey\(null\)/);
  assert.match(ui, /never into chat or email/);
  assert.match(ui, /Revoke read-only access/);
});
