import { useEffect, useCallback } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { OfflineTransaction, queueFor, useOfflineStore } from '../stores/offlineStore';
import { currentSessionRevision, profileGet, profilePost, sessionChanged } from '../api/client';
import { QueryClient, useQueryClient } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuthStore } from '../stores/authStore';
import { triggerLocalNotification } from '../utils/notifications';

export function activeOwner(ownerId: string, revision: number) {
  return useAuthStore.getState().user?.id === ownerId && !sessionChanged(revision);
}

export function transactionPayload(item: OfflineTransaction) {
  return {
    amount: item.amount, transaction_type: item.transaction_type,
    account_id: item.account_id, category_id: item.category_id,
    description: item.description, transaction_date: item.transaction_date,
    notes: item.notes, client_id: item.client_id,
  };
}

export function bulkOutcome(batch: OfflineTransaction[], result: any) {
  const ids = new Set(batch.map(t => t.client_id));
  if (!Array.isArray(result?.errors) || !Number.isInteger(result.created) || result.created < 0 ||
      !Number.isInteger(result.skipped) || result.skipped < 0 ||
      result.created + result.skipped + result.errors.length !== batch.length ||
      result.errors.some((e: any) => !ids.has(e.client_id)) ||
      new Set(result.errors.map((e: any) => e.client_id)).size !== result.errors.length) {
    throw Error('Server did not confirm which entries synced.');
  }
  const failed: Record<string, string> = {};
  for (const error of result.errors) {
    failed[error.client_id] = error.reason === 'Account not found' ? 'Account no longer available. Review your tracked accounts.' :
      error.reason === 'Category not found' ? 'Category no longer available. Please review.' :
      'Server could not save this entry. Retry or review its details.';
  }
  return { successful: batch.filter(t => !failed[t.client_id]).map(t => t.client_id), failed };
}

const pending = new Map<string, Promise<void>>();

export async function syncOwnerQueue(ownerId: string, client: QueryClient, requestedClientId?: string): Promise<void> {
  const revision = currentSessionRevision();
  if (!activeOwner(ownerId, revision)) return;
  await useOfflineStore.getState().load();
  if (!activeOwner(ownerId, revision)) return;
  const existing = pending.get(ownerId);
  if (existing) {
    await existing;
    // A manual save may have arrived while a previous batch was in flight.
    // Retry exactly once only when its ID wasn't included in that batch.
    if (requestedClientId && activeOwner(ownerId, revision) &&
        queueFor(useOfflineStore.getState(), ownerId).some(t => t.client_id === requestedClientId && !t.syncError)) {
      await syncOwnerQueue(ownerId, client);
    }
    return;
  }
  const work = (async () => {
    const snapshot = [...queueFor(useOfflineStore.getState(), ownerId)];
    const synced: OfflineTransaction[] = [];
    for (let start = 0; start < snapshot.length && activeOwner(ownerId, revision); start += 100) {
      const batch = snapshot.slice(start, start + 100);
      try {
        const response = await profilePost(ownerId, '/transactions/bulk', { transactions: batch.map(transactionPayload) });
        if (!activeOwner(ownerId, revision)) return;
        const outcome = bulkOutcome(batch, response.data);
        // A local write failure leaves entries on disk with their same IDs.
        // The server safely skips them when we next retry.
        await useOfflineStore.getState().reconcile(ownerId, outcome.successful, outcome.failed);
        if (!activeOwner(ownerId, revision)) return;
        synced.push(...batch.filter(t => outcome.successful.includes(t.client_id)));
      } catch (error: any) {
        if (!activeOwner(ownerId, revision)) return;
        const message = error?.response?.status === 422 ? 'Server rejected these details. Please review or retry.' :
          'Sync not confirmed. Retry safely when connected.';
        await useOfflineStore.getState().reconcile(ownerId, [], Object.fromEntries(batch.map(t => [t.client_id, message])));
        break;
      }
    }
    if (!synced.length || !activeOwner(ownerId, revision)) return;
    for (const prefix of ['transactions', 'budgets', 'accounts', 'reports']) {
      void client.invalidateQueries({ predicate: query => query.queryKey[0] === prefix && query.queryKey.includes(ownerId) });
    }
    try {
      const enabled = await AsyncStorage.getItem(`budget_alerts_enabled_${ownerId}`);
      if (enabled !== 'true' || !activeOwner(ownerId, revision)) return;
      const thresholdStr = await AsyncStorage.getItem(`budget_alert_threshold_${ownerId}`);
      if (!activeOwner(ownerId, revision)) return;
      const { data: budgets } = await profileGet(ownerId, '/budgets/');
      if (!activeOwner(ownerId, revision)) return;
      const checked = new Set<string>();
      for (const tx of synced) {
        if (!activeOwner(ownerId, revision)) return;
        if (checked.has(tx.category_id) || tx.transaction_type !== 'expense') continue;
        checked.add(tx.category_id);
        const budget = budgets.find((b: any) => b.category?.id === tx.category_id);
        if (!budget) continue;
        const limit = Number(budget.budgeted_amount);
        if (!(limit > 0)) continue;
        const ratio = Number(budget.spent_amount) / limit;
        const threshold = budget.alert_at_percent ? budget.alert_at_percent / 100 : Number(thresholdStr || '0.8');
        if (ratio >= threshold) {
          await triggerLocalNotification(ratio >= 1 ? 'Budget Limit Exceeded! ⚠️' : 'Budget Limit Warning! 🔔',
            'Open CediSmart to review your spending.');
        }
      }
    } catch { /* A notification must not affect durable saving. */ }
  })();
  pending.set(ownerId, work);
  try { await work; }
  finally { if (pending.get(ownerId) === work) pending.delete(ownerId); }
}

export async function recoverOwnerLegacyQueue(ownerId: string): Promise<number> {
  const revision = currentSessionRevision();
  if (!activeOwner(ownerId, revision)) throw Error('Profile changed.');
  // Obtain fresh authenticated account IDs, never use unscoped local cache.
  const { data } = await profileGet<{ id: string }[]>(ownerId, '/accounts/');
  if (!Array.isArray(data) || !activeOwner(ownerId, revision)) throw Error('Could not verify account ownership.');
  const ids = data.flatMap(a => typeof a.id === 'string' ? [a.id] : []);
  return useOfflineStore.getState().recoverLegacy(ownerId, ids, () => activeOwner(ownerId, revision));
}

export const useOfflineSync = () => {
  const ownerId = useAuthStore(state => state.user?.id);
  const queue = useOfflineStore(state => queueFor(state, ownerId));
  const client = useQueryClient();
  const syncTransactions = useCallback(async () => {
    if (!ownerId) return;
    await syncOwnerQueue(ownerId, client);
  }, [ownerId, client]);
  useEffect(() => {
    if (!ownerId) return;
    void useOfflineStore.getState().load().catch(() => {});
    let active = true;
    const attempt = (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => {
      if (active && state.isConnected && state.isInternetReachable !== false && queue.length) {
        void syncTransactions().catch(() => {});
      }
    };
    const unsubscribe = NetInfo.addEventListener(attempt);
    void NetInfo.fetch().then(attempt).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [ownerId, queue.length, syncTransactions]);
  return { syncTransactions, pendingCount: queue.length };
};
