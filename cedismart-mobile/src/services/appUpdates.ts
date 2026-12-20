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

type Apk = { code: number; url: string; digest: string };
type Asset = { name: string; digest?: string; state: string };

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
async function install(apk: Apk) {
  if (installing) return;
  installing = true;
  try {
    if (!installer) {
      // OTA bridge for the original build, which cannot invoke the installer itself.
      await Linking.openURL(apk.url);
      return;
    }
    if (!await installer.requestInstallPermission()) {
      Alert.alert('Allow installation', 'After allowing CediSmart to install updates, tap Check for Updates again.');
      return;
    }
    if (!FileSystem.cacheDirectory) throw new Error('No app cache');
    Alert.alert('Downloading update', 'Keep CediSmart open. Android will ask you to confirm after verification.');
    const file = await FileSystem.downloadAsync(apk.url, FileSystem.cacheDirectory + 'cedismart-update.apk');
    if (file.status !== 200) throw new Error('Download failed');
    await installer.install(apk.code, apk.digest);
  } catch {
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
  if (__DEV__ || !preview || Date.now() - lastCheck < 12 * 3600000) return;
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
