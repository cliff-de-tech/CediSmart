import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue,
  withRepeat, withSequence, withTiming, withDelay,
} from 'react-native-reanimated';
import { useAccessibilityPreferences } from '../../providers/AccessibilityPreferences';
import { assistants, VoicePersona } from '../../services/assistant';
import { MASCOT_RIGS, rigPose } from '../../services/mascotRig';
import { VectorArm, VectorCoinBody, VectorEyes, VectorMouth, vectorJoints } from './VectorMascotArt';

type Props = { persona: VoicePersona; size: number; motion?: string; level?: number };

export function ArticulatedMascot({ persona, size, motion = 'still', level = 0 }: Props) {
  const index = Math.max(0, assistants.indexOf(persona));
  const rig = MASCOT_RIGS[index];
  const { reduceMotion } = useAccessibilityPreferences();
  // A just-mounted Android modal may initially return null; only explicit
  // inactive/background states suppress animation.
  const [foreground, setForeground] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  const active = motion !== 'still' && foreground;
  const reduced = reduceMotion || !active;
  const pose = rigPose(motion, level, reduced, index);
  const staticPose = rigPose(motion, 0, reduced, index);
  const phase = useSharedValue(0);
  const eyelid = useSharedValue(0);
  const leftBase = useSharedValue(staticPose.left);
  const rightBase = useSharedValue(staticPose.right);
  const lean = useSharedValue(staticPose.lean);
  const energy = useSharedValue(0);

  useEffect(() => {
    const config = { duration: 220, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.System };
    leftBase.value = reduced ? staticPose.left : withTiming(staticPose.left, config);
    rightBase.value = reduced ? staticPose.right : withTiming(staticPose.right, config);
    lean.value = reduced ? staticPose.lean : withTiming(staticPose.lean, config);
    return () => { cancelAnimation(leftBase); cancelAnimation(rightBase); cancelAnimation(lean); };
  }, [staticPose.left, staticPose.right, staticPose.lean, reduced, leftBase, rightBase, lean]);

  useEffect(() => {
    phase.value = 0;
    if (!reduced && motion !== 'muted') {
      phase.value = withRepeat(withTiming(1, {
        duration: staticPose.cycle, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.System,
      }), -1, true, undefined, ReduceMotion.System);
    }
    return () => { cancelAnimation(phase); phase.value = 0; };
  }, [reduced, motion, staticPose.cycle, phase]);

  useEffect(() => {
    eyelid.value = 0;
    if (!staticPose.blink) return;
    const delay = Math.round(2200 * rig.blinkTempo);
    const config = { duration: 95, reduceMotion: ReduceMotion.System };
    eyelid.value = withRepeat(withSequence(
      withDelay(delay, withTiming(1, config)),
      withDelay(75, withTiming(0, { ...config, duration: 120 })),
      withDelay(Math.round(1100 * rig.blinkTempo), withTiming(0, { duration: 1 })),
    ), -1, false, undefined, ReduceMotion.System);
    return () => { cancelAnimation(eyelid); eyelid.value = 0; };
  }, [staticPose.blink, rig.blinkTempo, eyelid]);

  useEffect(() => {
    energy.value = reduced ? 0 : withTiming(pose.energy, { duration: 100, reduceMotion: ReduceMotion.System });
    return () => cancelAnimation(energy);
  }, [pose.energy, reduced, energy]);

  const leftSwing = staticPose.leftSwing;
  const rightSwing = staticPose.rightSwing;
  const nod = staticPose.nod;
  const lift = staticPose.lift;
  const bodyStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -(lift * phase.value + 7 * energy.value) * size / 1000 },
      { rotateZ: (lean.value + nod * (phase.value - .5)) + 'deg' },
      { scale: 1 + energy.value * .034 },
    ],
  }));
  const leftStyle = useAnimatedStyle(() => ({
    transform: [{ rotateZ: (leftBase.value + leftSwing * (phase.value * 2 - 1)) + 'deg' }],
  }));
  const rightStyle = useAnimatedStyle(() => ({
    transform: [{ rotateZ: (rightBase.value - rightSwing * (phase.value * 2 - 1)) + 'deg' }],
  }));
  const eyeStyle = useAnimatedStyle(() => ({ opacity: eyelid.value }));
  const openEyeStyle = useAnimatedStyle(() => ({ opacity: 1 - eyelid.value }));
  const joints = vectorJoints[index];
  return (
    <View pointerEvents="none" style={{ width: size, height: size, overflow: 'visible' }}>
      <Animated.View style={[{ width: size, height: size, overflow: 'visible', transformOrigin: ['50%', '68%', 0] }, bodyStyle]}>
        <Animated.View style={[StyleSheet.absoluteFill, {
          transformOrigin: [joints.left[0] * size / 1000, joints.left[1] * size / 1000, 0],
        }, leftStyle]}>
          <VectorArm index={index} side="left" size={size}/>
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, {
          transformOrigin: [joints.right[0] * size / 1000, joints.right[1] * size / 1000, 0],
        }, rightStyle]}>
          <VectorArm index={index} side="right" size={size}/>
        </Animated.View>
        {/* A complete torso always covers the shoulder joints. It is never
            clipped by the arm shapes, so there can be no transparent holes. */}
        <View style={StyleSheet.absoluteFill}><VectorCoinBody index={index} size={size}/></View>
        <Animated.View style={[StyleSheet.absoluteFill, openEyeStyle]}>
          <VectorEyes index={index} size={size} thinking={motion === 'thinking'}/>
        </Animated.View>
        {staticPose.blink && <Animated.View style={[StyleSheet.absoluteFill, eyeStyle]}>
          <VectorEyes index={index} size={size} thinking={motion === 'thinking'} closed/>
        </Animated.View>}
        <View style={StyleSheet.absoluteFill}>
          <VectorMouth index={index} size={size} motion={motion} opening={pose.opening}/>
        </View>
      </Animated.View>
    </View>
  );
}
