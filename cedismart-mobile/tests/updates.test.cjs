const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, mocks) {
  const output = ts.transpileModule(fs.readFileSync('src/services/' + file + '.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports, __DEV__: false,
    require(name) {
      if (!(name in mocks)) throw new Error('Unexpected dependency ' + name);
      return mocks[name];
    },
  });
  return exports;
}

const asset = code => ({ name: 'CediSmart-' + code + '.apk', digest: 'sha256:' + 'a'.repeat(64), state: 'uploaded' });
function app({ channel = 'preview', installer, assets = [], offline = false } = {}) {
  const calls = [];
  const alerts = [];
  const updates = load('appUpdates', {
    'react-native': {
      Alert: { alert: (...args) => alerts.push(args) },
      Linking: { openURL: url => calls.push(url) },
      Platform: { OS: 'android' },
      NativeModules: { ApkInstaller: installer },
    },
    'expo-updates': {
      runtimeVersion: '2.0.0', channel, isEnabled: true,
      checkForUpdateAsync: async () => { calls.push('check'); return { isAvailable: true }; },
      fetchUpdateAsync: async () => { calls.push('fetch'); return { isNew: true }; },
      reloadAsync: async () => { calls.push('reload'); },
    },
    'expo-file-system/legacy': {
      cacheDirectory: 'file:///cache/',
      downloadAsync: async () => { calls.push('download'); return { status: 200 }; },
    },
    'expo-constants': { default: {} },
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async () => {} } },
    axios: { default: { get: async () => {
      calls.push('release');
      if (offline) throw new Error('offline');
      return { data: { assets } };
    } } },
  });
  return { ...updates, calls, alerts };
}

test('only newer versioned APKs with a checksum on the fixed release are eligible', () => {
  const { newerApk } = app();
  assert.equal(newerApk([asset(2)], 2), undefined);
  assert.equal(newerApk([asset('../bad'), asset(8), asset(5)], 4).code, 8);
  assert.throws(() => newerApk([{ ...asset(6), digest: 'invalid' }], 5));
});

test('2.0.0 upgrade opens the fixed GitHub download only with consent', async () => {
  const a = app({ assets: [asset(2)] });
  await a.checkForUpdates(false);
  assert.deepEqual(a.calls, ['release']);
  a.alerts[0][2][1].onPress();
  assert.equal(a.calls[1], 'https://github.com/cliff-de-tech/CediSmart/releases/download/android-preview/CediSmart-2.apk');
});

test('the installer receives the selected build and digest after user confirmation', async () => {
  const installed = [];
  const a = app({ assets: [asset(4)], installer: {
    versionCode: 3, requestInstallPermission: async () => true,
    install: (...params) => installed.push(params),
  } });
  await a.checkForUpdates(false);
  assert.equal(installed.length, 0);
  a.alerts[0][2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(installed, [[4, 'a'.repeat(64)]]);
});

test('automatic checks are throttled and do not start APK downloads', async () => {
  const a = app({ assets: [asset(3)] });
  await a.automaticUpdateCheck();
  await a.automaticUpdateCheck();
  assert.deepEqual(a.calls, ['release']);
  assert.equal(a.alerts.length, 1);
});

test('an unavailable release service does not prevent OTA or force a restart', async () => {
  const a = app({ offline: true });
  await a.checkForUpdates(false);
  assert.deepEqual(a.calls, ['release', 'check', 'fetch']);
  assert.equal(a.alerts[0][0], 'Update ready');
});

test('production never fetches preview builds and honors a pending OTA', async () => {
  const a = app({ channel: 'production', assets: [asset(3)] });
  await a.automaticUpdateCheck();
  await a.checkForUpdates(true);
  assert.deepEqual(a.calls, []);
  assert.equal(a.alerts[0][0], 'Update ready');
});

test('logging out during a token exchange cannot re-enable wallet sync', async () => {
  const calls = [];
  const sync = load('walletSync', {
    'react-native': {
      NativeModules: { MomoSyncModule: {
        configure: (...args) => calls.push(args), clearConfig: () => calls.push('clear'),
      } },
      PermissionsAndroid: { check: async () => true, PERMISSIONS: {} }, Platform: { OS: 'android' },
    },
    zustand: { create: () => ({ setState: () => {} }) },
    axios: { default: { post: async () => ({ data: { user_id: 'owner', sms_token: 'scoped' } }) } },
  });
  const start = () => sync.configureWalletSync({ id: 'owner' }, 'refresh', 'https://example.com');
  await start();
  assert.deepEqual(calls[0], ['scoped', 'owner', 'https://example.com']);
  const pending = start();
  sync.clearWalletSync();
  await pending;
  assert.deepEqual(calls.slice(1), ['clear']);
});

function wallet({ post, allowed = false } = {}) {
  const calls = [];
  const sync = load('walletSync', {
    'react-native': {
      NativeModules: { MomoSyncModule: {
        configure: () => calls.push('configure'), clearConfig: () => calls.push('clear'),
      } },
      PermissionsAndroid: { check: async key => {
        assert.equal(key, 'incoming');
        return allowed;
      }, PERMISSIONS: { RECEIVE_SMS: 'incoming' } },
      Platform: { OS: 'android' },
    },
    zustand: require('zustand'),
    axios: { default: { post: async () => {
      calls.push('exchange');
      return post ? post() : { data: { user_id: 'owner', sms_token: 'scoped' } };
    } } },
  });
  return {
    calls, state: sync.useWalletStatus.getState,
    check: () => sync.configureWalletSync({ id: 'owner' }, 'refresh', 'https://example.com'),
    setPermission: value => { allowed = value; },
  };
}

test('restricted SMS clears listening without contacting the server and recovers on return from Settings', async () => {
  const w = wallet();
  await w.check();
  assert.deepEqual(w.calls, ['clear']);
  assert.equal(w.state().permission, 'off');
  assert.equal(w.state().connection, 'idle');
  w.setPermission(true);
  assert.equal(await w.check(), null);
  assert.equal(w.state().permission, 'allowed');
  assert.equal(w.state().connection, 'ready');
  assert.equal(w.state().error, '');
  assert.deepEqual(w.calls, ['clear', 'exchange', 'configure']);
});

test('foreground and setup button can finish the same permission grant together', async () => {
  const w = wallet({ allowed: true });
  assert.deepEqual(await Promise.all([w.check(), w.check()]), [null, null]);
  assert.deepEqual(w.calls, ['exchange', 'configure']);
  assert.equal(w.state().connection, 'ready');
});

test('revoking SMS permission invalidates an unfinished token exchange', async () => {
  let finish;
  const w = wallet({ allowed: true, post: () => new Promise(resolve => { finish = resolve; }) });
  const pending = w.check();
  await new Promise(resolve => setImmediate(resolve));
  w.setPermission(false);
  await w.check();
  finish({ data: { user_id: 'owner', sms_token: 'scoped' } });
  await pending;
  assert.deepEqual(w.calls, ['exchange', 'clear']);
  assert.equal(w.state().permission, 'off');
  assert.equal(w.state().connection, 'idle');
});

test('expired sessions leave SMS permission intact and show a separate connection error', async () => {
  const w = wallet({ allowed: true, post: () => { throw { response: { status: 401 } }; } });
  await w.check();
  assert.equal(w.state().permission, 'allowed');
  assert.equal(w.state().connection, 'error');
  assert.match(w.state().error, /Sign in again/);
  assert.deepEqual(w.calls, ['exchange']);
});

function photos({ cached, get, patch }) {
  const state = {
    user: { id: 'owner' },
    updateUser(fields) { state.user = { ...state.user, ...fields }; },
  };
  const files = new Map(cached ? [['user_avatar_owner', cached]] : []);
  const service = load('profilePhoto', {
    '@react-native-async-storage/async-storage': { default: {
      getItem: async key => files.get(key),
      setItem: async (key, value) => files.set(key, value),
      removeItem: async key => files.delete(key),
    } },
    '../api/client': { default: { get, patch } },
    '../stores/authStore': { useAuthStore: { getState: () => state } },
  });
  return { ...service, files, state };
}

const snapshot = url => ({ data: { id: 'owner', avatar_url: url, avatar_initialized: true } });

test('a new phone reads the cloud thumbnail and clears its offline copy on remote removal', async () => {
  let remote = 'data:image/jpeg;base64,AAA';
  const p = photos({ get: async () => snapshot(remote) });
  await p.refreshProfile('owner');
  assert.equal(p.state.user.avatar_url, remote);
  assert.equal(p.files.get('user_avatar_owner'), remote);
  remote = null;
  await p.refreshProfile('owner');
  assert.equal(p.state.user.avatar_url, null);
  assert.equal(p.files.size, 0);
});

test('only a previously unset profile receives a conditional migration of the old local image', async () => {
  const cached = 'data:image/jpeg;base64,ABC';
  const p = photos({ cached, get: async () => ({ data: { id: 'owner', avatar_initialized: false } }),
    patch: async (path, body) => {
      assert.equal(path, '/users/me');
      assert.equal(body.avatar_owner_id, 'owner');
      assert.equal(body.avatar_if_missing, true);
      assert.equal(body.avatar_url, cached);
      return snapshot('thumbnail');
    },
  });
  await p.refreshProfile('owner');
  assert.equal(p.state.user.avatar_url, 'thumbnail');
  assert.equal(p.files.get('user_avatar_owner'), 'thumbnail');
});

test('a failed save preserves the previous photo, and a late response cannot change another account', async () => {
  const p = photos({ get: async () => snapshot('old'), patch: async () => { throw Error('offline'); } });
  await p.refreshProfile('owner');
  await assert.rejects(p.saveProfilePhoto('owner', 'new'), /offline/);
  assert.equal(p.state.user.avatar_url, 'old');
  assert.equal(p.files.get('user_avatar_owner'), 'old');
  let finish;
  const q = photos({ patch: () => new Promise(resolve => { finish = resolve; }) });
  const pending = q.saveProfilePhoto('owner', 'new');
  q.state.user = { id: 'other' };
  finish(snapshot('new'));
  await pending;
  assert.equal(q.state.user.avatar_url, undefined);
  assert.equal(q.files.size, 0);
});

test('a slow profile refresh cannot undo a confirmed photo change', async () => {
  let finish;
  const p = photos({ get: () => new Promise(resolve => { finish = resolve; }), patch: async () => snapshot('new') });
  const pending = p.refreshProfile('owner');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await p.saveProfilePhoto('owner', 'new'), true);
  finish(snapshot('old'));
  await pending;
  assert.equal(p.state.user.avatar_url, 'new');
  assert.equal(p.files.get('user_avatar_owner'), 'new');
});
