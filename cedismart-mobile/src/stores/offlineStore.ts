import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { encryptData, decryptData } from '../utils/secureStorage';

export interface OfflineTransaction {
  client_id: string;
  account_id: string;
  account_name?: string;
  category_id: string;
  category_name?: string;
  amount: number;
  transaction_type: 'income' | 'expense';
  description?: string;
  transaction_date: string;
  notes?: string;
  queued_at: string;
  syncError?: string;
}

type QueueData = {
  byProfile: Record<string, OfflineTransaction[]>;
  // An older version did not persist the owner's ID. Never display or submit
  // these records before verifying ownership of their account ID with the API.
  legacy: OfflineTransaction[];
};
interface OfflineStoreState extends QueueData {
  ready: boolean;
  storageError: boolean;
  load: () => Promise<void>;
  addTransaction: (ownerId: string, tx: OfflineTransaction) => Promise<void>;
  removeTransactions: (ownerId: string, clientIds: string[]) => Promise<void>;
  clearQueue: (ownerId?: string) => Promise<void>;
  reconcile: (ownerId: string, successfulIds: string[], failed: Record<string, string>) => Promise<void>;
  recoverLegacy: (ownerId: string, verifiedAccountIds: string[], stillOwner: () => boolean) => Promise<number>;
}

const legacyKey = 'offline-transactions-storage';
const key = 'offline-transactions-storage-v2';
const emptyQueue: OfflineTransaction[] = [];
export const queueFor = (state: Pick<QueueData, 'byProfile'>, ownerId?: string) =>
  ownerId ? state.byProfile[ownerId] ?? emptyQueue : emptyQueue;

let writeTail: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = writeTail.then(work);
  writeTail = next.catch(() => {});
  return next;
}
function requireOwner(ownerId: string) {
  if (!ownerId) throw Error('Sign in before saving a transaction.');
}

export const useOfflineStore = create<OfflineStoreState>((set, get) => {
  const loadUnsafe = async () => {
    if (get().ready && !get().storageError) return;
    try {
      const current = await AsyncStorage.getItem(key);
      const stored = current ?? await AsyncStorage.getItem(legacyKey);
      let data: QueueData = { byProfile: {}, legacy: [] };
      if (stored) {
        const parsed = JSON.parse(await decryptData(stored));
        if (parsed.version === 2 && parsed.data && typeof parsed.data.byProfile === 'object' &&
            parsed.data.byProfile !== null && Object.values(parsed.data.byProfile).every(Array.isArray) &&
            Array.isArray(parsed.data.legacy)) {
          data = parsed.data;
        } else if (Array.isArray(parsed.state?.queue)) {
          // Preserve all older data, including records matching a currently
          // signed-in account, until an online proof of ownership is available.
          data.legacy = parsed.state.queue;
        } else {
          throw Error('Unrecognized offline storage format');
        }
      }
      set({ ...data, ready: true, storageError: false });
    } catch (error) {
      // Do not overwrite unreadable ciphertext or pretend it was empty.
      set({ storageError: true });
      throw error;
    }
  };
  async function commit(data: QueueData) {
    try {
      await AsyncStorage.setItem(key, await encryptData(JSON.stringify({ version: 2, data })));
      // A successful v2 write now contains both owned and unassigned records.
      // Retaining a stale legacy copy risks a previous APK submitting it again.
      await AsyncStorage.removeItem(legacyKey).catch(() => {});
      // UI state only changes after durable write succeeds.
      set({ ...data, storageError: false });
    } catch (error) {
      set({ storageError: true });
      throw error;
    }
  }
  function modify(ownerId: string, transform: (queue: OfflineTransaction[]) => OfflineTransaction[]) {
    return serial(async () => {
      requireOwner(ownerId);
      await loadUnsafe();
      const { byProfile, legacy } = get();
      await commit({ byProfile: { ...byProfile, [ownerId]: transform(queueFor(get(), ownerId)) }, legacy });
    });
  }
  return {
    byProfile: {}, legacy: [], ready: false, storageError: false,
    load: () => serial(loadUnsafe),
    addTransaction: (ownerId, tx) => modify(ownerId, queue => {
      // Never replace an uncertain submission with a mutated payload.
      if (queue.some(item => item.client_id === tx.client_id)) return queue;
      return [...queue, tx];
    }),
    removeTransactions: (ownerId, clientIds) => modify(ownerId, queue => queue.filter(tx => !clientIds.includes(tx.client_id))),
    clearQueue: ownerId => modify(ownerId || '', () => []),
    reconcile: (ownerId, successfulIds, failed) => modify(ownerId, queue =>
      queue.filter(tx => !successfulIds.includes(tx.client_id)).map(tx => {
        const reason = failed[tx.client_id];
        return reason ? { ...tx, syncError: reason } : tx;
      })),
    recoverLegacy: (ownerId, verifiedAccountIds, stillOwner) => serial(async () => {
      requireOwner(ownerId);
      if (!stillOwner()) throw Error('Profile changed.');
      await loadUnsafe();
      if (!stillOwner()) throw Error('Profile changed.');
      const { legacy, byProfile } = get();
      const matching = legacy.filter(tx => verifiedAccountIds.includes(tx.account_id));
      if (!matching.length) return 0;
      const existingIds = new Set(queueFor(get(), ownerId).map(tx => tx.client_id));
      const newQueue = [...queueFor(get(), ownerId)];
      // Do not discard old duplicate IDs that have different payloads.
      const restored = matching.filter(tx => {
        if (existingIds.has(tx.client_id)) return false;
        existingIds.add(tx.client_id);
        return true;
      });
      newQueue.push(...restored);
      const moved = new Set(restored);
      if (!moved.size) return 0;
      await commit({ byProfile: { ...byProfile, [ownerId]: newQueue }, legacy: legacy.filter(tx => !moved.has(tx)) });
      return restored.length;
    }),
  };
});
