import { useEffect } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import apiClient from '../api/client';
import type { CloudChat, CloudLine } from './conversations';

type Edit = { messages?: CloudLine[]; pinned?: boolean; deleted?: boolean };
type Changes = { owner: string; cursor: string; ledger: string; chats: string };
const key = (owner: string) => 'chat_pending_v1_' + owner;
const current = (owner: string) => useAuthStore.getState().user?.id === owner;
let queue = Promise.resolve();

// Keep only the newest snapshot per chat. Serialise writes and remember a deletion
// until the account's server acknowledges it, including after an offline restart.
export function syncChats(owner: string, id?: string, edit?: Edit) {
  const next = queue.then(async () => {
    const pending: Record<string,Edit> = JSON.parse(await AsyncStorage.getItem(key(owner)) || '{}');
    if (id && edit) {
      pending[id] = edit.deleted ? { deleted: true } : { ...pending[id], ...edit };
      await AsyncStorage.setItem(key(owner), JSON.stringify(pending));
    }
    let rejected: unknown;
    for (const [thread, body] of Object.entries(pending)) {
      if (!current(owner)) return;
      try {
        await apiClient.put('/sync/chats/' + encodeURIComponent(thread), { ...body, owner }, { timeout: 12000 });
      } catch (error) {
        const status = (error as {response?: {status:number}}).response?.status;
        if (status !== 413 && status !== 422) throw error;
        // A malformed or oversized thread must not hold deletes or other edits hostage.
        rejected = error;
      }
      delete pending[thread];
      await AsyncStorage.setItem(key(owner), JSON.stringify(pending));
    }
    if (rejected) throw rejected;
  });
  queue = next.catch(() => {});
  return next;
}

export async function getChats(owner: string, signal: AbortSignal) {
  await syncChats(owner);
  if (!current(owner) || signal.aborted) throw new Error('Account changed');
  const { data } = await apiClient.get<{ owner:string; threads:CloudChat[] }>('/sync/chats', { signal });
  if (!current(owner) || data.owner !== owner) throw new Error('Account changed');
  return data.threads;
}

export function useAccountSync() {
  const owner = useAuthStore(s => s.isAuthenticated ? s.user?.id : undefined);
  const client = useQueryClient();
  useEffect(() => {
    if (!owner) return;
    let controller: AbortController | undefined;
    let previous: Changes | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => {
      clearTimeout(timer);
      controller?.abort();
    };
    const listen = async () => {
      const session = new AbortController();
      controller = session;
      let wait = 200;
      try {
        const { data } = await apiClient.get<Changes>('/sync/changes', {
          params: { since: previous?.cursor || '' }, signal: session.signal, timeout: 25000,
        });
        if (session.signal.aborted || !current(owner)) return;
        if (data.owner !== owner || !data.cursor) throw new Error('Invalid session');
        if (previous && previous.ledger !== data.ledger) {
          for (const name of ['accounts','transactions','categories','budgets','reports','dashboard','support-insights']) {
            void client.invalidateQueries({ queryKey: [name] });
          }
        }
        if (previous?.chats !== data.chats) {
          void client.invalidateQueries({ queryKey: ['cloud-chats', owner] });
        }
        previous = data;
        void syncChats(owner).catch(() => {});
      } catch { wait = 8000; }
      if (!session.signal.aborted && current(owner)) timer = setTimeout(listen, wait);
    };
    const resume = () => {
      stop();
      if (AppState.currentState === 'active') {
        if (previous) previous = { ...previous, cursor: '' };
        void listen();
      }
    };
    resume();
    const listener = AppState.addEventListener('change', resume);
    return () => { stop(); listener.remove(); };
  }, [owner, client]);
}
