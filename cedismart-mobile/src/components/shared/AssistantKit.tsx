import React, { useRef, useState, useEffect } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  PanResponder,
  Pressable,
  View,
  Text,
  StyleSheet,
} from 'react-native';
import Svg, { Ellipse, Path, Defs, LinearGradient, Stop } from 'react-native-svg';
import { mascotFaces, mascotMotion } from '../../services/mascotMotion';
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

export function Mascot({
  persona,
  size,
  motion = 'still',
  level = 0,
}: {
  persona: VoicePersona;
  size: number;
  motion?: string;
  level?: number;
}) {
  const index = Math.max(0, assistants.indexOf(persona));
  const face = mascotFaces[index];
  const bounce = useRef(new Animated.Value(0)).current;
  const blink = useRef(new Animated.Value(0)).current;
  const energy = useRef(new Animated.Value(1)).current;
  const [reduce, setReduce] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (motion === 'still') return;
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then(v => {
      if (mounted) setReduce(v);
    }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { mounted = false; sub.remove(); };
  }, [motion === 'still']);
  const animate = foreground && !reduce && ['idle', 'listening', 'thinking', 'speaking'].includes(motion);
  const state = mascotMotion(motion, level, !animate, index);
  const movement = mascotMotion(motion, 0, !animate, index);
  useEffect(() => {
    if (!animate) { bounce.setValue(0); blink.setValue(0); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(bounce, { toValue: 1, duration: movement.duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false }),
      Animated.timing(bounce, { toValue: 0, duration: movement.duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false }),
    ]));
    // Blinks have a distinct, short asymmetric cadence; stop immediately when backgrounded.
    const eyes = Animated.loop(Animated.sequence([
      Animated.delay(Math.round(2500 * face.tempo)),
      Animated.timing(blink, { toValue: 1, duration: 85, useNativeDriver: true, isInteraction: false }),
      Animated.delay(70),
      Animated.timing(blink, { toValue: 0, duration: 110, useNativeDriver: true, isInteraction: false }),
      Animated.delay(Math.round(1300 * face.tempo)),
    ]));
    loop.start(); eyes.start();
    return () => { loop.stop(); eyes.stop(); bounce.setValue(0); blink.setValue(0); };
  }, [animate, movement.duration, face.tempo, bounce, blink]);
  useEffect(() => {
    const pulse = Animated.timing(energy, { toValue: state.scale, duration: 110, useNativeDriver: true, isInteraction: false });
    if (animate) pulse.start(); else energy.setValue(1);
    return () => pulse.stop();
  }, [state.scale, animate, energy]);
  const [mouthX, mouthY] = face.mouth;
  const opening = state.mouth;
  return (
    <View pointerEvents="none" style={{ width: size, height: size, overflow: 'visible' }}>
      <Animated.View
        style={{
          width: size, height: size, overflow: 'hidden',
          transform: [
            { translateY: bounce.interpolate({ inputRange: [0, 1], outputRange: [0, -size * movement.travel] }) },
            { rotate: bounce.interpolate({ inputRange: [0, 1], outputRange: ['0deg', movement.tilt + 'deg'] }) },
            { scale: energy },
          ],
        }}
      >
        <Image source={require('../../assets/assistants.png')} resizeMode="stretch"
          style={{ width: size * 3, height: size, left: -index * size }} />
        {animate && (
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: blink }]}>
            <Svg width={size} height={size} viewBox="0 0 1000 1000">
              <Defs><LinearGradient id="lidGold" x1="0%" y1="0%" x2="0%" y2="100%"><Stop offset="0" stopColor="#fdc84a"/><Stop offset="1" stopColor={face.gold}/></LinearGradient></Defs>
              {face.eyes.map(([x,y], i) => (
                <React.Fragment key={i}>
                  <Ellipse cx={x*1000} cy={y*1000} rx={face.eyeRx*1000} ry={face.eyeRy*1000} fill="url(#lidGold)"/>
                  <Path d={`M ${(x-face.eyeRx*.78)*1000} ${y*1000} Q ${x*1000} ${(y+.036)*1000} ${(x+face.eyeRx*.78)*1000} ${y*1000}`}
                    fill="none" stroke="#3a240e" strokeWidth={9} strokeLinecap="round"/>
                </React.Fragment>
              ))}
            </Svg>
          </Animated.View>
        )}
        {animate && motion === 'thinking' && (
          <Svg style={StyleSheet.absoluteFill} width={size} height={size} viewBox="0 0 1000 1000">
            <Path d={`M ${(face.eyes[1][0]-.045)*1000} ${(face.eyes[1][1]-.105)*1000} Q ${face.eyes[1][0]*1000} ${(face.eyes[1][1]-.145)*1000} ${(face.eyes[1][0]+.048)*1000} ${(face.eyes[1][1]-.112)*1000}`} stroke="#754513" strokeWidth={9} strokeLinecap="round" fill="none" opacity={.7}/>
          </Svg>
        )}
        {animate && motion === 'speaking' && (
          <Svg style={StyleSheet.absoluteFill} width={size} height={size} viewBox="0 0 1000 1000">
            <Defs><LinearGradient id="mouthGold" x1="0%" y1="0%" x2="0%" y2="100%"><Stop offset="0" stopColor="#fdbd32"/><Stop offset="1" stopColor="#f4ad1d"/></LinearGradient></Defs>
            <Path d={`M ${(mouthX-face.mouthRx*1.13)*1000} ${(mouthY-face.mouthRy*.98)*1000}
              Q ${mouthX*1000} ${(mouthY-face.mouthRy*.72)*1000} ${(mouthX+face.mouthRx*1.13)*1000} ${(mouthY-face.mouthRy*.98)*1000}
              Q ${(mouthX+face.mouthRx*1.04)*1000} ${(mouthY+face.mouthRy*1.13)*1000} ${mouthX*1000} ${(mouthY+face.mouthRy*1.12)*1000}
              Q ${(mouthX-face.mouthRx*1.09)*1000} ${(mouthY+face.mouthRy*1.12)*1000} ${(mouthX-face.mouthRx*1.13)*1000} ${(mouthY-face.mouthRy*.98)*1000} Z`}
              fill="url(#mouthGold)" />
            <Ellipse cx={mouthX*1000} cy={mouthY*1000} rx={face.mouthRx*(.63 + .23*opening)*1000} ry={face.mouthRy*opening*.82*1000} fill="#54210c"/>
            {opening > .4 && <Ellipse cx={mouthX*1000} cy={(mouthY + face.mouthRy*opening*.35)*1000} rx={face.mouthRx*.38*1000} ry={face.mouthRy*opening*.28*1000} fill="#ef7561"/>}
          </Svg>
        )}
      </Animated.View>
    </View>
  );
}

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
