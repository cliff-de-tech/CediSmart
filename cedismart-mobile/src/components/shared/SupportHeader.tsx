import React from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AudioLines, ChevronLeft, MessageSquareText, SlidersHorizontal } from 'lucide-react-native';

type Props = {
  mode: 'Chat' | 'Voice';
  top: number;
  onBack: () => void;
  onSwitch: () => void;
  onOptions: () => void;
  disableSwitch?: boolean;
  compact?: boolean;
  children?: React.ReactNode;
};

export function SupportHeader({ mode, top, onBack, onSwitch, onOptions, disableSwitch, compact, children }: Props) {
  const tabs = (
    <View style={[styles.tabs, compact && { flex: 1 }]} accessibilityRole="tablist">
      {(['Chat', 'Voice'] as const).map(label => {
        const active = label === mode;
        const Icon = label === 'Chat' ? MessageSquareText : AudioLines;
        const color = active ? '#063a2e' : '#c3e7dc';
        return (
          <TouchableOpacity key={label} accessibilityRole="tab" accessibilityLabel={label}
            accessibilityState={{ selected: active, disabled: !active && !!disableSwitch }}
            disabled={active || disableSwitch} onPress={onSwitch}
            style={[styles.tab, active && styles.selected, !active && disableSwitch && { opacity: 0.55 }]}>
            <Icon size={18} color={color} />
            <Text style={{ color, fontSize: 14, fontWeight: '600' }}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
  return (
    <View style={{ paddingTop: top + 4, paddingBottom: compact ? 4 : 14, backgroundColor: '#073d33' }}>
      <View style={styles.line}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={mode === 'Chat' ? 'Close AI chat' : 'Return to chat'}
          onPress={onBack} style={styles.icon}>
          <ChevronLeft color="#fff" size={24} />
        </TouchableOpacity>
        {compact ? tabs : <>
          <Image source={require('../../../assets/cedismart_ai_logo.png')} style={styles.logo} />
          <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit>CediSmart AI</Text>
          {children}
          <TouchableOpacity style={styles.icon} onPress={onOptions} accessibilityRole="button"
            accessibilityLabel={mode === 'Chat' ? 'Chat settings' : 'Voice settings'}>
            <SlidersHorizontal size={21} color="#fff" />
          </TouchableOpacity>
        </>}
      </View>
      {!compact && <View style={styles.wrap}>{tabs}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, maxWidth: 760, alignSelf: 'center', width: '100%' },
  logo: { width: 33, height: 33, borderRadius: 17, borderColor: '#ffffff33', borderWidth: 1 },
  name: { flex: 1, color: '#fff', marginLeft: 10, fontSize: 19, fontWeight: '600', letterSpacing: -0.45 },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  wrap: { marginHorizontal: 20, marginTop: 10 },
  tabs: { width: '100%', maxWidth: 720, alignSelf: 'center', flexDirection: 'row', backgroundColor: '#002b25', borderRadius: 32, padding: 4 },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 40, borderRadius: 26 },
  selected: { backgroundColor: '#c3f7db' },
});
