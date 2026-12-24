import { Alert, Linking, NativeModules, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import * as FileSystem from 'expo-file-system/legacy';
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

type ApkUpdatePhase = 'idle' | 'preparing' | 'permission' | 'downloading' | 'verifying' | 'ready' | 'installer-opened' | 'browser' | 'error';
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
  return status.phase === 'preparing' || status.phase === 'downloading' || status.phase === 'verifying';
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
  const bytesWritten = Number.isFinite(totalBytesWritten) ? Math.max(0, totalBytesWritten) : 0;
  const bytesExpected = Number.isFinite(totalBytesExpectedToWrite) && totalBytesExpectedToWrite > 0
    ? totalBytesExpectedToWrite : apkStatus.bytesExpected;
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

let installing = false;
let downloadAttempt = 0;
function markReady(apk: Apk, phase: 'ready' | 'installer-opened' = 'ready') {
  setApkStatus({ phase, build: apk.code, bytesWritten: apk.size ?? 0, bytesExpected: apk.size, percent: 100 });
}

async function install(apk: Apk, reuse = false) {
  if (installing) return;
  installing = true;
  const attempt = ++downloadAttempt;
  let retained: Apk | undefined;
  try {
    setApkStatus({ phase: 'preparing', build: apk.code, bytesWritten: 0, bytesExpected: apk.size, percent: apk.size === null ? null : 0 });
    if (!installer) {
      // OTA bridge for the original build.
      await Linking.openURL(apk.url);
      setApkPhase('browser', apk.code);
      return;
    }
    const saved = savedUri();
    const cache = cacheUri();
    if (!saved || !cache) throw new Error('No app storage');
    if (reuse) {
      retained = await readSaved();
      if (!sameApk(retained, apk)) {
        retained = undefined;
        throw new Error('Saved APK is missing');
      }
    }
    if (!await installer.requestInstallPermission()) {
      if (retained) markReady(retained);
      else setApkPhase('permission', apk.code);
      Alert.alert('Allow installation', 'After allowing CediSmart to install updates, return and try again.');
      return;
    }
    if (!retained) {
      await discardSaved();
      setApkPhase('downloading', apk.code);
      const download = FileSystem.createDownloadResumable(apk.url, saved, {}, progress => {
        if (attempt === downloadAttempt) reportDownloadProgress(progress);
      });
      const file = await download.downloadAsync();
      if (!file || file.status !== 200) throw new Error('Download failed');
    }
    // Record the candidate before the slow/interruptible installer step.
    // It remains recoverable even if the app closes before verification.
    retained = await rememberCandidate(saved, apk);
    setApkStatus({ phase: 'verifying', build: apk.code, percent: 100,
      bytesWritten: retained.size!, bytesExpected: retained.size });
    await FileSystem.deleteAsync(cache, { idempotent: true });
    await FileSystem.copyAsync({ from: saved, to: cache });
    // Native verifies the SHA-256 digest, package ID, newer build number and
    // installed-app signing certificate BEFORE opening Android's installer.
    // NEVER substitute an Intent or a browser handoff for this native path.
    await installer.install(apk.code, apk.digest);
    markReady(retained, 'installer-opened');
  } catch {
    if (retained) {
      markReady(retained);
      Alert.alert('Installation not opened', 'The download is saved. Android could not verify it or open the installer. Try Install Update again; if verification keeps failing, choose Redownload. Android must still approve installation.');
    } else {
      if (installer) await discardSaved().catch(() => {});
      setApkPhase('error', apk.code);
      Alert.alert('Update unavailable', 'Could not download or verify this build. Keep your current app installed and check for updates again.');
    }
  } finally {
    installing = false;
  }
}

function offerApk(apk: Apk, saved = false) {
  if (saved) markReady(apk);
  Alert.alert(saved ? 'Android update downloaded' : 'Android update available', saved
    ? 'The APK is already saved. Android will verify it before asking to install.'
    : installer ? 'Download the new CediSmart build? Android will ask before installing it.'
      : 'Download the new APK in your browser, then open the download to update CediSmart. Keep your current app installed.', [
    { text: 'Later', style: 'cancel' },
    { text: saved ? 'Install Update' : 'Download', onPress: () => void install(apk, saved) },
    ...(saved ? [{ text: 'Redownload', onPress: () => void install(apk, false) }] : []),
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

type NativeCheck = { apk?: Apk; saved: boolean; failed: boolean };
let checking: Promise<NativeCheck> | undefined;
async function resolveNative(): Promise<NativeCheck> {
  const local = await readSaved();
  let latest: Apk | undefined;
  try { latest = await findApk(); }
  catch { return { apk: local, saved: !!local, failed: true }; }
  if (latest && sameApk(local, latest)) return { apk: local, saved: true, failed: false };
  if (local) await discardSaved(); // superseded, withdrawn, or changed checksum
  else if (latest) {
    const recovered = await recoverPreviousDownload(latest);
    if (recovered) return { apk: recovered, saved: true, failed: false };
  }
  if (apkStatus.phase === 'ready' || apkStatus.phase === 'installer-opened') {
    setApkStatus({ phase: 'idle', build: null, bytesWritten: 0, bytesExpected: null, percent: null });
  }
  return { apk: latest, saved: false, failed: false };
}
function checkNative() {
  return checking ??= resolveNative().finally(() => { checking = undefined; });
}

let lastCheck = 0;
export async function automaticUpdateCheck() {
  if (__DEV__ || !preview || installing || Date.now() - lastCheck < 12 * 3600000) return;
  lastCheck = Date.now();
  try {
    const { apk, saved } = await checkNative();
    if (apk && saved) markReady(apk);
    if (apk && await AsyncStorage.getItem('apk_prompt') !== String(apk.code)) {
      offerApk(apk, saved);
      await AsyncStorage.setItem('apk_prompt', String(apk.code));
    }
  } catch {
    // An offline launch must not interrupt sign-in. Manual checks report failures.
  }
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
  const { apk, saved, failed: nativeFailed } = await checkNative().catch((): NativeCheck => ({ saved: false, failed: true }));
  if (apk) return offerApk(apk, saved);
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

type DownloadProgress = { label: string; percent: number | null; detail?: string };

export function updateProgress(
  apk: ApkUpdateStatus,
  ota: { isDownloading: boolean; downloadProgress?: number; isUpdatePending: boolean }
): DownloadProgress | null {
  const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (apk.phase === 'downloading') {
    return {
      label: 'Downloading Android update',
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
  if (apk.phase === 'ready' || apk.phase === 'installer-opened') return { label: 'Install Update', percent: 100, detail: 'Download saved · Android verifies on install' };
  if (apk.phase === 'browser') return { label: 'Check your browser downloads', percent: null };
  if (ota.isUpdatePending) return { label: 'Restart to update', percent: 100 };
  return null;
}
