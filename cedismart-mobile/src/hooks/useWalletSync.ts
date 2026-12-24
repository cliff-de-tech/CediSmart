import NetInfo from '@react-native-community/netinfo';
import { useEffect } from 'react';
import { AppState, DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient, { getActiveTokens, profileGet } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import { clearWalletSync, configureWalletSync, showWalletStatus, useWalletStatus } from '../services/walletSync';

export function useWalletSync() {
  const user = useAuthStore(state => state.user);
  const client = useQueryClient();
  const eligible = user?.has_premium_access ?? (user?.is_premium || user?.is_trial_active);
  const { data: linked } = useQuery({
    queryKey: ['accounts', user?.id],
    queryFn: async () => (await profileGet(user?.id, '/accounts/')).data as { account_type: string }[],
    select: accounts => accounts.some(a => a.account_type === 'mobile_money'),
    enabled: Platform.OS === 'android' && !!user && !!eligible,
  });

  useEffect(() => {
    const receiver = NativeModules.MomoSyncModule;
    if (Platform.OS !== 'android' || !receiver || !user) return;
    if (!eligible || linked === false) {
      clearWalletSync();
      return;
    }
    let active = true;
    const refreshLedger = () => {
      for (const key of ['accounts', 'transactions', 'budgets', 'reports', 'dashboard']) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    };
    const readPending = async () => {
      const alerts = await receiver.pendingWalletAlerts?.(user.id);
      if (active && Array.isArray(alerts)) useWalletStatus.setState({ pendingAlerts: alerts });
    };
    const check = async () => {
      await readPending();
      const network = await NetInfo.fetch();
      if (!active) return;
      if (network.isConnected === false || network.isInternetReachable === false) {
        const allowed = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
        if (!active) return;
        if (!allowed) clearWalletSync();
        useWalletStatus.setState({ permission: allowed ? 'allowed' : 'off', connection: 'offline', error: '' });
        return;
      }
      if (!linked) return;
      const { refresh } = await getActiveTokens();
      if (!active) return;
      const error = await configureWalletSync(user, refresh, apiClient.defaults.baseURL);
      if (!active || error) return;
      await readPending();
      const status = await receiver.getStatus?.();
      if (active && status) showWalletStatus(status);
    };
    const start = () => {
      void check().catch(() => { if (active) showWalletStatus('Check wallet sync in Accounts.'); });
    };
    start();
    // A worker may have completed while the JS runtime was stopped or suspended.
    if (linked) refreshLedger();
    const events = DeviceEventEmitter.addListener('WalletSyncStatus', message => {
      if (message) {
        showWalletStatus(message);
        void readPending().catch(() => {});
        if (message.includes('synced') || message.includes('recorded')) refreshLedger();
      }
    });
    let disconnected = false;
    const unsubscribe = NetInfo.addEventListener(network => {
      const offline = network.isConnected === false || network.isInternetReachable === false;
      if (disconnected && !offline && network.isConnected) {
        refreshLedger();
        start();
      }
      disconnected = offline;
    });
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshLedger();
        start();
      }
    });
    return () => { active = false; unsubscribe(); events.remove(); resume.remove(); };
  }, [user?.id, eligible, linked, client]);
}
