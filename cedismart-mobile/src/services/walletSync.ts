import axios from 'axios';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { create } from 'zustand';
import type { User } from '../stores/authStore';

const receiver = Platform.OS === 'android' ? NativeModules.MomoSyncModule : null;
export const useWalletStatus = create<{ message: string }>(() => ({ message: '' }));
export function showWalletStatus(message: string) {
  useWalletStatus.setState({ message });
}

// Invalidate outstanding setup requests on logout, account switch or unlink.
let generation = 0;
export function clearWalletSync() {
  generation++;
  receiver?.clearConfig();
  showWalletStatus('');
}

export async function configureWalletSync(user: User, refresh: string | null, baseURL?: string) {
  const attempt = ++generation;
  if (!receiver) return 'Install the Android build to use automatic wallet sync.';
  if (!await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS)) {
    if (attempt === generation) clearWalletSync();
    return 'Allow incoming SMS in Android settings.';
  }
  if (!refresh || !baseURL?.startsWith('https://')) return 'Sign in again to set up wallet sync.';
  try {
    // Use a separate client so a rejected token exchange cannot trigger a refresh loop.
    const { data } = await axios.post(baseURL + '/auth/sms-token', { refresh_token: refresh }, { timeout: 45000 });
    if (attempt !== generation || data.user_id !== user.id || !data.sms_token) return 'Session changed. Try again.';
    if (receiver.configure) {
      await receiver.configure(data.sms_token, user.id, baseURL);
    } else {
      // The 2.0.0 bridge requires a phone. The API resolves the provider itself.
      receiver.saveConfig(data.sms_token, user.phone, baseURL);
    }
    return null;
  } catch {
    return 'Could not connect wallet sync. Check your connection and sign in again.';
  }
}
