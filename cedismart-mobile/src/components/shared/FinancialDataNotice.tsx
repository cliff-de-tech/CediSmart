import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import type { FinancialDataState } from '../../utils/financialData';

export function FinancialDataNotice({ state, label, onRetry, retrying = false, dark = false }: {
  state: FinancialDataState; label: string; onRetry: () => void; retrying?: boolean; dark?: boolean;
}) {
  if (state === 'ready') return null;
  const loading = state === 'loading' || retrying;
  const ink = dark ? '#fff1c7' : '#70470d';
  return (
    <View accessibilityLiveRegion="polite" style={{
      flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: dark ? '#49391f' : '#fff4d6',
      paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, marginVertical: 8,
    }}>
      <Text style={{ color: ink, flex: 1, fontSize: 13 }}>
        {state === 'loading' ? `Loading ${label}…` : state === 'stale' ?
          `Showing last available ${label}. ${retrying ? 'Refreshing…' : 'Refresh for current data.'}` :
          `Could not load ${label}. Check your connection and retry.`}
      </Text>
      {loading ? <ActivityIndicator color={ink} /> :
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Retry loading ${label}`}
          onPress={onRetry} style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 6 }}>
          <Text style={{ color: ink, fontWeight: '700' }}>Retry</Text>
        </TouchableOpacity>}
    </View>
  );
}
