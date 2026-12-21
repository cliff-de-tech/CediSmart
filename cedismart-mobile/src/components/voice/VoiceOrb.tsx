import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'executed';

interface VoiceOrbProps {
  state: VoiceState;
  audioLevel?: number;
  size?: number;
  interruptedTrigger?: number;
}

export function VoiceOrb({ state, audioLevel = 0, size = 126, interruptedTrigger = 0 }: VoiceOrbProps) {
  const pulse = useSharedValue(0);
  const level = useSharedValue(0);
  const interrupt = useSharedValue(0);
  useEffect(() => {
    const duration = state === 'thinking' ? 540 : state === 'idle' ? 2200 : 1150;
    pulse.value = 0;
    pulse.value = withRepeat(withTiming(1, { duration }), -1, true);
  }, [state]);
  useEffect(() => {
    level.value = withTiming(Math.min(1, Math.max(0, audioLevel)), { duration: 85 });
  }, [audioLevel]);
  useEffect(() => {
    if (interruptedTrigger) {
      interrupt.value = withSequence(withTiming(1, { duration: 80 }), withTiming(0, { duration: 270 }));
    }
  }, [interruptedTrigger]);

  const halo = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + pulse.value * 0.05 + level.value * 0.12 + interrupt.value * 0.18 }],
    opacity: 0.65 + 0.35 * pulse.value,
  }));
  const core = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + pulse.value * 0.025 + level.value * 0.055 - interrupt.value * 0.1 }],
  }));
  const history = useSharedValue<number[]>(Array(9).fill(0));
  useEffect(() => {
    history.value = [...history.value.slice(1), Math.min(1, Math.max(0, audioLevel))];
  }, [audioLevel]);

  return (
    <View style={[styles.center, { width: size * 1.48, height: size * 1.48 }]}>
      <Animated.View style={[styles.ring, styles.center, halo, { width: size * 1.32, height: size * 1.32 }]}>
        <View style={[styles.ring, { width: size * 1.14, height: size * 1.14 }]} />
      </Animated.View>
      <Animated.View style={[styles.center, styles.glow, { borderRadius: size / 2 }, core]}>
        <Svg width={size} height={size} viewBox="0 0 128 128">
          <Defs>
            <RadialGradient id="jade" cx="61%" cy="30%" rx="77%" ry="77%">
              <Stop offset="0" stopColor={state === 'executed' ? '#ffe7a1' : '#77e9b5'} />
              <Stop offset="0.59" stopColor="#00866c" />
              <Stop offset="1" stopColor="#03352b" />
            </RadialGradient>
            <RadialGradient id="shine" cx="31%" cy="17%" rx="46%" ry="43%">
              <Stop offset="0" stopColor="#f7ffdb" stopOpacity={0.93} />
              <Stop offset="1" stopColor="#d6ffed" stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="aqua" cx="67%" cy="86%" rx="49%" ry="43%">
              <Stop offset="0" stopColor="#10d7a1" />
              <Stop offset="1" stopColor="#0bcf92" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx="64" cy="64" r="63" fill="url(#jade)" />
          <Circle cx="64" cy="64" r="63" fill="url(#aqua)" />
          <Circle cx="64" cy="64" r="63" fill="url(#shine)" stroke="#aeffdc" strokeWidth="1.4" />
        </Svg>
        <Animated.View style={[styles.wave, { gap: size * 0.032 }]}>
          {[12, 24, 39, 19, 32, 48, 27, 17, 10].map((h, i) => (
            <WaveBar key={i} index={i} size={size} base={h} history={history} />
          ))}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

function WaveBar({ index, size, base, history }: {
  index: number; size: number; base: number; history: { value: number[] };
}) {
  const animated = useAnimatedStyle(() => ({
    transform: [{ scaleY: withTiming(0.78 + history.value[index] * 0.95, { duration: 75 }) }],
  }));
  return <Animated.View style={[animated, { backgroundColor: 'white', borderRadius: 8, width: size * 0.033, height: size * base / 126 }]} />;
}

const styles = StyleSheet.create({
  center: { justifyContent: 'center', alignItems: 'center' },
  ring: { position: 'absolute', borderRadius: 999, backgroundColor: 'rgba(97,246,194,0.09)' },
  glow: { shadowColor: '#46e6ae', shadowOpacity: 0.45, shadowRadius: 25, shadowOffset: { width: 0, height: 0 } },
  wave: { position: 'absolute', flexDirection: 'row', alignItems: 'center' },
});
