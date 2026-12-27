import { useAccountSync } from './src/services/accountSync';
import { automaticUpdateCheck, retryInterruptedUpdate } from './src/services/appUpdates';
import { useWalletSync } from './src/hooks/useWalletSync';
import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { AccessibilityPreferencesProvider } from './src/providers/AccessibilityPreferences';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useColorScheme } from 'nativewind';
import { useThemeStore } from './src/stores/themeStore';
import { useAuthStore } from './src/stores/authStore';
import { discardLegacyReadCache, isFinancialQuery, isPersistableForProfile, loadProfileReadCache, queryOwner, saveProfileReadCache } from './src/services/profileReadCache';
import { FloatingCallBar } from './src/components/voice/FloatingCallBar';
import RootNavigator from './src/navigation/RootNavigator';
import { ClerkProviderWrapper } from './src/providers/ClerkProvider';
import apiClient from './src/api/client';

// Create a query client with optimized default settings for mobile
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // Keep data fresh for 5 minutes (avoids spinner loops on tab change)
      gcTime: 1000 * 60 * 60 * 24, // Keep cached data for 24 hours for instant cold-start display
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Cache is encrypted per authenticated profile. A profile switch purges the
// previous in-memory financial queries and never hydrates unowned legacy data.
let owner: string | undefined;
let generation = 0;
let persistTimeout: ReturnType<typeof setTimeout> | null = null;
void discardLegacyReadCache().catch(() => {});

useAuthStore.subscribe((state) => {
  const next = state.isAuthenticated ? state.user?.id : undefined;
  if (next === owner) return;
  owner = next;
  const token = ++generation;
  if (persistTimeout) clearTimeout(persistTimeout);
  const otherProfile = (q: { queryKey: readonly unknown[] }) =>
    isFinancialQuery(q.queryKey) && (!next || queryOwner(q.queryKey) !== next);
  void queryClient.cancelQueries({ predicate: otherProfile });
  queryClient.removeQueries({ predicate: otherProfile });
  if (!next) return;
  void loadProfileReadCache(next).then(entries => {
    if (token !== generation || owner !== next) return;
    for (const { queryKey, data } of entries) {
      if (queryClient.getQueryData(queryKey) === undefined) {
        queryClient.setQueryData(queryKey, data, { updatedAt: 1 });
      }
    }
  });
});

queryClient.getQueryCache().subscribe((event) => {
  if (event?.type !== 'updated' || event.action?.type !== 'success' || !owner ||
      !isPersistableForProfile(event.query.queryKey, owner) || event.query.state.dataUpdatedAt <= 1) return;
  const activeOwner = owner;
  const token = generation;
  if (persistTimeout) clearTimeout(persistTimeout);
  persistTimeout = setTimeout(() => {
    if (owner !== activeOwner || token !== generation) return;
    const snapshot = queryClient.getQueryCache().getAll()
      .filter(q => isPersistableForProfile(q.queryKey, activeOwner) && q.state.data !== undefined)
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
      .map(q => ({ queryKey: [...q.queryKey], data: q.state.data }));
    void saveProfileReadCache(activeOwner, snapshot);
  }, 600);
});

function WalletSync() {
  useWalletSync();
  useAccountSync();
  return null;
}

export default function App() {
  const { setColorScheme } = useColorScheme();
  const theme = useThemeStore((state) => state.theme);

  useEffect(() => {
    setColorScheme(theme);
  }, [theme, setColorScheme]);

  // Silent non-blocking server warm-up pulse on launch & foreground resume
  useEffect(() => {
    void automaticUpdateCheck();
    void apiClient.get('/health', { timeout: 15000 }).catch(() => {});
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void automaticUpdateCheck();
        void retryInterruptedUpdate();
        void apiClient.get('/health', { timeout: 15000 }).catch(() => {});
      }
    });
    let wasReachable = false;
    const unsubscribeNetwork = NetInfo.addEventListener(network => {
      const reachable = network.isConnected === true && network.isInternetReachable === true;
      if (reachable && !wasReachable) void retryInterruptedUpdate();
      wasReachable = reachable;
    });
    return () => { sub.remove(); unsubscribeNetwork(); };
  }, []);

  return (
    <ClerkProviderWrapper>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider>
            <AccessibilityPreferencesProvider>
              <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
              <WalletSync />
              <RootNavigator />
              <FloatingCallBar />
            </AccessibilityPreferencesProvider>
          </SafeAreaProvider>
        </QueryClientProvider>
      </GestureHandlerRootView>
    </ClerkProviderWrapper>
  );
}
