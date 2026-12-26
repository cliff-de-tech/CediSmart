import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, Modal, ScrollView, Switch, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { profileDelete, profileGet, profilePost } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';

type Status = { available: boolean; grant_active: boolean; expires_at: string | null; scopes: string[] };
type Created = { key: string; expires_at: string; scopes: string[] };

export function InsightsPilotModal({ ownerId, visible, onClose, dark }: {
  ownerId: string; visible: boolean; onClose: () => void; dark: boolean;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [pin, setPin] = useState('');
  const [consent, setConsent] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const live = useRef(false);
  const signedIn = () => useAuthStore.getState().user?.id === ownerId;
  const isCurrent = (revision: number) => live.current && generation.current === revision && signedIn();

  const forget = useCallback(() => {
    generation.current += 1;
    setPin('');
    setKey(null);
    setConsent(false);
    setBusy(false);
    setStatus(null);
    setError(null);
  }, []);

  const refresh = useCallback(async () => {
    const revision = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const result = await profileGet<Status>(ownerId, '/insights/status');
      if (live.current && generation.current === revision && useAuthStore.getState().user?.id === ownerId) {
        setStatus(result.data);
      }
    } catch {
      if (live.current && generation.current === revision) setError('Could not check the pilot. Connect to the internet and try again.');
    } finally {
      if (live.current && generation.current === revision) setBusy(false);
    }
  }, [ownerId]);

  useEffect(() => {
    live.current = visible;
    if (!visible) {
      forget();
      return;
    }
    void refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        // Do not keep the one-time secret or PIN in React state when backgrounded.
        forget();
      } else if (live.current) {
        void refresh();
      }
    });
    return () => {
      live.current = false;
      generation.current += 1;
      sub.remove();
      setKey(null);
      setPin('');
    };
  }, [visible, refresh, forget]);

  const close = () => {
    live.current = false;
    forget();
    onClose();
  };

  const create = async () => {
    if (!consent || pin.length !== 6 || busy || !signedIn() || !status?.available) return;
    const revision = ++generation.current;
    const enteredPin = pin;
    setPin('');
    setBusy(true);
    setError(null);
    setKey(null);
    try {
      const response = await profilePost<Created>(ownerId, '/insights/grant', { pin: enteredPin, consent: true });
      if (!isCurrent(revision)) return;
      if (!/^csi_[A-Za-z0-9_-]{43}$/.test(response.data.key)) throw new Error('Invalid key response');
      setKey(response.data.key);
      setConsent(false);
      setStatus({ available: true, grant_active: true, expires_at: response.data.expires_at, scopes: response.data.scopes });
    } catch (e: any) {
      if (!isCurrent(revision)) return;
      const code = e?.response?.data?.error?.code;
      setError(code === 'INSIGHTS_PIN_INVALID' ? 'Incorrect security PIN.'
        : code === 'INSIGHTS_PIN_LOCKED' ? 'Too many attempts. Wait 15 minutes.'
        : 'Could not create the key. Refresh its status before trying again.');
    } finally {
      if (isCurrent(revision)) setBusy(false);
    }
  };

  const revoke = async () => {
    if (busy || !signedIn()) return;
    const revision = ++generation.current;
    setBusy(true);
    setKey(null);
    setPin('');
    setConsent(false);
    setError(null);
    try {
      await profileDelete(ownerId, '/insights/grant');
      if (isCurrent(revision)) setStatus((prior) => prior ? { ...prior, grant_active: false, expires_at: null } : null);
    } catch {
      if (isCurrent(revision)) setError('Could not confirm revocation. Refresh and retry before assuming the key is disabled.');
    } finally {
      if (isCurrent(revision)) setBusy(false);
    }
  };

  const ink = dark ? '#effaf2' : '#183823';
  const subtle = dark ? '#bdcfc5' : '#425c4c';
  const background = dark ? '#062019' : '#f3f8f5';
  const surface = dark ? '#15372a' : '#ffffff';
  const button = (label: string, action: () => void, disabled = false, secondary = false) => (
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={action}
      style={{ minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 14, padding: 12,
        backgroundColor: disabled ? (dark ? '#34423b' : '#d9e3db') : secondary ? surface : '#0d631b',
        borderWidth: secondary ? 1 : 0, borderColor: subtle }}>
      <Text style={{ fontWeight: '700', color: disabled || secondary ? subtle : '#fff', textAlign: 'center' }}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: background }}>
        <View style={{ padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text accessibilityRole="header" style={{ flex: 1, color: ink, fontWeight: '800', fontSize: 22 }}>AI assistant integration</Text>
          {button('Close', close, false, true)}
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, gap: 14 }}>
          <Text style={{ color: subtle, fontSize: 15, lineHeight: 23 }}>
            Private pilot · Optional, read-only access to your recorded financial summaries through Composio.
            No raw transactions, SMS, account credentials or ability to move money.
          </Text>
          {busy && <ActivityIndicator accessibilityLabel="Checking integration" color="#0d631b" />}
          {!!error && <Text accessibilityLiveRegion="polite" style={{color: dark ? '#ffb4ab' : '#8d1c13', lineHeight: 21}}>{error}</Text>}
          {status && !status.available && <>
            <Text style={{ color: ink, fontWeight: '700', fontSize: 17 }}>This profile is not enrolled in the pilot.</Text>
            <Text style={{ color: subtle, lineHeight: 21 }}>If you have been invited, provide this profile ID to the pilot administrator. This ID is not an access key.</Text>
            <Text selectable style={{ padding: 14, borderRadius: 14, backgroundColor: surface, color: ink, fontSize: 14 }}>{ownerId}</Text>
          </>}
          {status?.available && <>
            <View style={{ backgroundColor: surface, borderRadius: 16, padding: 16, gap: 6 }}>
              <Text style={{ color: ink, fontWeight: '700', fontSize: 17 }}>{status.grant_active ? 'Read-only key active' : 'No active key'}</Text>
              <Text style={{ color: subtle, lineHeight: 21 }}>{status.expires_at ? 'Expires: ' + new Date(status.expires_at).toLocaleDateString() : 'A key expires after 30 days.'}</Text>
              <Text style={{ color: subtle, lineHeight: 21 }}>Creating another key invalidates the previous one. Revoke access at any time.</Text>
            </View>
            {key ? <>
              <Text style={{ color: ink, fontWeight: '700', fontSize: 17 }}>Your one-time access key</Text>
              <Text selectable style={{ color: ink, padding: 14, borderRadius: 14, backgroundColor: surface, fontSize: 15 }}>{key}</Text>
              <Text style={{ color: subtle, lineHeight: 21 }}>Press and hold to copy. Paste only into your authorized Composio connection's secure API-key field, never into chat or email. It disappears when you leave this screen. Clear your clipboard after connecting.</Text>
              {button('Hide key', () => setKey(null), false, true)}
            </> : <>
              <Text style={{ color: ink, fontWeight: '700', fontSize: 17 }}>{status.grant_active ? 'Rotate access key' : 'Create access key'}</Text>
              <Text style={{ color: subtle, lineHeight: 21 }}>Composio and your assistant will process the income, expense, category, budget and trend summaries you request. Revoking stops future access; it may not erase information already processed by those services.</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Text style={{ color: ink, flex: 1, lineHeight: 21 }}>I authorize these read-only financial summaries for my current profile.</Text>
                <Switch accessibilityLabel="Authorize read-only financial summaries" value={consent} onValueChange={setConsent} disabled={busy} />
              </View>
              <TextInput accessibilityLabel="Current six-digit security PIN" value={pin}
                onChangeText={value => setPin(value.replace(/[^0-9]/g, '').slice(0, 6))}
                secureTextEntry keyboardType="number-pad" autoComplete="off" autoCorrect={false} maxLength={6}
                editable={!busy && consent} placeholder="Current security PIN" placeholderTextColor={subtle}
                style={{ color: ink, backgroundColor: surface, padding: 14, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: subtle }} />
              {button(status.grant_active ? 'Rotate read-only key' : 'Create read-only key', () => void create(), busy || !consent || pin.length !== 6)}
            </>}
            {status.grant_active && button('Revoke read-only access', () => void revoke(), busy, true)}
          </>}
          {!key && button('Refresh status', () => void refresh(), busy, true)}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
