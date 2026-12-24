import { clearWalletSync } from '../services/walletSync';
import { useAuthStore } from '../stores/authStore';
import axios, { AxiosInstance, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import { toByteArray } from 'base64-js';
import * as SecureStore from 'expo-secure-store';

/**
 * Production-grade Axios client for CediSmart.
 * 
 * Features:
 * - Bearer token injection from SecureStore.
 * - Auto-refresh token on 401 response (mutex-protected).
 * - Request ID tracing.
 * - Base URL from environment variables.
 */

const BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'http://192.168.1.199:8000/api/v1';

const apiClient: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 45000, // 45 seconds to accommodate Neon serverless scale-to-zero and Render cold starts
  headers: {
    'Content-Type': 'application/json',
  },
});

// Every authenticated request is fenced to the session in which it began.
// Financial profile queries additionally pin the token's subject to their cache key.
type ScopedConfig = InternalAxiosRequestConfig & {
  _sessionRevision?: number;
  _profileId?: string;
  _retry?: boolean;
};
let sessionRevision = 0;
let changingSession = false;
let writeTail: Promise<unknown> = Promise.resolve();
function serializeWrite<T>(operation: () => Promise<T>): Promise<T> {
  const work = writeTail.then(operation);
  writeTail = work.catch(() => {});
  return work;
}
export function sessionChanged(revision: number): boolean {
  return changingSession || revision !== sessionRevision;
}
export function currentSessionRevision(): number { return sessionRevision; }
function assertSession(revision: number) {
  if (sessionChanged(revision)) throw new Error('Profile session changed; please try again.');
}
export function tokenOwner(token: string | null): string | null {
  if (!token) return null;
  try {
    const payloadPart = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = payloadPart.padEnd(Math.ceil(payloadPart.length / 4) * 4, '=');
    const payload = JSON.parse(new TextDecoder().decode(toByteArray(padded)));
    return typeof payload?.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}
function assertProfile(ownerId: string | undefined, token: string | null) {
  if (ownerId !== undefined && (tokenOwner(token) !== ownerId || useAuthStore.getState().user?.id !== ownerId)) throw new Error('Profile session changed; please try again.');
}
function profileConfig(ownerId: string | undefined, config?: AxiosRequestConfig): AxiosRequestConfig {
  if (!ownerId) throw new Error('Sign in before opening your financial data.');
  return { ...config, _profileId: ownerId, _sessionRevision: sessionRevision } as AxiosRequestConfig;
}
export async function profileGet<T = any>(ownerId: string | undefined, url: string, config?: AxiosRequestConfig) {
  return apiClient.get<T>(url, profileConfig(ownerId, config));
}
export async function profilePost<T = any>(ownerId: string | undefined, url: string, data?: unknown, config?: AxiosRequestConfig) {
  return apiClient.post<T>(url, data, profileConfig(ownerId, config));
}
export async function profilePatch<T = any>(ownerId: string | undefined, url: string, data?: unknown, config?: AxiosRequestConfig) {
  return apiClient.patch<T>(url, data, profileConfig(ownerId, config));
}
export async function profileDelete<T = any>(ownerId: string | undefined, url: string, config?: AxiosRequestConfig) {
  return apiClient.delete<T>(url, profileConfig(ownerId, config));
}

// --- Multi-Account Session Helpers ---
export const getActiveSessionPhone = async (): Promise<string | null> => {
  return await SecureStore.getItemAsync('active_session_phone');
};

export const getActiveTokens = async (): Promise<{ access: string | null; refresh: string | null }> => {
  const activePhone = await getActiveSessionPhone();
  if (activePhone) {
    const sanitized = activePhone.replace(/[^\w.-]/g, '');
    const access = await SecureStore.getItemAsync(`session_access_token_${sanitized}`);
    const refresh = await SecureStore.getItemAsync(`session_refresh_token_${sanitized}`);
    return { access, refresh };
  }
  // Fallback to legacy
  const access = await SecureStore.getItemAsync('access_token');
  const refresh = await SecureStore.getItemAsync('refresh_token');
  return { access, refresh };
};

export const setActiveTokens = async (phone: string, access: string, refresh: string): Promise<void> => {
  const revision = ++sessionRevision;
  changingSession = true;
  clearWalletSync();
  try {
    await serializeWrite(async () => {
      if (revision !== sessionRevision) throw new Error('Profile session changed.');
      const sanitized = phone.replace(/[^\w.-]/g, '');
      await SecureStore.setItemAsync(`session_access_token_${sanitized}`, access);
      await SecureStore.setItemAsync(`session_refresh_token_${sanitized}`, refresh);
      await SecureStore.setItemAsync('active_session_phone', phone);
      await SecureStore.setItemAsync('access_token', access);
      await SecureStore.setItemAsync('refresh_token', refresh);
    });
  } finally {
    if (revision === sessionRevision) changingSession = false;
  }
};

export const clearActiveSession = async (phone: string): Promise<void> => {
  const revision = ++sessionRevision;
  changingSession = true;
  try {
    await serializeWrite(async () => {
      if (revision !== sessionRevision) return;
      const activePhone = await getActiveSessionPhone();
      if (activePhone === phone) {
        clearWalletSync();
        await SecureStore.deleteItemAsync('active_session_phone');
        await SecureStore.deleteItemAsync('access_token');
        await SecureStore.deleteItemAsync('refresh_token');
      }
    });
  } finally {
    if (revision === sessionRevision) changingSession = false;
  }
};

const isPublic = (config?: InternalAxiosRequestConfig) => !!config?.url && (
  config.url.includes('/auth/login') ||
  config.url.includes('/auth/register') ||
  config.url.includes('/auth/verify-otp') ||
  config.url.includes('/auth/token/refresh') ||
  config.url.includes('/support/chat') ||
  config.url.includes('/support/escalate')
);

// --- Request Interceptor ---
apiClient.interceptors.request.use(async (input) => {
  const config = input as ScopedConfig;
  if (!isPublic(config) || config._profileId !== undefined) {
    const revision = config._sessionRevision ?? sessionRevision;
    config._sessionRevision = revision;
    assertSession(revision);
    const { access } = await getActiveTokens();
    assertSession(revision);
    assertProfile(config._profileId, access);
    if (access && config.headers) config.headers.Authorization = `Bearer ${access}`;
  }
  return config;
});

const refreshes = new Map<number, Promise<string>>();
function refreshSession(revision: number, ownerId?: string): Promise<string> {
  const existing = refreshes.get(revision);
  if (existing) return existing;
  const work = (async () => {
    assertSession(revision);
    const activePhone = await getActiveSessionPhone();
    const { access, refresh } = await getActiveTokens();
    assertSession(revision);
    assertProfile(ownerId, access);
    if (!refresh) throw new Error('No refresh token');
    try {
      const response = await axios.post(`${BASE_URL}/auth/token/refresh`, { refresh_token: refresh });
      const { access_token, refresh_token } = response.data;
      // A refresh for A may not overwrite B's credentials.
      assertSession(revision);
      if (tokenOwner(access) && tokenOwner(access_token) !== tokenOwner(access)) throw new Error('Refreshed token belongs to another profile.');
      await serializeWrite(async () => {
        assertSession(revision);
        if (activePhone) {
          const sanitized = activePhone.replace(/[^\w.-]/g, '');
          await SecureStore.setItemAsync(`session_access_token_${sanitized}`, access_token);
          if (refresh_token) await SecureStore.setItemAsync(`session_refresh_token_${sanitized}`, refresh_token);
        }
        await SecureStore.setItemAsync('access_token', access_token);
        if (refresh_token) await SecureStore.setItemAsync('refresh_token', refresh_token);
      });
      assertSession(revision);
      return access_token as string;
    } catch (error: any) {
      // Temporary loss of connection is not an invalid session. Never log out
      // another profile or destroy its credentials on an old refresh response.
      if (!sessionChanged(revision) && (error.response?.status === 401 || error.response?.status === 403)) {
        if (activePhone) await clearActiveSession(activePhone);
        else await serializeWrite(async () => {
          assertSession(revision);
          clearWalletSync();
          await SecureStore.deleteItemAsync('access_token');
          await SecureStore.deleteItemAsync('refresh_token');
          sessionRevision++;
        });
      }
      throw error;
    }
  })();
  refreshes.set(revision, work);
  void work.finally(() => refreshes.delete(revision)).catch(() => {});
  return work;
}

// --- Response Interceptor ---
apiClient.interceptors.response.use(
  (response) => {
    const config = response.config as ScopedConfig;
    if (config._sessionRevision !== undefined) assertSession(config._sessionRevision);
    if (config._profileId !== undefined && useAuthStore.getState().user?.id !== config._profileId) throw Error('Profile session changed; please try again.');
    return response;
  },
  async (error) => {
    const config = error.config as ScopedConfig | undefined;
    if (!config) throw error;
    const revision = config._sessionRevision;
    if (revision !== undefined) assertSession(revision);
    if (error.response?.status === 401 && revision !== undefined && !config._retry && (!isPublic(config) || config._profileId !== undefined)) {
      config._retry = true;
      const token = await refreshSession(revision, config._profileId);
      assertSession(revision);
      assertProfile(config._profileId, token);
      config.headers.Authorization = `Bearer ${token}`;
      return apiClient(config);
    }
    throw error;
  }
);

export default apiClient;
