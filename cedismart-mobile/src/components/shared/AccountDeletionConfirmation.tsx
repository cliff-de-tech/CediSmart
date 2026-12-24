import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { AccountDeletionTarget, DELETE_ACCOUNT_CONFIRMATION } from '../../services/accountDeletion';

type Props = {
  target: AccountDeletionTarget;
  isDark: boolean;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (text: string) => void;
};

export function AccountDeletionConfirmation({ target, isDark, busy, error, onCancel, onConfirm }: Props) {
  const [text, setText] = useState('');
  const canConfirm = text === DELETE_ACCOUNT_CONFIRMATION && !busy;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => { if (!busy) onCancel(); }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 }}
        >
          <View
            accessibilityViewIsModal
            style={{ width: '100%', maxWidth: 420, borderRadius: 24, padding: 24, backgroundColor: isDark ? '#18221e' : '#fff' }}
          >
            <Text accessibilityRole="header" style={{ color: isDark ? '#f1faf5' : '#142e25', fontSize: 22, fontWeight: '700', marginBottom: 12 }}>
              Delete account permanently?
            </Text>
            <Text style={{ color: isDark ? '#d3e2db' : '#41564d', fontSize: 15, lineHeight: 22 }}>
              {target.full_name ? target.full_name + ' · ' : ''}{target.phone}
            </Text>
            <Text style={{ color: isDark ? '#d3e2db' : '#41564d', fontSize: 14, lineHeight: 21, marginVertical: 12 }}>
              This action cannot be undone. Your personal information will be removed and you will lose access to this profile and its financial records. De-identified financial records may be retained.
            </Text>
            <Text style={{ color: isDark ? '#f1faf5' : '#142e25', fontSize: 14, marginBottom: 8, fontWeight: '600' }}>
              Type DELETE to confirm.
            </Text>
            <TextInput
              accessibilityLabel="Type DELETE to confirm account deletion"
              autoCapitalize="characters"
              autoCorrect={false}
              spellCheck={false}
              editable={!busy}
              onChangeText={setText}
              value={text}
              placeholder="DELETE"
              placeholderTextColor={isDark ? '#94a79c' : '#788780'}
              style={{ minHeight: 48, borderWidth: 1, borderColor: isDark ? '#638171' : '#a1b1a8', borderRadius: 12, paddingHorizontal: 14, color: isDark ? '#fff' : '#142e25', fontSize: 16 }}
            />
            {!!error && (
              <Text accessibilityLiveRegion="polite" style={{ color: isDark ? '#fca5a5' : '#991b1b', fontSize: 14, marginTop: 10 }}>
                {error}
              </Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 20 }}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onCancel}
                style={{ minHeight: 48, minWidth: 112, flex: 1, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: isDark ? '#638171' : '#a1b1a8', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, opacity: busy ? 0.5 : 1 }}
              >
                <Text style={{ color: isDark ? '#d3e2db' : '#41564d', fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Permanently delete account"
                accessibilityState={{ disabled: !canConfirm, busy }}
                disabled={!canConfirm}
                onPress={() => { if (canConfirm) onConfirm(text); }}
                style={{ minHeight: 48, minWidth: 112, flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#b91c1c', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, opacity: canConfirm ? 1 : 0.5 }}
              >
                {busy ? <ActivityIndicator color="#fff" /> : (
                  <Text style={{ color: '#fff', fontWeight: '700', textAlign: 'center' }}>Delete account</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
