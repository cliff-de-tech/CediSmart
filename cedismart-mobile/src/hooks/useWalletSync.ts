import { useEffect } from 'react';
import { AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient, { getActiveTokens } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import { clearWalletSync, configureWalletSync, showWalletStatus } from '../services/walletSync';

export function useWalletSync() {
  const user = useAuthStore(state => state.user);
  const client = useQueryClient();
  const eligible = user?.has_premium_access ?? (user?.is_premium || user?.is_trial_active);
  const { data: linked } = useQuery({
    queryKey: ['accounts', user?.id],
    queryFn: async () => (await apiClient.get('/accounts/')).data as { account_type: string }[],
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
    if (!linked) return;
    let active = true;
    const refreshLedger = () => {
      for (const key of ['accounts', 'transactions', 'budgets', 'reports', 'dashboard']) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    };
    const check = async () => {
      const { refresh } = await getActiveTokens();
      if (!active) return;
      const error = await configureWalletSync(user, refresh, apiClient.defaults.baseURL);
      if (!active) return;
      const status = error || await receiver.getStatus?.();
      if (active && status) showWalletStatus(status);
    };
    const start = () => {
      void check().catch(() => { if (active) showWalletStatus('Check wallet sync in Accounts.'); });
    };
    start();
    // A worker may have completed while the JS runtime was stopped or suspended.
    refreshLedger();
    const events = DeviceEventEmitter.addListener('WalletSyncStatus', message => {
      if (message) {
        showWalletStatus(message);
        refreshLedger();
      }
    });
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshLedger();
        start();
      }
    });
    return () => { active = false; events.remove(); resume.remove(); };
  }, [user?.id, eligible, linked, client]);
}
