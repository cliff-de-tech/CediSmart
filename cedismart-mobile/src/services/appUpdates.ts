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

type ApkUpdatePhase = 'idle' | 'preparing' | 'permission' | 'downloading' | 'verifying' | 'installer-opened' | 'browser' | 'error';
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

async function findApk() {
  if (!preview) return;
  // The initial 2.0.0 preview used the default Android versionCode of 1.
  const installed = installer?.versionCode ?? (appVersion === '2.0.0' ? 1 : undefined);
  if (!installed) throw new Error('Unknown installed build');
  const response = await axios.get(`https://api.github.com/repos/${repo}/releases/tags/${release}`, {
    timeout: 12000, validateStatus: status => status === 200 || status === 404,
  });
  if (response.status === 404) return;
  return newerApk(response.data.assets, installed);
}

let installing = false;
let downloadAttempt = 0;
async function install(apk: Apk) {
  if (installing) return;
  installing = true;
  const attempt = ++downloadAttempt;
  try {
    setApkStatus({ phase: 'preparing', build: apk.code, bytesWritten: 0, bytesExpected: apk.size, percent: apk.size === null ? null : 0 });
    if (!installer) {
      // OTA bridge for the original build, which cannot invoke the installer itself.
      await Linking.openURL(apk.url);
      setApkPhase('browser', apk.code);
      return;
    }
    if (!await installer.requestInstallPermission()) {
      setApkPhase('permission', apk.code);
      Alert.alert('Allow installation', 'After allowing CediSmart to install updates, tap Check for Updates again.');
      return;
    }
    if (!FileSystem.cacheDirectory) throw new Error('No app cache');
    setApkPhase('downloading', apk.code);
    const download = FileSystem.createDownloadResumable(apk.url, FileSystem.cacheDirectory + 'cedismart-update.apk', {}, progress => {
      if (attempt === downloadAttempt) reportDownloadProgress(progress);
    });
    const file = await download.downloadAsync();
    if (!file || file.status !== 200) throw new Error('Download failed');
    setApkStatus({ ...apkStatus, phase: 'verifying', percent: 100 });
    await installer.install(apk.code, apk.digest);
    setApkPhase('installer-opened', apk.code);
  } catch {
    setApkPhase('error', apk.code);
    Alert.alert('Update unavailable', 'Could not download, verify or open this build. Keep your current app installed and try again later.');
  } finally {
    installing = false;
  }
}

function offerApk(apk: Apk) {
  Alert.alert('Android update available', installer
    ? 'Download the new CediSmart build? Android will ask before installing it.'
    : 'Download the new APK in your browser, then open the download to update CediSmart. Keep your current app installed.', [
    { text: 'Later', style: 'cancel' },
    { text: 'Download', onPress: () => void install(apk) },
  ]);
}

// Expo downloads compatible updates on launch and applies them on the next
// launch. Never interrupt an active transaction with an automatic reload.
let checking: Promise<Apk | undefined> | undefined;
function checkNative() {
  return checking ??= findApk().finally(() => { checking = undefined; });
}

let lastCheck = 0;
export async function automaticUpdateCheck() {
  if (__DEV__ || !preview || installing || Date.now() - lastCheck < 12 * 3600000) return;
  lastCheck = Date.now();
  try {
    const apk = await checkNative();
    if (apk && await AsyncStorage.getItem('apk_prompt') !== String(apk.code)) {
      offerApk(apk);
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
  let nativeFailed = false;
  const apk = await checkNative().catch(() => { nativeFailed = true; return undefined; });
  if (apk) return offerApk(apk);
  if (pending) return restartPrompt();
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
  if (apk.phase === 'verifying') return { label: 'Verifying Android update', percent: 100 };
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
  if (apk.phase === 'installer-opened') return { label: 'Confirm in the Android installer', percent: 100 };
  if (apk.phase === 'browser') return { label: 'Check your browser downloads', percent: null };
  if (ota.isUpdatePending) return { label: 'Restart to update', percent: 100 };
  return null;
}
