import React, { useState } from 'react';
import { Alert, Linking, NativeModules, PermissionsAndroid, Platform, Text, TouchableOpacity, View } from 'react-native';
import apiClient, { getActiveTokens } from '../../api/client';
import { configureWalletSync, useWalletStatus } from '../../services/walletSync';
import { useAuthStore } from '../../stores/authStore';
import { useThemeStore } from '../../stores/themeStore';
import { requestNotificationPermissions } from '../../utils/notifications';

function openSettings() {
  Linking.openSettings().catch(() => Alert.alert('Open Settings', 'Go to Settings → Apps → CediSmart → Permissions → SMS.'));
}

export function AndroidSmsSetup() {
  const isDark = useThemeStore(state => state.theme === 'dark');
  const user = useAuthStore(state => state.user);
  const { permission, connection, error, message, pendingAlerts } = useWalletStatus();
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const allowed = permission === 'allowed';
  const ready = connection === 'ready';
  const working = busy || connection === 'connecting';
  const body = isDark ? 'text-gray-300' : 'text-gray-600';

  if (Platform.OS !== 'android' || !NativeModules.MomoSyncModule) {
    return <Text className={body}>{
      Platform.OS === 'android'
        ? 'SMS sync is unavailable in this build. Use the regular CediSmart app for incoming SMS.'
        : 'Open CediSmart on your Android phone to set up incoming SMS.'
    }</Text>;
  }

  async function setup() {
    if (!user || working) return;
    setBusy(true);
    try {
      const sms = PermissionsAndroid.PERMISSIONS.RECEIVE_SMS;
      if (!await PermissionsAndroid.check(sms)) {
        const result = await PermissionsAndroid.request(sms);
        setBlocked(result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
        if (result !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert('SMS access is off', 'You can review SMS access in app settings or import one confirmation at a time.', [
            { text: 'Close', style: 'cancel' }, { text: 'Open settings', onPress: openSettings },
          ]);
          return;
        }
      }
      const { refresh } = await getActiveTokens();
      if (useAuthStore.getState().user?.id !== user.id) return;
      const failure = await configureWalletSync(user, refresh, apiClient.defaults.baseURL);
      if (failure) return; // The setup status below shows the reason.
      const notify = await requestNotificationPermissions().catch(() => false);
      Alert.alert('Wallet sync ready', notify ? 'Android will show sync results.' : 'Return here to see sync results.');
    } catch {
      Alert.alert('Setup incomplete', 'Check SMS access in app settings and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <Text className={`text-sm leading-5 ${body}`}>
        SMS access lets CediSmart receive new texts. It sends matching MTN MoMo, Telecel Cash and AT Money confirmations to your CediSmart account. Matching confirmations are encrypted on this phone until synced. Older messages stay in your inbox.
      </Text>
      <View className={`my-4 p-4 rounded-2xl ${isDark ? 'bg-emerald-500/10' : 'bg-emerald-50'}`} accessibilityLiveRegion="polite">
        <Text className={`font-bold text-base ${isDark ? 'text-white' : 'text-charcoal'}`}>
          {allowed ? 'SMS access allowed' : permission === 'off' ? 'SMS access is off' : 'Check SMS access'}
        </Text>
        <Text className={`text-sm mt-1 leading-5 ${body}`}>
          {connection === 'offline' && allowed
            ? 'Offline. Previously connected wallets keep new alerts on this phone until you reconnect.'
            : error || (ready ? 'Wallet sync ready for new confirmations.' : working ? 'Connecting wallet…' : 'Open Permissions → SMS → Allow in app settings.')}
        </Text>
        {!!pendingAlerts.length && <Text style={{ color: isDark ? '#ffdb8a' : '#84440a', marginTop: 6 }}>{pendingAlerts.length} saved on this phone · retries automatically</Text>}
        {!!message && <Text className={`text-xs mt-2 ${body}`}>Last result · {message}</Text>}
      </View>
      {!allowed && (
        <Text className={`text-sm leading-5 mb-4 ${body}`}>
          If Android says “App was denied access”, go back to CediSmart’s App info and check ⋮ for “Allow restricted settings”. Only use this option if you trust this copy of the app. Then try SMS again. If it stays blocked, use Import SMS.
        </Text>
      )}
      {(!blocked || allowed) && (
        <TouchableOpacity
          accessibilityRole="button"
          disabled={working}
          onPress={setup}
          className="w-full py-4 bg-primary rounded-xl items-center"
        >
          <Text className="text-white font-bold text-base">
            {working ? 'Checking…' : !allowed ? 'Request SMS access' : ready ? 'Check wallet sync' : 'Connect wallet'}
          </Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity accessibilityRole="button" onPress={openSettings} className="items-center py-3">
        <Text className={`font-bold text-sm ${isDark ? 'text-emerald-300' : 'text-primary'}`}>Open app settings</Text>
      </TouchableOpacity>
    </View>
  );
}
