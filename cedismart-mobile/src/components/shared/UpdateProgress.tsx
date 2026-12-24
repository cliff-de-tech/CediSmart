import React, { useSyncExternalStore } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { useUpdates } from 'expo-updates';
import { getApkUpdateStatus, isApkUpdateBusy, performUpdateAction, subscribeApkUpdateStatus, updateAction, updateProgress } from '../../services/appUpdates';

export function useUpdateProgress() {
  const ota = useUpdates();
  const apk = useSyncExternalStore(subscribeApkUpdateStatus, getApkUpdateStatus);
  return {
    progress: updateProgress(apk, ota),
    active: ota.isDownloading || isApkUpdateBusy(apk),
    checking: ota.isChecking,
    pending: ota.isUpdatePending,
    action: updateAction(apk, ota.isUpdatePending, ota.isDownloading),
    showBanner: ['downloading', 'pausing', 'paused', 'interrupted', 'verifying', 'ready', 'installer-opened'].includes(apk.phase) || ota.isDownloading || ota.isUpdatePending,
  };
}

export function UpdateProgress({ progress, dark, busy }: {
  progress: NonNullable<ReturnType<typeof updateProgress>>; dark: boolean; busy: boolean;
}) {
  const { label, percent, detail } = progress;
  const accent = dark ? '#81edb5' : '#06674b';
  return (
    <View style={{ gap: 7 }} accessible accessibilityRole={percent === null ? 'text' : 'progressbar'}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityValue={percent === null ? undefined : { min: 0, max: 100, now: percent }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={{ flex: 1, color: dark ? '#f1faf5' : '#142e25', fontSize: 14, fontWeight: '600' }}>{label}</Text>
        {percent !== null ? (
          <Text style={{ color: accent, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{percent}%</Text>
        ) : busy ? <ActivityIndicator size="small" color={accent} /> : null}
      </View>
      {percent !== null && (
        <View style={{ height: 7, borderRadius: 6, backgroundColor: dark ? '#365249' : '#dbece3', overflow: 'hidden' }}>
          <View style={{ height: '100%', width: `${percent}%`, borderRadius: 6, backgroundColor: accent }} />
        </View>
      )}
      {!!detail && <Text style={{ color: dark ? '#b6cfc2' : '#4f675b', fontSize: 12 }}>{detail}</Text>}
    </View>
  );
}

export function DownloadBanner() {
  const { active, progress, action, pending, showBanner, checking } = useUpdateProgress();
  if (!showBanner || !progress) return null;
  return (
    <View style={{ width: '100%', maxWidth: 360, paddingHorizontal: 16,
      paddingVertical: 12, backgroundColor: '#073d33', borderRadius: 18, marginBottom: 8 }}>
      <UpdateProgress progress={progress} dark busy={active} />
      {action.enabled && !checking && <TouchableOpacity accessibilityRole="button" accessibilityLabel={action.label}
        onPress={() => void performUpdateAction(pending)} style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center', marginTop: 4 }}>
        <Text style={{ color: '#a5f3c4', fontWeight: '700', fontSize: 14 }}>{action.label}</Text>
      </TouchableOpacity>}
    </View>
  );
}
