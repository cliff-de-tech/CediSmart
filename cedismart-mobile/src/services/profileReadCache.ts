import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

export type CachedQuery = { queryKey: unknown[]; data: unknown };
const oldKey = 'cedismart_query_cache_v1';
const prefix = 'cedismart_read_cache_v2_';
const keyPrefix = 'cedismart_read_cache_key_v2_';

export function isFinancialQuery(key: readonly unknown[]) {
  return typeof key[0] === 'string' && ['accounts', 'transactions', 'budgets', 'categories', 'reports', 'goals'].includes(key[0]);
}

export function queryOwner(key: readonly unknown[]): string | undefined {
  if (!isFinancialQuery(key)) return;
  const owner = key[0] === 'transactions' ? key[2]
    : key[0] === 'categories' && key.length === 3 ? key[2] : key[1];
  return typeof owner === 'string' && owner.length > 0 ? owner : undefined;
}

export function isPersistableForProfile(key: readonly unknown[], owner: string) {
  if (queryOwner(key) !== owner) return false;
  // Persist summaries and a small recent list, not arbitrary history searches.
  if (key[0] === 'transactions' && key[1] !== 'summary' && key[1] !== 'recent') return false;
  return true;
}

const safe = (owner: string) => {
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner)) throw new Error('Invalid cache owner');
  return owner;
};
const aad = (owner: string) => new TextEncoder().encode(prefix + safe(owner));
const purged = new Set<string>();
let writes = Promise.resolve();

// The legacy cache contains unscoped plaintext, not authoritative records.
// Drop it on upgrade. Pending offline transactions use separate storage.
export async function discardLegacyReadCache() {
  await AsyncStorage.removeItem(oldKey);
}

export async function loadProfileReadCache(owner: string): Promise<CachedQuery[]> {
  try {
    if (purged.has(owner)) return [];
    const id = safe(owner);
    const [raw, key] = await Promise.all([
      AsyncStorage.getItem(prefix + id),
      SecureStore.getItemAsync(keyPrefix + id),
    ]);
    if (!raw || !key) return [];
    // Fail closed on a client without the bundled native crypto implementation.
    const crypto = await import('expo-crypto');
    const encrypted = crypto.AESSealedData.fromCombined(raw);
    const secret = await crypto.AESEncryptionKey.import(key, 'hex');
    const decoded = await crypto.aesDecryptAsync(encrypted, secret, { additionalData: aad(owner) });
    const entries: unknown = JSON.parse(new TextDecoder().decode(decoded));
    if (!Array.isArray(entries) || purged.has(owner)) return [];
    return entries.filter(e => e && Array.isArray(e.queryKey) && e.data !== undefined &&
      isPersistableForProfile(e.queryKey, owner));
  } catch {
    // Cache loss does not remove or alter financial records.
    return [];
  }
}

export function saveProfileReadCache(owner: string, entries: CachedQuery[]): Promise<void> {
  const task = writes.then(async () => {
    if (purged.has(owner)) return;
    const id = safe(owner);
    const snapshot = entries.filter(e => isPersistableForProfile(e.queryKey, owner)).slice(0, 30);
    const json = JSON.stringify(snapshot);
    // Bound storage and serialization costs; don't truncate individual records.
    if (json.length > 350_000) return;
    const crypto = await import('expo-crypto');
    let key = await SecureStore.getItemAsync(keyPrefix + id);
    if (!key) {
      const generated = await crypto.AESEncryptionKey.generate();
      key = await generated.encoded('hex');
      await SecureStore.setItemAsync(keyPrefix + id, key);
    }
    const secret = await crypto.AESEncryptionKey.import(key, 'hex');
    const encrypted = await crypto.aesEncryptAsync(new TextEncoder().encode(json), secret, { additionalData: aad(owner) });
    if (!purged.has(owner)) await AsyncStorage.setItem(prefix + id, await encrypted.combined('base64'));
  });
  writes = task.catch(() => {});
  return writes;
}

// Invoke only after the server confirms deletion of this exact profile.
export function purgeProfileReadCache(owner: string): Promise<void> {
  const id = safe(owner);
  purged.add(owner);
  const task = writes.then(async () => {
    await AsyncStorage.removeItem(prefix + id);
    await SecureStore.deleteItemAsync(keyPrefix + id);
  });
  writes = task.catch(() => {});
  return task;
}
