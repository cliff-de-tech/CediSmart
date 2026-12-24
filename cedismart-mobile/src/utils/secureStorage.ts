import * as SecureStore from 'expo-secure-store';
// @ts-ignore — legacy decrypt only, to migrate existing offline transactions.
import aesjs from 'aes-js';

const oldKey = 'cedismart_storage_encryption_key';
const newKey = 'cedismart_storage_encryption_key_v2';
const format = 'gcm1:';
const aad = () => new TextEncoder().encode('cedismart-offline-transactions-v2');

// The earlier queue used AES-CTR with a fixed counter. Preserve read access
// for migration, but never create another legacy ciphertext or replace its key.
async function decryptLegacy(hexString: string): Promise<string> {
  const hexKey = await SecureStore.getItemAsync(oldKey);
  if (!hexKey || !/^[a-f0-9]{64}$/i.test(hexKey) || !/^(?:[a-f0-9]{2})+$/i.test(hexString)) {
    throw new Error('Legacy queue is unreadable');
  }
  const key = aesjs.utils.hex.toBytes(hexKey);
  const encrypted = aesjs.utils.hex.toBytes(hexString);
  const aesCtr = new aesjs.ModeOfOperation.ctr(key, new aesjs.Counter(5));
  return aesjs.utils.utf8.fromBytes(aesCtr.decrypt(encrypted));
}

let initialization: Promise<string> | undefined;
async function storageKey(): Promise<string> {
  if (!initialization) {
    const pending = (async () => {
      const existing = await SecureStore.getItemAsync(newKey);
      if (existing) return existing;
      const crypto = await import('expo-crypto');
      const secret = await crypto.AESEncryptionKey.generate();
      const encoded = await secret.encoded('hex');
      await SecureStore.setItemAsync(newKey, encoded);
      return encoded;
    })();
    initialization = pending;
    void pending.finally(() => { if (initialization === pending) initialization = undefined; }).catch(() => {});
  }
  return initialization;
}

/** AES-GCM: native random nonce and authenticated ciphertext, versioned for migration. */
export async function encryptData(text: string): Promise<string> {
  const crypto = await import('expo-crypto');
  const key = await crypto.AESEncryptionKey.import(await storageKey(), 'hex');
  const sealed = await crypto.aesEncryptAsync(new TextEncoder().encode(text), key, { additionalData: aad() });
  return format + await sealed.combined('base64');
}

export async function decryptData(value: string): Promise<string> {
  if (!value.startsWith(format)) return decryptLegacy(value);
  const encoded = await SecureStore.getItemAsync(newKey);
  // A missing key is a storage failure, not an empty queue; never regenerate
  // it while attempting to read existing encrypted financial records.
  if (!encoded) throw new Error('Offline queue key is unavailable');
  const crypto = await import('expo-crypto');
  const key = await crypto.AESEncryptionKey.import(encoded, 'hex');
  const sealed = crypto.AESSealedData.fromCombined(value.slice(format.length));
  return new TextDecoder().decode(await crypto.aesDecryptAsync(sealed, key, { additionalData: aad() }));
}
