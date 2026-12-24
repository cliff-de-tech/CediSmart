import axios from 'axios';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { create } from 'zustand';
import type { User } from '../stores/authStore';

const receiver = Platform.OS === 'android' ? NativeModules.MomoSyncModule : null;
type WalletStatus = {
  permission: 'unknown' | 'allowed' | 'off';
  connection: 'idle' | 'offline' | 'connecting' | 'ready' | 'error';
  error: string;
  message: string;
  pendingAlerts: { id:string; provider:string; received?:number }[];
};
const initial: WalletStatus = { permission: 'unknown', connection: 'idle', error: '', message: '', pendingAlerts: [] };
export const useWalletStatus = create<WalletStatus>(() => initial);
export function showWalletStatus(message: string) {
  useWalletStatus.setState({ message });
}

// The permission prompt can resume the app while the setup button is still running.
// Share only the token exchange, so a new permission check can still revoke access.
let pending: { userId: string; refresh: string; baseURL: string; result: Promise<string | null> } | undefined;
let generation = 0;
let exchange = 0;
export function clearWalletSync() {
  generation++;
  exchange++;
  pending = undefined;
  receiver?.clearConfig();
  useWalletStatus.setState(initial);
}

const changed = 'Session changed. Try again.';
const signIn = 'Sign in again to set up wallet sync.';
function fail(error: string) {
  useWalletStatus.setState({ connection: 'error', error });
  return error;
}

export async function configureWalletSync(user: User, refresh: string | null, baseURL?: string) {
  if (!receiver) return fail('Install the Android build to use automatic wallet sync.');
  const session = generation;
  let allowed: boolean;
  try {
    allowed = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
  } catch {
    if (session !== generation) return changed;
    useWalletStatus.setState({ permission: 'unknown' });
    return fail('Could not check SMS access. Open app settings to check Permissions.');
  }
  if (session !== generation) return changed;
  if (!allowed) {
    clearWalletSync();
    useWalletStatus.setState({ permission: 'off' });
    return 'Allow incoming SMS in Android settings.';
  }
  useWalletStatus.setState({ permission: 'allowed' });
  if (!refresh || !baseURL?.startsWith('https://')) return fail(signIn);
  if (pending && pending.userId === user.id && pending.refresh === refresh && pending.baseURL === baseURL) {
    return pending.result;
  }
  const attempt = ++exchange;
  useWalletStatus.setState({ connection: 'connecting', error: '' });
  const result = connect(user, refresh, baseURL, attempt).finally(() => {
    if (attempt === exchange) pending = undefined;
  });
  pending = { userId: user.id, refresh, baseURL, result };
  return result;
}

async function connect(user: User, refresh: string, baseURL: string, attempt: number) {
  try {
    // A rejected token exchange must never trigger a refresh loop.
    const { data } = await axios.post(baseURL + '/auth/sms-token', { refresh_token: refresh }, { timeout: 90000 });
    if (attempt !== exchange) return changed;
    if (data.user_id !== user.id || !data.sms_token) return fail(signIn);
    if (receiver.configure) {
      await receiver.configure(data.sms_token, user.id, baseURL);
    } else {
      // The 2.0.0 bridge requires a phone. The API resolves the provider itself.
      receiver.saveConfig(data.sms_token, user.phone, baseURL);
    }
    if (attempt !== exchange) return changed;
    useWalletStatus.setState({ connection: 'ready', error: '' });
    return null;
  } catch (err) {
    if (attempt !== exchange) return changed;
    const error = err as { code?: string; response?: { status: number } };
    if (error?.code === 'SMS_CONFIG') return fail('Android could not save wallet sync securely. Restart your phone and retry.');
    if (error?.response?.status === 401) return fail(signIn);
    if (error?.response?.status === 429) return fail('Too many setup attempts. Wait a minute and retry.');
    return fail('Could not connect to CediSmart. Check your internet connection and retry.');
  }
}
