import { Alert, AppState, Linking, NativeModules, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import * as FileSystem from 'expo-file-system/legacy';
import { DownloadTask, File } from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import axios from 'axios';

const repo = 'cliff-de-tech/CediSmart';
const release = 'android-preview';
const installer = NativeModules.ApkInstaller;
const preview = Platform.OS === 'android' && Updates.channel === 'preview';
export const appVersion = Updates.runtimeVersion || Constants.expoConfig?.version || 'unknown';
export const updateMode = preview ? 'Automatic · APKs need approval' : 'Automatic on launch';

type Apk = { code: number; url: string; digest: string; size: number | null };
type Asset = { name: string; digest?: string; state: string; size?: number };

type ApkUpdatePhase = 'idle' | 'available' | 'preparing' | 'permission' | 'downloading' | 'pausing' | 'paused' | 'interrupted' | 'verifying' | 'ready' | 'installer-opened' | 'browser' | 'error';
export type ApkUpdateStatus = Readonly<{
  phase: ApkUpdatePhase;
  build: number | null;
  bytesWritten: number;
  bytesExpected: number | null;
  percent: number | null;
}>;

// Shared snapshot: automatic checks can start the download outside Settings.
let apkStatus: ApkUpdateStatus = { phase: 'idle', build: null, bytesWritten: 0, bytesExpected: null, percent: null };
const apkListeners = new Set<() => void>();
export const getApkUpdateStatus = () => apkStatus;
export function subscribeApkUpdateStatus(listener: () => void) {
  apkListeners.add(listener);
  return () => { apkListeners.delete(listener); };
}
export function isApkUpdateBusy(status: ApkUpdateStatus) {
  return status.phase === 'preparing' || status.phase === 'downloading' || status.phase === 'pausing' || status.phase === 'verifying';
}
function setApkStatus(status: ApkUpdateStatus) {
  apkStatus = status;
  for (const listener of apkListeners) listener();
}
function setApkPhase(phase: ApkUpdatePhase, build: number) {
  setApkStatus({ ...apkStatus, phase, build });
}
function reportDownloadProgress({ totalBytesWritten, totalBytesExpectedToWrite }: {
  totalBytesWritten: number;
  totalBytesExpectedToWrite: number;
}) {
  if (apkStatus.phase !== 'downloading') return;
  const bytesExpected = currentApk?.size ?? (Number.isFinite(totalBytesExpectedToWrite) && totalBytesExpectedToWrite > 0
    ? totalBytesExpectedToWrite : apkStatus.bytesExpected);
  const bytesWritten = Number.isFinite(totalBytesWritten) ? Math.min(bytesExpected ?? Infinity, Math.max(0, totalBytesWritten)) : 0;
  const percent = bytesExpected === null ? null : Math.min(100, Math.floor(bytesWritten / bytesExpected * 100));
  // Avoid re-rendering Settings for every small native download chunk.
  if (percent === apkStatus.percent && bytesExpected === apkStatus.bytesExpected &&
      Math.floor(bytesWritten / 1048576) === Math.floor(apkStatus.bytesWritten / 1048576)) return;
  setApkStatus({ ...apkStatus, bytesWritten, bytesExpected, percent });
}

export function newerApk(assets: Asset[], installed: number): Apk | undefined {
  let latest: Apk | undefined;
  for (const asset of assets) {
    const match = /^CediSmart-([1-9]\d{0,9})\.apk$/.exec(asset.name);
    if (!match || asset.state !== 'uploaded') continue;
    const code = Number(match[1]);
    if (code <= installed || code <= (latest?.code ?? 0) || code > 2100000000) continue;
    if (!asset.digest || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
      throw new Error('Missing release checksum');
    }
    latest = { code, digest: asset.digest.slice(7),
      size: typeof asset.size === 'number' && Number.isSafeInteger(asset.size) && asset.size > 0 ? asset.size : null,
      url: `https://github.com/${repo}/releases/download/${release}/${asset.name}` };
  }
  return latest;
}

function installedCode() {
  return installer?.versionCode ?? (appVersion === '2.0.0' ? 1 : undefined);
}

async function findApk() {
  if (!preview) return;
  // The initial 2.0.0 preview used the default Android versionCode of 1.
  const installed = installedCode();
  if (!installed) throw new Error('Unknown installed build');
  const response = await axios.get(`https://api.github.com/repos/${repo}/releases/tags/${release}`, {
    timeout: 12000, validateStatus: status => status === 200 || status === 404,
  });
  if (response.status === 404) return;
  return newerApk(response.data.assets, installed);
}

// Keep the complete downloaded candidate in private persistent storage.
// A saved candidate is not proof of integrity: Android's existing native
// installer always checks SHA-256, package, version and signing certificate
// on a disposable cache copy before handing anything to the OS installer.
const downloadedKey = 'apk_downloaded_v1';
const savedUri = () => FileSystem.documentDirectory && FileSystem.documentDirectory + 'cedismart-downloaded-update.apk';
const cacheUri = () => FileSystem.cacheDirectory && FileSystem.cacheDirectory + 'cedismart-update.apk';

async function discardSaved() {
  await AsyncStorage.removeItem(downloadedKey);
  for (const uri of [savedUri(), cacheUri()]) {
    if (uri) await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

async function readSaved(): Promise<Apk | undefined> {
  if (!preview || !installer || !savedUri()) return;
  const raw = await AsyncStorage.getItem(downloadedKey);
  if (!raw) return;
  let apk: Apk | undefined;
  try { apk = JSON.parse(raw); } catch { /* invalid metadata */ }
  if (!apk || !Number.isSafeInteger(apk.code) || apk.code <= (installedCode() ?? Infinity) ||
      apk.code > 2100000000 || !/^[a-f0-9]{64}$/.test(apk.digest) ||
      apk.url !== `https://github.com/${repo}/releases/download/${release}/CediSmart-${apk.code}.apk` ||
      !Number.isSafeInteger(apk.size) || (apk.size ?? 0) <= 0) {
    await discardSaved();
    return;
  }
  const info = await FileSystem.getInfoAsync(savedUri()!);
  if (!info.exists || info.isDirectory || info.size !== apk.size) {
    await discardSaved();
    return;
  }
  return apk;
}

function sameApk(a: Apk | undefined, b: Apk) {
  return a?.code === b.code && a.digest === b.digest && (b.size === null || a.size === b.size);
}

// Only check file completeness in JavaScript. Streaming a large APK through
// Hermes was duplicating the native verification and could occupy the phone
// for minutes. A matching size is not a security check; never launch an APK
// directly or bypass ApkInstaller.install.
async function completeSize(uri: string, apk: Apk): Promise<number> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || info.isDirectory || !Number.isSafeInteger(info.size) || info.size <= 0 ||
      (apk.size !== null && info.size !== apk.size)) throw new Error('Incomplete APK');
  return info.size;
}
async function rememberCandidate(uri: string, apk: Apk): Promise<Apk> {
  const candidate = { ...apk, size: await completeSize(uri, apk) };
  await AsyncStorage.setItem(downloadedKey, JSON.stringify(candidate));
  return candidate;
}

// The Android SDK 58 DownloadTask uses native file IO and HTTP Range. Its
// Android resume token is the on-disk byte count; it truncates to that offset
// before appending a 206 response, and safely replaces the partial file if the
// origin ignores Range and returns 200. The final native digest and signing
// checks remain mandatory even for a full-length recovered file.
const transferKey = 'apk_transfer_v1';
const partialUri = () => FileSystem.documentDirectory && FileSystem.documentDirectory + 'cedismart-partial-update.apk';
type Transfer = { apk: Apk; paused: boolean };
let currentApk: Apk | undefined;
let installing = false;
let activeTask: DownloadTask | undefined;
let pausing: Promise<void> | undefined;
let downloadAttempt = 0;

function validApk(apk: Apk | undefined): apk is Apk {
  return !!apk && Number.isSafeInteger(apk.code) && apk.code > (installedCode() ?? Infinity) &&
    apk.code <= 2100000000 && /^[a-f0-9]{64}$/.test(apk.digest) &&
    apk.url === `https://github.com/${repo}/releases/download/${release}/CediSmart-${apk.code}.apk` &&
    (apk.size === null || (Number.isSafeInteger(apk.size) && apk.size > 0));
}
async function discardTransfer() {
  await AsyncStorage.removeItem(transferKey);
  const uri = partialUri();
  if (uri) await FileSystem.deleteAsync(uri, { idempotent: true });
}
async function readTransfer(): Promise<Transfer | undefined> {
  if (!preview || !installer) return;
  const raw = await AsyncStorage.getItem(transferKey);
  if (!raw) return;
  let transfer: Transfer | undefined;
  try { transfer = JSON.parse(raw); } catch { /* malformed */ }
  if (!transfer || !validApk(transfer.apk) || typeof transfer.paused !== 'boolean') {
    await discardTransfer();
    return;
  }
  return transfer;
}
async function saveTransfer(apk: Apk, paused: boolean) {
  await AsyncStorage.setItem(transferKey, JSON.stringify({ apk, paused }));
}
async function partialSize(apk: Apk) {
  const uri = partialUri();
  if (!uri) return 0;
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || info.isDirectory || !Number.isSafeInteger(info.size) || info.size < 0) return 0;
  if (apk.size === null || info.size > apk.size) {
    await FileSystem.deleteAsync(uri, { idempotent: true });
    return 0;
  }
  return info.size;
}
function markProgress(apk: Apk, phase: ApkUpdatePhase, bytes = 0) {
  currentApk = apk;
  setApkStatus({ phase, build: apk.code, bytesWritten: bytes, bytesExpected: apk.size,
    percent: apk.size === null ? null : Math.min(100, Math.floor(bytes / apk.size * 100)) });
}
function markReady(apk: Apk, phase: 'ready' | 'installer-opened' = 'ready') {
  markProgress(apk, phase, apk.size ?? 0);
}
async function finalizeTransfer(apk: Apk) {
  const partial = partialUri(), saved = savedUri();
  if (!partial || !saved) throw new Error('No app storage');
  await completeSize(partial, apk);
  await FileSystem.deleteAsync(saved, { idempotent: true });
  // Both files are in the same private documents directory. If interrupted
  // after this move but before metadata is saved, recoverPreviousDownload
  // finds the full-size candidate on the next check.
  await FileSystem.moveAsync({ from: partial, to: saved });
  const candidate = await rememberCandidate(saved, apk);
  await AsyncStorage.removeItem(transferKey);
  return candidate;
}

async function launchInstaller(apk: Apk) {
  if (!installer) throw new Error('No native installer');
  const saved = savedUri(), cache = cacheUri();
  if (!saved || !cache) throw new Error('No app storage');
  const retained = await readSaved();
  if (!sameApk(retained, apk) || !retained) throw new Error('Saved APK is missing');
  markReady(retained);
  if (!await installer.requestInstallPermission()) {
    Alert.alert('Allow installation', 'After allowing CediSmart to install updates, return and tap Install Update. Your download is saved.');
    return;
  }
  setApkPhase('verifying', apk.code);
  await FileSystem.deleteAsync(cache, { idempotent: true });
  await FileSystem.copyAsync({ from: saved, to: cache });
  // Mandatory: native checksum, package ID, version and signing certificate.
  await installer.install(apk.code, apk.digest);
  markReady(retained, 'installer-opened');
}

async function install(apk: Apk, reuse = false, restart = false, automatic = false) {
  if (installing || checking) return;
  installing = true;
  const attempt = ++downloadAttempt;
  let retained: Apk | undefined;
  let task: DownloadTask | undefined;
  try {
    markProgress(apk, 'preparing');
    if (!installer) {
      await Linking.openURL(apk.url);
      setApkPhase('browser', apk.code);
      return;
    }
    if (reuse) {
      retained = await readSaved();
      if (!retained || !sameApk(retained, apk)) throw new Error('Saved APK is missing');
    } else {
      const partial = partialUri();
      if (!partial) throw new Error('No app storage');
      const existing = await readTransfer();
      if (restart || !existing || !sameApk(existing.apk, apk)) {
        await discardTransfer();
        await discardSaved();
      }
      // Journal the release identity before writing any bytes. Manual pause
      // survives process death; an unpaused interrupted transfer is resumable.
      await saveTransfer(apk, false);
      const offset = await partialSize(apk);
      if (apk.size !== null && offset === apk.size) {
        retained = await finalizeTransfer(apk);
      } else {
        const options = { onProgress: ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) => {
          if (attempt === downloadAttempt) reportDownloadProgress({ totalBytesWritten: bytesWritten, totalBytesExpectedToWrite: totalBytes });
        } };
        task = offset > 0
          ? DownloadTask.fromSavable({ url: apk.url, fileUri: partial, isDirectory: false, resumeData: String(offset) }, options)
          : File.createDownloadTask(apk.url, new File(partial), options);
        activeTask = task;
        markProgress(apk, 'downloading', offset);
        const file = await (offset > 0 ? task.resumeAsync() : task.downloadAsync());
        if (pausing) await pausing;
        if (!file) {
          const bytes = await partialSize(apk);
          if (apk.size !== null && bytes === apk.size) retained = await finalizeTransfer(apk);
          else {
            markProgress(apk, 'paused', bytes);
            return;
          }
        } else {
          retained = await finalizeTransfer(apk);
        }
      }
    }
    markReady(retained);
    // Explicit foreground downloads may proceed directly to Android's system
    // confirmation. Recovery never opens the installer unexpectedly.
    if (reuse || (!automatic && !pausing && AppState.currentState === 'active')) {
      await launchInstaller(retained);
    }
  } catch {
    if (retained) {
      markReady(retained);
      Alert.alert('Installation not opened', 'The download is saved. Try Install Update again, or redownload if verification keeps failing.', [
        { text: 'Close', style: 'cancel' },
        { text: 'Redownload', onPress: () => void install(apk, false, true) },
      ]);
    } else if (installer && !reuse) {
      const transfer = await readTransfer().catch(() => undefined);
      const bytes = await partialSize(apk).catch(() => 0);
      // Never throw away valid partial bytes on network loss. Only an explicit
      // restart, superseded release, or invalid metadata/size may discard them.
      markProgress(apk, transfer?.paused ? 'paused' : 'interrupted', bytes);
    } else {
      setApkPhase('error', apk.code);
      if (!automatic) Alert.alert('Update unavailable', 'Check for updates again. Keep your current app installed.');
    }
  } finally {
    activeTask = undefined;
    try { task?.release(); } catch { /* the native task is already settled */ }
    installing = false;
    pausing = undefined;
  }
}

export async function pauseApkDownload() {
  const task = activeTask, apk = currentApk;
  if (!task || !apk || apkStatus.phase !== 'downloading' || pausing) return;
  setApkPhase('pausing', apk.code);
  // Persist user intent before requesting native pause. Do not rely on a JS
  // progress event or an opaque token that could be lost on app termination.
  pausing = saveTransfer(apk, true).then(async () => {
    if (task.state === 'active') await task.pauseAsync();
  }).catch(() => {
    // The task may have completed while the pause was being persisted. Its
    // normal completion path handles that race. If still active allow retry.
    if (activeTask === task && task.state === 'active') {
      pausing = undefined;
      setApkPhase('downloading', apk.code);
    }
  });
  // pauseAsync awaits the native download, not the enclosing install() call.
  await pausing;
}

function offerApk(apk: Apk, saved = false, transfer?: Transfer) {
  if (saved) markReady(apk);
  Alert.alert(saved ? 'Android update downloaded' : transfer ? 'Android update paused' : 'Android update available', saved
    ? 'The APK is already saved. Android will verify it before asking to install.'
    : transfer ? 'Your progress is saved. Continue downloading when ready.' : installer ? 'Download the new CediSmart build? Android will ask before installing it.'
      : 'Download the new APK in your browser, then open the download to update CediSmart. Keep your current app installed.', [
    { text: 'Later', style: 'cancel' },
    { text: saved ? 'Install Update' : transfer ? 'Resume Download' : 'Download', onPress: () => void install(apk, saved) },
    ...(saved ? [{ text: 'Redownload', onPress: () => void install(apk, false, true) }] : []),
  ]);
}

// Expo downloads compatible updates on launch and applies them on the next
// launch. Never interrupt an active transaction with an automatic reload.
// Recover a complete-size candidate interrupted before the metadata write in
// the old JavaScript verifier, or left in the legacy native cache. Size is
// only a recovery hint: the native verifier rejects corruption or tampering
// before Android ever receives the file.
async function recoverPreviousDownload(apk: Apk): Promise<Apk | undefined> {
  const cache = cacheUri(), saved = savedUri();
  if (!installer || !cache || !saved || apk.size === null) return;
  try {
    // In particular, do not overwrite the saved download if verification
    // was interrupted. Verify it natively only after explicit consent.
    return await rememberCandidate(saved, apk);
  } catch { /* no complete saved file */ }
  try {
    await completeSize(cache, apk);
    await FileSystem.deleteAsync(saved, { idempotent: true });
    await FileSystem.copyAsync({ from: cache, to: saved });
    return await rememberCandidate(saved, apk);
  } catch { return; }
}

type NativeCheck = { apk?: Apk; saved: boolean; failed: boolean; transfer?: Transfer };
let checking: Promise<NativeCheck> | undefined;
async function resolveNative(): Promise<NativeCheck> {
  if (!preview) return { saved: false, failed: false };
  const local = await readSaved();
  let transfer = await readTransfer();
  if (local) markReady(local);
  else if (transfer) markProgress(transfer.apk, transfer.paused ? 'paused' : 'interrupted', await partialSize(transfer.apk));
  let latest: Apk | undefined;
  let failed = false;
  try { latest = await findApk(); }
  catch { failed = true; }
  if (local && (failed || (latest && sameApk(local, latest)))) {
    if (transfer) await discardTransfer();
    markReady(local);
    return { apk: local, saved: true, failed };
  }
  if (local) await discardSaved();
  if (!failed && transfer && (!latest || !sameApk(transfer.apk, latest))) {
    await discardTransfer();
    transfer = undefined;
  }
  const apk = latest ?? (failed ? transfer?.apk : undefined);
  if (apk) {
    const recovered = await recoverPreviousDownload(apk);
    if (recovered) {
      if (transfer) await discardTransfer();
      markReady(recovered);
      return { apk: recovered, saved: true, failed };
    }
    if (transfer) {
      const bytes = await partialSize(transfer.apk);
      if (transfer.apk.size !== null && bytes === transfer.apk.size) {
        const retained = await finalizeTransfer(transfer.apk);
        markReady(retained);
        return { apk: retained, saved: true, failed };
      }
      markProgress(apk, transfer.paused ? 'paused' : 'interrupted', bytes);
    } else markProgress(apk, 'available');
    return { apk, saved: false, failed, transfer };
  }
  currentApk = undefined;
  setApkStatus({ phase: 'idle', build: null, bytesWritten: 0, bytesExpected: null, percent: null });
  return { saved: false, failed };
}
function checkNative() {
  return checking ??= resolveNative().finally(() => { checking = undefined; });
}

let lastCheck = 0;
export async function automaticUpdateCheck() {
  if (__DEV__ || !preview || installing || Date.now() - lastCheck < 12 * 3600000) return;
  lastCheck = Date.now();
  try {
    const { apk, saved, transfer, failed } = await checkNative();
    if (installing) return;
    if (apk && transfer && !transfer.paused && !failed) {
      void install(apk, false, false, true);
      return;
    }
    if (apk && !saved && !transfer && await AsyncStorage.getItem('apk_prompt') !== String(apk.code)) {
      if (installing) return;
      offerApk(apk);
      await AsyncStorage.setItem('apk_prompt', String(apk.code));
    }
  } catch {
    // Offline launch must not interrupt sign-in. Manual checks report failures.
  }
}

// Called only when internet becomes reachable or the app returns to foreground.
// A deliberate pause is never overridden; recovery doesn't launch an installer.
export async function retryInterruptedUpdate() {
  if (__DEV__ || !preview || installing || checking || apkStatus.phase !== 'interrupted') return;
  try {
    const { apk, transfer, failed } = await checkNative();
    if (apk && transfer && !transfer.paused && !failed && !installing) void install(apk, false, false, true);
  } catch { /* retain existing progress */ }
}

function restartPrompt() {
  Alert.alert('Update ready', 'Restart now or apply the downloaded update next time you open CediSmart.', [
    { text: 'Later', style: 'cancel' },
    { text: 'Restart', onPress: () => void Updates.reloadAsync().catch(() =>
      Alert.alert('Restart needed', 'Close and reopen CediSmart to finish updating.')) },
  ]);
}

export async function checkForUpdates(pending: boolean) {
  if (installing) return;
  if (__DEV__) {
    Alert.alert('Development build', 'Check for updates from an installed preview or production build.');
    return;
  }
  if (pending) return restartPrompt();
  const { apk, saved, transfer, failed: nativeFailed } = await checkNative().catch((): NativeCheck => ({ saved: false, failed: true }));
  if (apk) return offerApk(apk, saved, transfer);
  try {
    if (!Updates.isEnabled) throw new Error('Updates disabled');
    const update = await Updates.checkForUpdateAsync();
    if (update.isAvailable || update.isRollBackToEmbedded) {
      const result = await Updates.fetchUpdateAsync();
      if (result.isNew || result.isRollBackToEmbedded) return restartPrompt();
    }
    if (nativeFailed) {
      Alert.alert('Partial check', 'No new in-app updates. Could not check for Android builds. Try again later.');
    } else if (Platform.OS === 'android' && Updates.channel === 'production') {
      Alert.alert('No in-app update', 'Check Google Play for a newer Android build.', [
        { text: 'Close' }, { text: 'Google Play', onPress: () => void Linking.openURL(
          'https://play.google.com/store/apps/details?id=com.cedismart.app'
        ).catch(() => Alert.alert('Could not open Google Play')) },
      ]);
    } else {
      Alert.alert('No update available', preview ? 'No newer Android build or compatible in-app update.' :
        'No compatible in-app update. Check your app store for new builds.');
    }
  } catch {
    Alert.alert('Update check failed', 'Check your connection and try again later.');
  }
}

export function updateAction(apk: ApkUpdateStatus, pending: boolean, otaDownloading: boolean) {
  if (apk.phase === 'downloading') return { label: 'Pause Download', enabled: true };
  if (isApkUpdateBusy(apk)) return { label: apk.phase === 'verifying' ? 'Verifying Update' : apk.phase === 'pausing' ? 'Pausing Download' : 'Preparing Update', enabled: false };
  if (pending) return { label: 'Restart to Update', enabled: true };
  if (otaDownloading) return { label: 'Downloading Update', enabled: false };
  if (apk.phase === 'paused' || apk.phase === 'interrupted') return { label: 'Resume Download', enabled: true };
  if (apk.phase === 'ready' || apk.phase === 'installer-opened') return { label: 'Install Update', enabled: true };
  if (apk.phase === 'available' || apk.phase === 'permission') return { label: 'Download Update', enabled: true };
  return { label: 'Check for Updates', enabled: true };
}
export async function performUpdateAction(pending: boolean) {
  if (apkStatus.phase === 'downloading') return pauseApkDownload();
  if (installing || checking) return;
  if (pending) return restartPrompt();
  if (currentApk) {
    if (apkStatus.phase === 'ready' || apkStatus.phase === 'installer-opened') return install(currentApk, true);
    if (['available', 'permission', 'paused', 'interrupted'].includes(apkStatus.phase)) return install(currentApk);
  }
  return checkForUpdates(false);
}

type DownloadProgress = { label: string; percent: number | null; detail?: string };

export function updateProgress(
  apk: ApkUpdateStatus,
  ota: { isDownloading: boolean; downloadProgress?: number; isUpdatePending: boolean }
): DownloadProgress | null {
  const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (ota.isUpdatePending && !isApkUpdateBusy(apk)) return { label: 'Restart to update', percent: 100 };
  if (['downloading', 'pausing', 'paused', 'interrupted'].includes(apk.phase)) {
    return {
      label: apk.phase === 'downloading' ? 'Downloading Android update' : apk.phase === 'pausing' ? 'Saving download progress…' : apk.phase === 'paused' ? 'Download paused' : 'Download interrupted · progress saved',
      percent: apk.percent,
      detail: apk.bytesExpected === null ? `${mb(apk.bytesWritten)} downloaded`
        : `${mb(apk.bytesWritten)} of ${mb(apk.bytesExpected)}`,
    };
  }
  if (apk.phase === 'verifying') return { label: 'Verifying Android update', percent: 100, detail: 'Checking integrity and signature on Android…' };
  if (apk.phase === 'preparing') return { label: 'Preparing download…', percent: null };
  if (ota.isDownloading) {
    const fraction = ota.downloadProgress;
    // Expo reports 0–1. Completion is confirmed separately by isUpdatePending.
    const percent = fraction !== undefined && Number.isFinite(fraction) && fraction >= 0
      ? Math.min(100, Math.floor(fraction * 100 + 1e-8)) : null;
    return { label: percent === 100 ? 'Finishing update…' : 'Downloading update', percent };
  }
  if (apk.phase === 'error') return { label: 'Download failed. Tap to retry.', percent: null };
  if (apk.phase === 'permission') return { label: 'Allow installation, then check again', percent: null };
  if (apk.phase === 'ready' || apk.phase === 'installer-opened') return { label: 'Download complete', percent: 100, detail: 'Saved · Android verifies on install' };
  if (apk.phase === 'available') return { label: 'Android update available', percent: null, detail: apk.bytesExpected ? mb(apk.bytesExpected) : undefined };
  if (apk.phase === 'browser') return { label: 'Check your browser downloads', percent: null };
  if (ota.isUpdatePending) return { label: 'Restart to update', percent: 100 };
  return null;
}
