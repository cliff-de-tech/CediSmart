import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/client';
import { useAuthStore, type User } from '../stores/authStore';

export const MAX_PHOTO_LENGTH = 8_000_000;
const image = /^data:image\/(?:jpeg|jpg|png|webp);base64,/i;
const active = (id: string) => useAuthStore.getState().user?.id === id;
const key = (id: string) => 'user_avatar_' + id;
let revision = 0;
let saving: string | undefined;

async function apply(profile: User, version: number) {
  if (revision !== version || !active(profile.id)) return;
  const uri = profile.avatar_url || null;
  useAuthStore.getState().updateUser({ ...profile, avatar_url: uri });
  // Offline thumbnails for the account switcher. Server state always wins.
  if (uri) await AsyncStorage.setItem(key(profile.id), uri).catch(() => {});
  else if (profile.avatar_initialized) await AsyncStorage.removeItem(key(profile.id)).catch(() => {});
}

async function upload(id: string, uri: string, recover = false) {
  const { data } = await apiClient.patch<User>('/users/me', {
    avatar_url: uri, avatar_owner_id: id, avatar_if_missing: recover,
  });
  if (data.id !== id || !data.avatar_initialized || (!recover && Boolean(uri) !== Boolean(data.avatar_url))) {
    throw new Error('Photo save was not confirmed');
  }
  return data;
}

export async function saveProfilePhoto(id: string, uri: string) {
  if (!active(id) || saving === id) return;
  const version = ++revision;
  saving = id;
  try {
    const profile = await upload(id, uri);
    await apply(profile, version);
    return active(id) && version === revision;
  } finally {
    if (saving === id) saving = undefined;
  }
}

export async function refreshProfile(id: string) {
  if (!active(id) || saving === id) return;
  const version = ++revision;
  const current = () => version === revision && active(id);
  const cached = await AsyncStorage.getItem(key(id)).catch(() => null);
  if (!current()) return;
  const store = useAuthStore.getState();
  if (cached && !store.user?.avatar_initialized && !store.user?.avatar_url) {
    store.updateUser({ avatar_url: cached });
  }
  const { data } = await apiClient.get<User>('/users/me');
  if (!current() || data.id !== id) return;
  // Only recover this account's old picker output. Never send a device file path.
  if (data.avatar_initialized === false && cached && image.test(cached) && cached.length <= MAX_PHOTO_LENGTH) {
    const restored = await upload(id, cached, true);
    await apply(restored, version);
  } else {
    await apply(data, version);
  }
}
