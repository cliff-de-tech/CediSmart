import React, { useRef, useState, useEffect } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  View,
  Text,
  StyleSheet,
} from 'react-native';
import { ArticulatedMascot } from './ArticulatedMascot';
import { BlurView } from 'expo-blur';
import { Check, ChevronDown } from 'lucide-react-native';
import { assistants, VoicePersona, VOICE_PERSONAS, durationLabel } from '../../services/assistant';

export function palette(dark: boolean) {
  return {
    dark,
    background: dark ? '#080a08' : '#fdf8fd',
    surface: dark ? '#1b201c' : '#ffffff',
    text: dark ? '#f7faf7' : '#191c19',
    muted: dark ? '#b0bbb1' : '#636963',
    border: dark ? '#353c35' : '#e7e5e7',
    accent: dark ? '#4ade80' : '#0d631b',
    userBubble: dark ? '#173b22' : '#e0f3e4',
    bubble: dark ? '#202520' : '#f0eef1',
    outgoing: dark ? '#145e29' : '#0d631b',
  };
}
export type Palette = ReturnType<typeof palette>;
export const lift = {
  shadowColor: '#102016',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.09,
  shadowRadius: 12,
  elevation: 3,
};
export const centered = { alignItems: 'center', justifyContent: 'center' } as const;
export const circle = (size: number, color: string) => ({
  ...centered,
  backgroundColor: color,
  width: size,
  height: size,
  borderRadius: size / 2,
});

export function CallTimer({ since, color }: { since: number; color: string }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text style={{ color, fontSize: 15, fontVariant: ['tabular-nums'] }}>
      {durationLabel(Math.max(0, (now - since) / 1000))}
    </Text>
  );
}

export const Mascot = ArticulatedMascot;

type PickerProps = {
  colors: Palette;
  persona: VoicePersona;
  onSelect: (persona: VoicePersona, save?: boolean) => void;
  onDismiss: () => void;
  top: number;
};
export function AssistantPicker({ colors: c, persona, onSelect, onDismiss, top }: PickerProps) {
  const appear = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(appear, { toValue: 1, damping: 18, stiffness: 240, useNativeDriver: true }).start();
  }, [appear]);
  return (
    <View style={[StyleSheet.absoluteFill, { alignItems: 'center', zIndex: 100 }]} accessibilityViewIsModal>
      <Pressable
        accessibilityLabel="Close assistant picker"
        style={StyleSheet.absoluteFill}
        onPress={onDismiss}
      />
      <Animated.View
        style={{
          ...lift,
          marginTop: top,
          borderRadius: 26,
          backgroundColor: c.surface + 'f6',
          transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }],
          opacity: appear,
        }}
      >
        <BlurView
          tint={c.dark ? 'dark' : 'light'}
          intensity={48}
          style={{
            borderRadius: 26,
            borderWidth: 1,
            borderColor: c.dark ? '#ffffff30' : '#ffffff',
            padding: 10,
            overflow: 'hidden',
          }}
        >
          <View style={{ flexDirection: 'row' }}>
            {assistants.map((id) => (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={'Switch to ' + VOICE_PERSONAS[id].name}
                accessibilityState={{ selected: persona === id }}
                accessibilityHint="Hold to set as default"
                onPress={() => {
                  onSelect(id);
                  onDismiss();
                }}
                onLongPress={() => {
                  onSelect(id, true);
                  onDismiss();
                }}
                style={{ ...centered, width: 78, paddingVertical: 5 }}
              >
                <View
                  style={{
                    ...circle(54, c.surface),
                    borderWidth: 2,
                    borderColor: id === persona ? c.accent : c.border,
                  }}
                >
                  <Mascot persona={id} size={54} />
                  {id === persona && (
                    <View style={{ ...circle(17, c.accent), position: 'absolute', bottom: -1, right: -2 }}>
                      <Check color={c.background} size={12} strokeWidth={3} />
                    </View>
                  )}
                </View>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: persona === id ? c.accent : c.text,
                    marginTop: 5,
                  }}
                >
                  {VOICE_PERSONAS[id].name}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={{ fontSize: 11, textAlign: 'center', color: c.muted, marginVertical: 4 }}>
            Hold to set as default
          </Text>
        </BlurView>
      </Animated.View>
    </View>
  );
}

export function AssistantButton({
  persona,
  colors: c,
  onOpen,
  onSelect,
  size,
  motion,
  level,
  call = false,
  choosing = false,
}: Omit<PickerProps, 'top' | 'onDismiss'> & {
  onOpen: () => void;
  size: number;
  motion: string;
  level?: number;
  call?: boolean;
  choosing?: boolean;
}) {
  const swipe = useRef({ persona, onSelect });
  swipe.current = { persona, onSelect };
  const pan = React.useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) > 34) {
            const current = swipe.current;
            current.onSelect(assistants[(assistants.indexOf(current.persona) + (g.dx < 0 ? 1 : 2)) % 3]);
          }
        },
      }),
    [],
  );
  return (
    <View {...pan.panHandlers}>
      <Pressable
        accessibilityLabel={'Choose assistant, ' + VOICE_PERSONAS[persona].name}
        accessibilityRole="button"
        onPress={onOpen}
        style={{ alignItems: 'center' }}
      >
        <Mascot persona={persona} size={size} motion={motion} level={level} />
        <View
          style={{
            ...(!call ? lift : {}),
            opacity: choosing ? 0 : 1,
            backgroundColor: call ? 'transparent' : c.surface,
            borderRadius: 22,
            paddingHorizontal: 12,
            paddingVertical: 5,
            marginTop: -size * 0.12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Text style={{ fontWeight: '700', fontSize: call ? 28 : 16, color: c.text }}>
            {VOICE_PERSONAS[persona].name}
          </Text>
          <ChevronDown size={call ? 18 : 14} color={c.muted} />
        </View>
      </Pressable>
    </View>
  );
}
