import React, { memo, useEffect, useState } from 'react';
import { AppState, Image, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue,
  withRepeat, withSequence, withTiming, withDelay,
} from 'react-native-reanimated';
import Svg, { ClipPath, Defs, Ellipse, Image as SvgImage, LinearGradient, Path, Stop } from 'react-native-svg';
import { useAccessibilityPreferences } from '../../providers/AccessibilityPreferences';
import { assistants, VoicePersona } from '../../services/assistant';
import { mascotFaces } from '../../services/mascotMotion';
import { MASCOT_RIGS, rigPose } from '../../services/mascotRig';

const PORTRAITS = require('../../assets/assistants.png');

type Props = { persona: VoicePersona; size: number; motion?: string; level?: number };

// All three layers reference the same bundled original sprite. Masks only isolate
// the original silhouette; no video, additional bitmap set, or new native module.
const SpritePart = memo(({ index, size, clip, inverse = false }: {
  index: number; size: number; clip: string; inverse?: boolean;
}) => (
  <Svg width={size} height={size} viewBox="0 0 1000 1000">
    <Defs><ClipPath id="part"><Path d={clip} clipRule={inverse ? 'evenodd' : 'nonzero'} fillRule={inverse ? 'evenodd' : 'nonzero'}/></ClipPath></Defs>
    <SvgImage href={PORTRAITS} x={-index * 1000} y={0} width={3000} height={1000}
      preserveAspectRatio="none" clipPath="url(#part)" clipRule={inverse ? 'evenodd' : 'nonzero'}/>
  </Svg>
));

const Face = memo(({ index, size, motion, opening, reduced }: {
  index: number; size: number; motion: string; opening: number; reduced: boolean;
}) => {
  const rig = MASCOT_RIGS[index];
  const eyes = mascotFaces[index];
  const [x, y] = rig.mouthCenter;
  const width = rig.mouthWidth;
  const height = rig.mouthHeight;
  // The original expressive open smile is only used during strong speech.
  // For the rest of the call replace it with a closed or smaller mouth pose.
  const originalWide = motion === 'speaking' && opening >= .82 && !reduced;
  const speakingOpen = motion === 'speaking' && opening > .06;
  const smile = motion === 'thinking' ? 9 : motion === 'muted' ? 5 : motion === 'listening' ? 18 : 28;
  const mouthW = width * (.54 + opening * .32);
  const mouthH = height * Math.max(.12, opening);
  return (
    <Svg style={StyleSheet.absoluteFill} width={size} height={size} viewBox="0 0 1000 1000">
      <Defs><LinearGradient id="skin" x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={rig.mouthTop}/><Stop offset="1" stopColor={rig.mouthBottom}/>
      </LinearGradient>
      <LinearGradient id="thinkEye" x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={rig.eyeTop}/><Stop offset="1" stopColor={rig.eyeBottom}/>
      </LinearGradient></Defs>
      {motion === 'thinking' && eyes.eyes.map(([ex,ey], i) => <React.Fragment key={i}>
        <Ellipse cx={ex*1000} cy={ey*1000} rx={eyes.eyeRx*1000} ry={eyes.eyeRy*1000} fill="url(#thinkEye)"/>
        <Ellipse cx={(ex+.008)*1000} cy={(ey-.011)*1000} rx={eyes.eyeRx*760} ry={eyes.eyeRy*770} fill="#362314"/>
        <Ellipse cx={(ex+.018)*1000} cy={(ey-.032)*1000} rx={eyes.eyeRx*230} ry={eyes.eyeRy*220} fill="#fff4d5"/>
      </React.Fragment>)}
      {!originalWide && <>
        <Path d={rig.mouthMask} fill="url(#skin)"/>
        {speakingOpen ? <>
          <Path d={`M ${x-mouthW} ${y-mouthH*.30} Q ${x} ${y-mouthH} ${x+mouthW} ${y-mouthH*.30}
            Q ${x+mouthW*.84} ${y+mouthH} ${x} ${y+mouthH} Q ${x-mouthW*.84} ${y+mouthH} ${x-mouthW} ${y-mouthH*.30} Z`}
            fill="#47210d"/>
          {opening > .35 && <Ellipse cx={x} cy={y+mouthH*.48} rx={mouthW*.49} ry={mouthH*.30} fill="#ef7764"/>}
        </> : <Path d={`M ${x-width*.65} ${y-2} Q ${x} ${y+smile} ${x+width*.65} ${y-2}`}
          stroke="#55300e" strokeWidth={9} strokeLinecap="round" fill="none"/>}
      </>}
    </Svg>
  );
});

const Eyelids = memo(({ index, size }: { index: number; size: number }) => {
  const face = mascotFaces[index];
  const rig = MASCOT_RIGS[index];
  return (
    <Svg width={size} height={size} viewBox="0 0 1000 1000">
      <Defs><LinearGradient id="eyeSkin" x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={rig.eyeTop}/><Stop offset="1" stopColor={rig.eyeBottom}/>
      </LinearGradient></Defs>
      {face.eyes.map(([x,y], i) => <React.Fragment key={i}>
        <Ellipse cx={x*1000} cy={y*1000} rx={face.eyeRx*1000} ry={face.eyeRy*1000} fill="url(#eyeSkin)"/>
        <Path d={`M ${(x-face.eyeRx*.78)*1000} ${y*1000} Q ${x*1000} ${(y+.036)*1000} ${(x+face.eyeRx*.78)*1000} ${y*1000}`}
          stroke="#3a240e" strokeWidth={9} strokeLinecap="round" fill="none"/>
      </React.Fragment>)}
    </Svg>
  );
});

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
  const articulated = size >= 100 && motion !== 'still';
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

  // Static portraits remain full fidelity in the tiny assistant selector.
  if (motion === 'still') return <View pointerEvents="none" style={{ width: size, height: size, overflow: 'hidden' }}>
    <Image source={PORTRAITS} resizeMode="stretch" style={{ width: size * 3, height: size, left: -index * size }}/>
  </View>;

  const bodyClip = 'M0 0 H1000 V1000 H0 Z ' + rig.left.clip + ' ' + rig.right.clip;
  return (
    <View pointerEvents="none" style={{ width: size, height: size, overflow: 'visible' }}>
      <Animated.View style={[{ width: size, height: size, overflow: 'visible', transformOrigin: ['50%', '68%', 0] }, bodyStyle]}>
        {articulated ? <>
          <Animated.View style={[StyleSheet.absoluteFill, {
            transformOrigin: [rig.left.pivot[0] * size / 1000, rig.left.pivot[1] * size / 1000, 0],
          }, leftStyle]}>
            <SpritePart index={index} size={size} clip={rig.left.clip}/>
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, {
            transformOrigin: [rig.right.pivot[0] * size / 1000, rig.right.pivot[1] * size / 1000, 0],
          }, rightStyle]}>
            <SpritePart index={index} size={size} clip={rig.right.clip}/>
          </Animated.View>
          <View style={StyleSheet.absoluteFill}><SpritePart index={index} size={size} clip={bodyClip} inverse/></View>
        </> : (
          <View style={{ width: size, height: size, overflow: 'hidden' }}>
            <Image source={PORTRAITS} resizeMode="stretch" style={{ width: size * 3, height: size, left: -index * size }}/>
          </View>
        )}
        <Face index={index} size={size} motion={motion} opening={pose.opening} reduced={reduced}/>
        {staticPose.blink && <Animated.View style={[StyleSheet.absoluteFill, eyeStyle]}>
          <Eyelids index={index} size={size}/>
        </Animated.View>}
      </Animated.View>
    </View>
  );
}
