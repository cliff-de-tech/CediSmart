import { useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { useAuthStore } from './authStore';
import { formatGHS } from '../utils/currency';

const usePrivacyStore = create<{ hidden: Record<string, boolean> }>(() => ({ hidden: {} }));
const mask = () => '₵ ••••';
const pending = new Set<string>();

// Mask before hydration so switching accounts never flashes a balance.
export function usePrivacy() {
  const id = useAuthStore(s => s.user?.id);
  const stored = usePrivacyStore(s => id ? s.hidden[id] : false);
  useEffect(() => {
    if (!id || stored !== undefined || pending.has(id)) return;
    pending.add(id);
    AsyncStorage.getItem(`hide_balances_${id}`).then(value => {
      usePrivacyStore.setState(s => ({ hidden: { [id]: value === 'true', ...s.hidden } }));
    }).catch(() => {}).finally(() => pending.delete(id));
  }, [id, stored]);
  const hidden = stored ?? true;
  const toggle = () => {
    if (!id) return;
    usePrivacyStore.setState(s => ({ hidden: { ...s.hidden, [id]: !hidden } }));
    void AsyncStorage.setItem(`hide_balances_${id}`, String(!hidden)).catch(() => {});
  };
  return { hidden, toggle, formatGHS: hidden ? mask : formatGHS };
}
