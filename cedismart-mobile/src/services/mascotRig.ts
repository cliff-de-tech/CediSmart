import { mascotFaces, unitLevel } from './mascotMotion';

// Each character has its own gesture cadence and comfortable range. All
// arm joints start underneath the complete coin silhouette, not a raster cut.
export const MASCOT_RIGS = [
  { blinkTempo: 1, gesture: [1, 1] },
  { blinkTempo: 1.2, gesture: [.6, .58] },
  { blinkTempo: .84, gesture: [1.18, .8] },
] as const;

export function rigPose(motion: string, level: number, reduced: boolean, index: number) {
  const rig = MASCOT_RIGS[index] || MASCOT_RIGS[0];
  const intensity = unitLevel(level);
  const [l, r] = rig.gesture;
  const tempo = mascotFaces[index]?.tempo ?? 1;
  // Each state has a real resting pose, even if continuous animation is disabled.
  const pose = motion === 'speaking' ? { left: 9*l, right: -10*r, leftSwing: 16*l, rightSwing: 13*r, lean: -1, nod: 4, lift: 15, cycle: 560 }
    : motion === 'thinking' ? { left: -16*l, right: -12*r, leftSwing: 5*l, rightSwing: 5*r, lean: 7, nod: 2, lift: 5, cycle: 1020 }
    : motion === 'listening' ? { left: -19*l, right: 12*r, leftSwing: 5*l, rightSwing: 6*r, lean: -5, nod: 5, lift: 8, cycle: 920 }
    : motion === 'muted' ? { left: -23*l, right: 19*r, leftSwing: 0, rightSwing: 0, lean: 0, nod: 0, lift: 0, cycle: 1700 }
    : { left: -17*l, right: 17*r, leftSwing: 6*l, rightSwing: 5*r, lean: 0, nod: 1.8, lift: 4, cycle: 1650 };
  // Reduced motion retains one distinct pose and face per state, not a stuck smile.
  const opening = motion === 'speaking' ? (reduced ? .35 : intensity < .07 ? 0 : Math.min(1, .13 + intensity * .95)) : 0;
  const energy = !reduced && motion === 'listening' ? intensity : 0;
  return {
    ...pose, cycle: Math.round(pose.cycle * tempo),
    leftSwing: reduced ? 0 : pose.leftSwing, rightSwing: reduced ? 0 : pose.rightSwing,
    nod: reduced ? 0 : pose.nod, lift: reduced ? 0 : pose.lift,
    opening, energy, blink: !reduced && motion !== 'muted',
  };
}
