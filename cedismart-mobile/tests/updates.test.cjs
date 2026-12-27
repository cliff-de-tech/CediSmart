const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto');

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

const apkContents = Buffer.alloc(200, 7);
const apkDigest = crypto.createHash('sha256').update(apkContents).digest('hex');
const asset = code => ({ name: 'CediSmart-' + code + '.apk', digest: 'sha256:' + apkDigest, state: 'uploaded' });
function app({ channel = 'preview', installer, assets = [], offline = false, download, files = new Map(), storage = new Map(), contents = apkContents, foreground = true } = {}) {
  const calls = [];
  const alerts = [];
  // Simulate the existing Kotlin verifier, not a trusted JS hash. A digest
  // mismatch deletes only the disposable native cache and never opens the OS.
  const native = installer && { ...installer, install: async (code, digest) => {
    const raw = files.get('file:///cache/cedismart-update.apk');
    if (!raw || code <= installer.versionCode || crypto.createHash('sha256').update(raw).digest('hex') !== digest) {
      files.delete('file:///cache/cedismart-update.apk');
      throw Error('Native verification rejected APK');
    }
    await installer.install(code, digest);
    return true;
  } };
  // Mock SDK 58's modern native task: real Android uses on-disk byte
  // offsets, Range, safe replacement on HTTP 200, and native file IO.
  function makeTask(path, options, offset = 0) {
    let pause, state = offset ? 'paused' : 'idle';
    let done;
    const start = async () => {
      state = 'active';
      calls.push(offset ? `resume:${offset}` : 'download');
      const progress = ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
        if (state !== 'active') return;
        files.set(path, Buffer.from(contents.subarray(0, totalBytesWritten)));
        options.onProgress({ bytesWritten: totalBytesWritten, totalBytes: totalBytesExpectedToWrite });
      };
      done = Promise.race([
        Promise.resolve().then(() => download ? download(progress, offset) : { status: offset ? 206 : 200 }),
        new Promise(resolve => { pause = () => resolve(null); }),
      ]).then(result => {
        if (result === null) { state = 'paused'; return null; }
        if (![200, 206].includes(result?.status)) { state = 'error'; throw Error('HTTP failure'); }
        files.set(path, Buffer.from(contents));
        state = 'completed';
        return { uri: path };
      });
      return done;
    };
    return {
      get state() { return state; }, downloadAsync: start, resumeAsync: start,
      pauseAsync: async () => { pause(); await done; }, release: () => {},
    };
  }
  class MockFile {
    constructor(uri) { this.uri = uri; }
    static createDownloadTask(_url, file, options) { return makeTask(file.uri, options); }
  }
  const updates = load('appUpdates', {
    'react-native': {
      Alert: { alert: (...args) => alerts.push(args) },
      Linking: { openURL: url => calls.push(url) },
      Platform: { OS: 'android' },
      AppState: { currentState: foreground ? 'active' : 'background' },
      NativeModules: { ApkInstaller: native },
    },
    'expo-updates': {
      runtimeVersion: '2.0.0', channel, isEnabled: true,
      checkForUpdateAsync: async () => { calls.push('check'); return { isAvailable: true }; },
      fetchUpdateAsync: async () => { calls.push('fetch'); return { isNew: true }; },
      reloadAsync: async () => { calls.push('reload'); },
    },
    'expo-file-system': { File: MockFile, DownloadTask: { fromSavable: (state, options) => makeTask(state.fileUri, options, Number(state.resumeData)) } },
    'expo-file-system/legacy': {
      cacheDirectory: 'file:///cache/',
      documentDirectory: 'file:///documents/',
      getInfoAsync: async uri => files.has(uri) ? { exists: true, isDirectory: false, size: files.get(uri).length } : { exists: false },
      deleteAsync: async uri => files.delete(uri),
      copyAsync: async ({ from, to }) => files.set(to, Buffer.from(files.get(from))),
      moveAsync: async ({ from, to }) => { files.set(to, files.get(from)); files.delete(from); },
    },
    'expo-constants': { default: {} },
    '@react-native-async-storage/async-storage': { default: {
      getItem: async key => storage.get(key) ?? null,
      setItem: async (key, value) => storage.set(key, value),
      removeItem: async key => storage.delete(key),
    } },
    axios: { default: { get: async () => {
      calls.push('release');
      if (offline) throw new Error('offline');
      return { data: { assets } };
    } } },
  });
  return { ...updates, calls, alerts, files, storage, setOffline: value => { offline = value; } };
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
  assert.deepEqual(installed, [[4, apkDigest]]);
});

test('native download publishes progress globally, verifies before installer launch, and ignores repeated checks', async () => {
  const phases = [];
  let finishDownload, reportProgress, finishInstall;
  const a = app({ assets: [asset(4)], download: progress => {
    reportProgress = progress;
    return new Promise(resolve => { finishDownload = resolve; });
  }, installer: {
    versionCode: 3, requestInstallPermission: async () => true,
    install: () => new Promise(resolve => { finishInstall = resolve; }),
  } });
  const unsubscribe = a.subscribeApkUpdateStatus(() => phases.push(a.getApkUpdateStatus().phase));
  await a.automaticUpdateCheck();
  assert.equal(a.getApkUpdateStatus().phase, 'available');
  a.alerts[0][2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.getApkUpdateStatus().phase, 'downloading');
  assert.equal(a.isApkUpdateBusy(a.getApkUpdateStatus()), true);
  reportProgress({ totalBytesWritten: 10, totalBytesExpectedToWrite: -1 });
  assert.equal(a.getApkUpdateStatus().percent, null);
  reportProgress({ totalBytesWritten: 50, totalBytesExpectedToWrite: 200 });
  assert.equal(a.getApkUpdateStatus().percent, 25);
  assert.equal(a.getApkUpdateStatus().bytesWritten, 50);
  await a.checkForUpdates(false);
  a.alerts[0][2][1].onPress();
  assert.deepEqual(a.calls, ['release', 'download']);
  finishDownload({ status: 200 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.getApkUpdateStatus().phase, 'verifying');
  assert.equal(a.isApkUpdateBusy(a.getApkUpdateStatus()), true);
  finishInstall(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.getApkUpdateStatus().phase, 'installer-opened');
  assert.equal(a.isApkUpdateBusy(a.getApkUpdateStatus()), false);
  assert.ok(phases.includes('downloading') && phases.includes('verifying'));
  unsubscribe();
});

test('the GitHub asset size provides a percentage when the native total is absent', async () => {
  let reportProgress, finishDownload;
  const a = app({ assets: [{ ...asset(4), size: 200 }], download: progress => {
    reportProgress = progress;
    return new Promise(resolve => { finishDownload = resolve; });
  }, installer: { versionCode: 3, requestInstallPermission: async () => true, install: async () => true } });
  await a.checkForUpdates(false);
  a.alerts[0][2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.getApkUpdateStatus().percent, 0);
  reportProgress({ totalBytesWritten: 150, totalBytesExpectedToWrite: -1 });
  assert.equal(a.getApkUpdateStatus().percent, 75);
  finishDownload({ status: 200 });
  await new Promise(resolve => setImmediate(resolve));
});

test('native download error resets busy state and does not launch installer; retry is allowed', async () => {
  let downloaded = 0, installed = 0;
  const a = app({ assets: [asset(4)], download: () => ({ status: ++downloaded === 1 ? 503 : 200 }), installer: {
    versionCode: 3, requestInstallPermission: async () => true,
    install: async () => { installed++; },
  } });
  await a.checkForUpdates(false);
  a.alerts[0][2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.getApkUpdateStatus().phase, 'interrupted');
  assert.equal(a.isApkUpdateBusy(a.getApkUpdateStatus()), false);
  assert.equal(installed, 0);
  await a.checkForUpdates(false);
  a.alerts.findLast(alert => alert[0] === 'Android update paused')[2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.getApkUpdateStatus().phase, 'installer-opened');
  assert.equal(installed, 1);
});

test('installation permission and external browser handoff are not marked as active downloads', async () => {
  const permission = app({ assets: [asset(4)], installer: {
    versionCode: 3, requestInstallPermission: async () => false,
  } });
  await permission.checkForUpdates(false);
  permission.alerts[0][2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(permission.getApkUpdateStatus().phase, 'ready');
  assert.deepEqual(permission.calls, ['release', 'download']);
  const browser = app({ assets: [asset(4)] });
  await browser.checkForUpdates(false);
  browser.alerts[0][2][1].onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(browser.getApkUpdateStatus().phase, 'browser');
  assert.equal(browser.isApkUpdateBusy(browser.getApkUpdateStatus()), false);
});

const savedPath = 'file:///documents/cedismart-downloaded-update.apk';
const nativePath = 'file:///cache/cedismart-update.apk';
const flush = () => new Promise(resolve => setImmediate(resolve));
const press = a => a.alerts.findLast(alert => Array.isArray(alert[2]))[2][1].onPress();

test('a blocked installation retains the downloaded APK even when Android deletes the native cache', async () => {
  const files = new Map();
  let attempt = 0;
  const a = app({ files, assets: [asset(5)], installer: {
    versionCode: 4, requestInstallPermission: async () => true,
    install: async () => {
      assert.deepEqual(files.get(nativePath), apkContents);
      if (++attempt === 1) { files.delete(nativePath); throw new Error('Android blocked launch'); }
    },
  } });
  await a.checkForUpdates(false); press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.ok(files.has(savedPath));
  assert.equal(files.has(nativePath), false);
  await a.checkForUpdates(false);
  assert.equal(a.alerts.at(-1)[2][1].text, 'Install Update');
  press(a); await flush();
  assert.equal(a.calls.filter(c => c === 'download').length, 1);
  assert.equal(attempt, 2);
  assert.equal(a.getApkUpdateStatus().phase, 'installer-opened');
});

test('saved installation can be retried offline after app restart and still requires consent', async () => {
  const files = new Map(), storage = new Map();
  let attempts = 0;
  const installer = { versionCode: 4, requestInstallPermission: async () => true, install: async () => { attempts++; } };
  const first = app({ files, storage, assets: [asset(5)], installer });
  await first.automaticUpdateCheck(); press(first); await flush();
  assert.equal(attempts, 1);
  const restarted = app({ files, storage, offline: true, installer });
  await restarted.automaticUpdateCheck();
  assert.equal(restarted.getApkUpdateStatus().phase, 'ready');
  assert.equal(attempts, 1);
  await restarted.checkForUpdates(false);
  assert.equal(restarted.alerts.at(-1)[2][1].text, 'Install Update');
  press(restarted); await flush();
  assert.equal(attempts, 2);
  assert.equal(restarted.calls.includes('download'), false);
});

test('denied install permission on a retry keeps the previous download', async () => {
  let allowed = true;
  const a = app({ assets: [asset(5)], installer: {
    versionCode: 4, requestInstallPermission: async () => allowed, install: async () => {},
  } });
  await a.checkForUpdates(false); press(a); await flush();
  allowed = false;
  await a.checkForUpdates(false); press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.ok(a.files.has(savedPath));
  assert.equal(a.calls.filter(c => c === 'download').length, 1);
});

test('a same-size corrupted saved APK is rejected by native verification; explicit redownload can recover', async () => {
  let attempts = 0;
  const a = app({ assets: [asset(5)], installer: {
    versionCode: 4, requestInstallPermission: async () => true, install: async () => { attempts++; },
  } });
  await a.checkForUpdates(false); press(a); await flush();
  a.files.set(savedPath, Buffer.alloc(apkContents.length, 8));
  await a.checkForUpdates(false); press(a); await flush();
  assert.equal(attempts, 1);
  assert.equal(a.files.has(savedPath), true);
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.equal(a.files.has(nativePath), false);
  await a.checkForUpdates(false);
  assert.equal(a.alerts.at(-1)[2][1].text, 'Install Update');
  assert.equal(a.alerts.at(-1)[2][2].text, 'Redownload');
  a.alerts.at(-1)[2][2].onPress(); await flush();
  assert.equal(attempts, 2);
  assert.equal(a.calls.filter(c => c === 'download').length, 2);
  assert.equal(a.getApkUpdateStatus().phase, 'installer-opened');
});

test('a truncated download is rejected before native verification', async () => {
  const a = app({ assets: [{ ...asset(5), size: 200 }], contents: Buffer.alloc(100, 7), installer: {
    versionCode: 4, requestInstallPermission: async () => true, install: async () => assert.fail('Invalid APK'),
  } });
  await a.checkForUpdates(false); press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'interrupted');
  assert.equal(a.files.has(savedPath), false);
  assert.equal(a.storage.has('apk_downloaded_v1'), false);
});

test('a complete-size but corrupted download is retained as a candidate, not handed to Android', async () => {
  const a = app({ assets: [{ ...asset(5), size: 200 }], contents: Buffer.alloc(200, 8), installer: {
    versionCode: 4, requestInstallPermission: async () => true, install: async () => assert.fail('Invalid APK'),
  } });
  await a.checkForUpdates(false); press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.equal(a.files.has(savedPath), true);
  assert.equal(a.files.has(nativePath), false);
  assert.equal(a.alerts.at(-1)[0], 'Installation not opened');
});

test('missing, withdrawn or superseded saved APKs are not offered for installation', async () => {
  const installer = { versionCode: 4, requestInstallPermission: async () => true, install: async () => {} };
  for (const scenario of ['missing', 'withdrawn', 'superseded', 'checksum-changed', 'installed']) {
    const first = app({ assets: [asset(5)], installer });
    await first.checkForUpdates(false); press(first); await flush();
    if (scenario === 'missing') first.files.delete(savedPath);
    const assets = scenario === 'withdrawn' ? [] : scenario === 'superseded' ? [asset(6)] : scenario === 'checksum-changed' ?
      [{ ...asset(5), digest: 'sha256:' + 'b'.repeat(64) }] : [asset(5)];
    const next = app({ files: first.files, storage: first.storage, assets,
      installer: scenario === 'installed' ? { ...installer, versionCode: 5 } : installer });
    await next.checkForUpdates(false);
    assert.notEqual(next.alerts.at(-1)[2]?.[1]?.text, 'Install Update');
    assert.equal(next.files.has(savedPath), false);
    assert.equal(next.storage.has('apk_downloaded_v1'), false);
  }
});

test('a matching APK downloaded before the OTA is recovered without a second download', async () => {
  const files = new Map([[nativePath, Buffer.from(apkContents)]]);
  const a = app({ files, assets: [{ ...asset(5), size: apkContents.length }], installer: {
    versionCode: 4, requestInstallPermission: async () => true, install: async () => {},
  } });
  await a.checkForUpdates(false);
  assert.equal(a.alerts.at(-1)[2][1].text, 'Install Update');
  press(a); await flush();
  assert.equal(a.calls.includes('download'), false);
  assert.ok(files.has(savedPath));
  assert.equal(a.getApkUpdateStatus().phase, 'installer-opened');
});

test('a same-size legacy cache is not trusted; native verification rejects the corruption', async () => {
  const files = new Map([[nativePath, Buffer.alloc(apkContents.length, 8)]]);
  const a = app({ files, assets: [{ ...asset(5), size: apkContents.length }], installer: {
    versionCode: 4, requestInstallPermission: async () => true, install: async () => assert.fail('Invalid APK'),
  } });
  await a.checkForUpdates(false);
  assert.equal(a.alerts.at(-1)[2][1].text, 'Install Update');
  assert.equal(a.files.has(savedPath), true);
  press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.equal(a.files.has(nativePath), false);
  assert.equal(a.alerts.at(-1)[0], 'Installation not opened');
});

test('a downloaded document interrupted during the old verifier is recovered without downloading again', async () => {
  const files = new Map([[savedPath, Buffer.from(apkContents)]]);
  let launches = 0;
  const a = app({ files, assets: [{ ...asset(5), size: apkContents.length }], installer: {
    versionCode: 4, requestInstallPermission: async () => true, install: async () => { launches++; },
  } });
  await a.checkForUpdates(false);
  assert.equal(launches, 0);
  assert.equal(a.alerts.at(-1)[2][1].text, 'Install Update');
  press(a); await flush();
  assert.equal(launches, 1);
  assert.equal(a.calls.includes('download'), false);
  assert.equal(a.getApkUpdateStatus().phase, 'installer-opened');
});

test('pending compatible OTA is offered before a newer APK', async () => {
  const a = app({ assets: [asset(5)], installer: { versionCode: 4, requestInstallPermission: async () => true } });
  await a.checkForUpdates(true);
  assert.deepEqual(a.calls, []);
  assert.equal(a.alerts.at(-1)[0], 'Update ready');
});

const partialPath = 'file:///documents/cedismart-partial-update.apk';
const knownAsset = code => ({ ...asset(code), size: apkContents.length });
const noInstall = { versionCode: 4, requestInstallPermission: async () => true, install: async () => assert.fail('Unexpected installer launch') };

test('explicit pause commits progress before stopping and survives reopening, then resumes from actual disk bytes', async () => {
  let progress;
  const files = new Map(), storage = new Map();
  const first = app({ files, storage, assets: [knownAsset(5)], installer: noInstall,
    download: report => { progress = report; return new Promise(() => {}); } });
  await first.automaticUpdateCheck();
  press(first); await flush();
  progress({ totalBytesWritten: 83, totalBytesExpectedToWrite: 200 });
  assert.equal(first.updateAction(first.getApkUpdateStatus(), false, false).label, 'Pause Download');
  await first.performUpdateAction(false); await flush();
  assert.equal(first.getApkUpdateStatus().phase, 'paused');
  assert.equal(files.get(partialPath).length, 83);
  assert.equal(JSON.parse(storage.get('apk_transfer_v1')).paused, true);
  const restarted = app({ files, storage, assets: [knownAsset(5)], installer: noInstall, foreground: false });
  await restarted.automaticUpdateCheck(); await flush();
  assert.equal(restarted.getApkUpdateStatus().phase, 'paused');
  assert.equal(restarted.getApkUpdateStatus().bytesWritten, 83);
  await restarted.retryInterruptedUpdate();
  assert.equal(restarted.calls.filter(c => c.startsWith('resume')).length, 0);
  assert.equal(restarted.updateAction(restarted.getApkUpdateStatus(), false, false).label, 'Resume Download');
  await restarted.performUpdateAction(false);
  assert.ok(restarted.calls.includes('resume:83'));
  assert.equal(restarted.getApkUpdateStatus().phase, 'ready');
  assert.equal(files.get(savedPath).length, 200);
  assert.equal(storage.has('apk_transfer_v1'), false);
});

test('network loss preserves bytes and reconnect automatically resumes, but never opens the installer', async () => {
  let count = 0;
  const a = app({ assets: [knownAsset(5)], installer: noInstall, download: (progress, offset) => {
    if (++count === 1) {
      progress({ totalBytesWritten: 61, totalBytesExpectedToWrite: 200 });
      return Promise.reject(new Error('Connection lost'));
    }
    assert.equal(offset, 61);
    return { status: 206 };
  } });
  await a.automaticUpdateCheck(); press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'interrupted');
  assert.equal(a.files.get(partialPath).length, 61);
  a.setOffline(true);
  await a.retryInterruptedUpdate(); await flush();
  assert.equal(count, 1);
  a.setOffline(false);
  await Promise.all([a.retryInterruptedUpdate(), a.retryInterruptedUpdate()]); await flush();
  assert.equal(count, 2);
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.equal(a.updateAction(a.getApkUpdateStatus(), false, false).label, 'Install Update');
});

test('process death without a pause recovers from persisted identity and actual partial file length', async () => {
  const files = new Map(), storage = new Map();
  let report;
  const first = app({ files, storage, assets: [knownAsset(5)], installer: noInstall,
    download: progress => { report = progress; return new Promise(() => {}); } });
  await first.automaticUpdateCheck(); press(first); await flush();
  report({ totalBytesWritten: 122, totalBytesExpectedToWrite: 200 });
  assert.equal(JSON.parse(storage.get('apk_transfer_v1')).paused, false);
  const reopened = app({ files, storage, assets: [knownAsset(5)], installer: noInstall });
  await reopened.automaticUpdateCheck(); await flush();
  assert.deepEqual(reopened.calls, ['release', 'resume:122']);
  assert.equal(reopened.getApkUpdateStatus().phase, 'ready');
});

test('completed partial after process death becomes ready offline without fetching bytes or launching installer', async () => {
  const files = new Map([[partialPath, Buffer.from(apkContents)]]);
  const a = app({ files, offline: true, installer: noInstall });
  const apk = a.newerApk([knownAsset(5)], 4);
  a.storage.set('apk_transfer_v1', JSON.stringify({ apk, paused: false }));
  await a.automaticUpdateCheck();
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.equal(files.has(partialPath), false);
  assert.deepEqual(files.get(savedPath), apkContents);
  assert.deepEqual(a.calls, ['release']);
});

test('newer or changed release never resumes bytes belonging to another asset', async () => {
  for (const assets of [[knownAsset(6)], [{...knownAsset(5), digest: 'sha256:' + 'a'.repeat(64)}], []]) {
    const a = app({ assets, installer: noInstall });
    a.storage.set('apk_transfer_v1', JSON.stringify({ apk: a.newerApk([knownAsset(5)], 4), paused: false }));
    a.files.set(partialPath, Buffer.alloc(70));
    await a.automaticUpdateCheck(); await flush();
    assert.equal(a.files.has(partialPath), false);
    assert.equal(a.storage.has('apk_transfer_v1'), false);
    assert.deepEqual(a.calls, ['release']);
  }
});

test('a foreground download can open Android approval once; leaving the app before completion keeps the candidate ready', async () => {
  const files = new Map(); let installs = 0;
  const installer = { versionCode: 4, requestInstallPermission: async () => true, install: async () => { installs++; } };
  const a = app({ files, assets: [knownAsset(5)], installer, foreground: false });
  await a.automaticUpdateCheck(); press(a); await flush();
  assert.equal(a.getApkUpdateStatus().phase, 'ready');
  assert.equal(installs, 0);
  const restarted = app({ files, storage: a.storage, assets: [knownAsset(5)], installer });
  await restarted.automaticUpdateCheck();
  await restarted.performUpdateAction(false);
  assert.equal(installs, 1);
  assert.equal(restarted.calls.includes('download'), false);
  await restarted.performUpdateAction(false);
  assert.equal(installs, 2, 'cancelled Android confirmation may be reopened without redownload');
});

test('unknown-size or oversized partial is never guessed at and OTA restart is not forced mid-download', async () => {
  const a = app({ assets: [knownAsset(5)], installer: noInstall, foreground: false });
  a.storage.set('apk_transfer_v1', JSON.stringify({ apk: a.newerApk([knownAsset(5)], 4), paused: true }));
  a.files.set(partialPath, Buffer.alloc(201));
  await a.automaticUpdateCheck();
  assert.equal(a.getApkUpdateStatus().bytesWritten, 0);
  await a.performUpdateAction(false);
  assert.ok(a.calls.includes('download'));
  assert.equal(a.calls.some(c => c.startsWith('resume:')), false);
  const status = {phase:'downloading', percent:50, bytesWritten:100, bytesExpected:200, build:5};
  assert.equal(a.updateAction(status, true, false).label, 'Pause Download');
  assert.equal(a.updateAction({...status, phase:'paused'}, true, false).label, 'Restart to Update');
});

test('native installer keeps digest, package, version and certificate checks ahead of Android intent', () => {
  const source = fs.readFileSync('plugins/native/ApkInstaller.kt', 'utf8');
  const launch = source.indexOf('context.startActivity(Intent(Intent.ACTION_VIEW)');
  assert.ok(launch > 0);
  for (const check of ['MessageDigest.getInstance("SHA-256")','== expectedDigest','next.packageName == context.packageName',
    'next.versionCode == version','version > current.versionCode','current.signatures.contentEquals(next.signatures)']) {
    assert.ok(source.includes(check) && source.indexOf(check) < launch, check);
  }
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

test('in-app progress follows the Expo fraction and shows completion only when ready', () => {
  const { updateProgress, getApkUpdateStatus } = app();
  const status = getApkUpdateStatus();
  const ota = { isDownloading: true, isUpdatePending: false };
  for (const [fraction, expected] of [[0,0],[0.29,29],[0.579,57],[0.9999,99],[1,100],[undefined,null],[NaN,null],[-1,null]]) {
    assert.equal(updateProgress(status, { ...ota, downloadProgress: fraction }).percent, expected);
  }
  assert.equal(updateProgress(status, { ...ota, isDownloading:false, downloadProgress:0.7 }), null);
  const ready = updateProgress(status, { isUpdatePending:true, isDownloading:false });
  assert.equal(ready.percent,100);
  assert.match(ready.label,/Restart/);
});

test('Android download, verification and errors have separate states', () => {
  const { updateProgress } = app();
  const ota = { isDownloading:false, isUpdatePending:false };
  const apk = { phase:'downloading', percent:37, bytesWritten:37000000, bytesExpected:100000000 };
  assert.equal(updateProgress(apk,ota).detail, '37.0 MB of 100.0 MB');
  assert.equal(updateProgress(apk,ota).percent,37);
  assert.equal(updateProgress({...apk, phase:'verifying'},ota).percent,100);
  assert.equal(updateProgress({...apk, phase:'error'},ota).percent,null);
});

test('wallet sync shows pending alerts offline before account queries resolve, then refreshes after reconnect', async () => {
  let network, event, dispose, connected = false;
  const state = {};
  const refreshed = [];
  const receiver = {
    pendingWalletAlerts: async owner => [{id:'a',provider:'MTN',owner}],
  };
  const {useWalletSync} = load('../hooks/useWalletSync', {
    react: {useEffect: start=>{dispose=start();}},
    '@react-native-community/netinfo': {default:{
      fetch: async()=>({isConnected:connected}),
      addEventListener: callback=>{network=callback;return ()=>{};},
    }},
    'react-native': {
      NativeModules:{MomoSyncModule:receiver}, Platform:{OS:'android'},
      PermissionsAndroid:{PERMISSIONS:{RECEIVE_SMS:'sms'},check:async()=>true},
      AppState:{addEventListener:()=>({remove(){}})},
      DeviceEventEmitter:{addListener:(_name,fn)=>{event=fn;return {remove(){}};}},
    },
    '@tanstack/react-query': {
      useQuery:()=>({data:undefined}),
      useQueryClient:()=>({invalidateQueries:({queryKey})=>refreshed.push(queryKey[0])}),
    },
    '../api/client': {getActiveTokens:async()=>assert.fail('Do not exchange tokens while offline')},
    '../stores/authStore': {useAuthStore: select=>select({user:{id:'p',has_premium_access:true}})},
    '../services/walletSync': {
      useWalletStatus:{setState:edit=>Object.assign(state,edit)},
      showWalletStatus:message=>{state.message=message;},
    },
  });
  useWalletSync();
  network({isConnected:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.pendingAlerts[0].owner,'p');
  assert.equal(state.connection,'offline');
  assert.equal(state.permission,'allowed');
  connected=true;
  network({isConnected:true});
  assert.ok(refreshed.includes('accounts'));
  receiver.pendingWalletAlerts=async()=>[];
  event('Wallet transaction synced.');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.pendingAlerts.length,0);
  assert.ok(refreshed.includes('transactions'));
  dispose();
});

test('AI beta checks its Expo channel without fetching the shared preview APK', async () => {
  const a = app({ channel: 'ai-beta', installer: { versionCode: 7 }, assets: [asset(8)] });
  await a.automaticUpdateCheck();
  await a.checkForUpdates(false);
  assert.deepEqual(a.calls, ['check', 'fetch']);
});
