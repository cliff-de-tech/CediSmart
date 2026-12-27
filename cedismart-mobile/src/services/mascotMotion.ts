// Normalized to the original three portrait tiles. No new assets or native dependency.
export const mascotFaces = [
  { eyes: [[.485, .411], [.692, .415]], eyeRx: .048, eyeRy: .064, mouth: [.589, .521], mouthRx: .068, mouthRy: .046, gold: '#fbb52a', tempo: 1.0, tilt: 5 },
  { eyes: [[.440, .353], [.634, .355]], eyeRx: .042, eyeRy: .057, mouth: [.543, .479], mouthRx: .087, mouthRy: .058, gold: '#f9b72b', tempo: 1.22, tilt: 4 },
  { eyes: [[.446, .388], [.650, .378]], eyeRx: .048, eyeRy: .066, mouth: [.556, .501], mouthRx: .075, mouthRy: .054, gold: '#f8b62e', tempo: .82, tilt: 7 },
] as const;

export const unitLevel = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

export function mascotMotion(motion: string, level: number, reduced: boolean, index: number) {
  const face = mascotFaces[index] || mascotFaces[0];
  const intensity = unitLevel(level);
  const mode = reduced ? 'still' : motion;
  switch (mode) {
    case 'listening':
      return { travel: .032 + intensity * .016, tilt: face.tilt, duration: 950 * face.tempo, scale: 1 + .045 * intensity, mouth: 0, blink: true };
    case 'thinking':
      return { travel: .020, tilt: -face.tilt, duration: 700 * face.tempo, scale: .98, mouth: 0, blink: true };
    case 'speaking':
      return { travel: .030, tilt: face.tilt * .65, duration: 500 * face.tempo, scale: 1 + .035 * intensity, mouth: .20 + intensity * .80, blink: true };
    case 'idle':
      return { travel: .013, tilt: face.tilt * .4, duration: 1750 * face.tempo, scale: 1, mouth: 0, blink: true };
    default:
      return { travel: 0, tilt: 0, duration: 1600, scale: 1, mouth: 0, blink: false };
  }
}

// Native audio sample frames are normalized PCM; never sample the microphone for playback motion.
export function playbackLevel(channels: ReadonlyArray<{ frames: ReadonlyArray<number> }>): number {
  let sum = 0, count = 0;
  for (const { frames } of channels) {
    // Cap work per event to keep older phones responsive.
    const step = Math.max(1, Math.ceil(frames.length / 512));
    for (let i = 0; i < frames.length; i += step) {
      const sample = frames[i];
      if (!Number.isFinite(sample)) continue;
      sum += sample * sample;
      count++;
    }
  }
  return count ? unitLevel(Math.sqrt(sum / count) * 3.6) : 0;
}
