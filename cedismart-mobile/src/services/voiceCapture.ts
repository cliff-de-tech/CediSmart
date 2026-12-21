import { SpeechDetector } from './voiceSession';

type MicrophoneBuffer = { data: ArrayBuffer; sampleRate: number; channels: number };

/** Captures actual microphone PCM, preserving speech before the detector recognises its onset. */
export class VoiceCapture {
  private detector = new SpeechDetector();
  private chunks: Float32Array[] = [];
  private samples = 0;
  private sampleRate = 0;
  private retainedSamples = 0;
  private frameSamples = 0;
  private frameEnergy = 0;
  private lastSignal = 0;
  private speechStart: number | null = null;
  private detection = this.detector.update(0);

  get hasSignal() {
    return this.lastSignal > 0 && this.samples - this.lastSignal < this.retainedSamples;
  }

  append(buffer: MicrophoneBuffer) {
    if (!Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0 ||
        !Number.isInteger(buffer.channels) || buffer.channels < 1 || buffer.data.byteLength % 4 !== 0) {
      throw new Error('Invalid microphone format');
    }
    if (this.sampleRate && this.sampleRate !== buffer.sampleRate) {
      throw new Error('Microphone format changed during speech');
    }
    this.sampleRate = buffer.sampleRate;
    const input = new Float32Array(buffer.data);
    const mono = new Float32Array(Math.floor(input.length / buffer.channels));
    // Measure 20 ms frames independently of Expo's device-specific buffer sizes.
    const window = Math.max(1, Math.round(this.sampleRate * 0.02));
    for (let frame = 0; frame < mono.length; frame++) {
      let value = 0;
      for (let channel = 0; channel < buffer.channels; channel++) {
        value += input[frame * buffer.channels + channel];
      }
      value = Math.max(-1, Math.min(1, value / buffer.channels));
      if (!Number.isFinite(value)) throw new Error('Invalid microphone samples');
      mono[frame] = value;
      this.frameEnergy += value * value;
      if (++this.frameSamples === window) {
        const end = this.samples + frame + 1;
        const power = this.frameEnergy / window;
        if (power > 1e-10) this.lastSignal = end;
        this.detection = this.detector.update(end * 1000 / this.sampleRate,
          power > 0 ? 10 * Math.log10(power) : -160);
        this.frameSamples = this.frameEnergy = 0;
      }
    }
    if (this.detection.hasSpeech && this.speechStart === null) {
      // Preserve pre-roll for words spoken before the detector calibrated.
      this.speechStart = Math.max(0, Math.round((this.detection.firstSpeechAt / 1000 - 0.32) * this.sampleRate));
    }
    this.chunks.push(mono);
    this.samples += mono.length;
    const durationMillis = this.samples / this.sampleRate * 1000;
    this.retainedSamples += mono.length;
    // Only keep enough pre-roll to include the detector's entire lookback.
    if (!this.detection.hasSpeech) this.keepRecent(2.3);
    return { ...this.detection, durationMillis, noSignal: !this.lastSignal && durationMillis >= 8000 };
  }

  // Drop earlier playback before retaining a possible interruption.
  keepRecent(seconds: number) {
    while (this.chunks.length && this.retainedSamples - this.chunks[0].length >= this.sampleRate * seconds) {
      this.retainedSamples -= this.chunks.shift()!.length;
    }
  }

  /** Omit long leading silence and part of the confirmed pause from uploads. */
  turnAudio() {
    const leading = this.speechStart === null ? this.retainedSamples : this.samples - this.speechStart;
    return this.toWavBase64(leading / this.sampleRate, this.detection.shouldSend && this.samples / this.sampleRate < 45 ? 0.28 : 0);
  }

  /** Uses the device's actual rate, never a hard-coded codec label or rate. */
  toWavBase64(maxSeconds?: number, trimEndSeconds = 0): string {
    if (!this.retainedSamples || !this.sampleRate) throw new Error('No microphone audio received');
    const window = maxSeconds ? Math.min(this.retainedSamples, Math.round(maxSeconds * this.sampleRate)) : this.retainedSamples;
    const count = Math.max(1, window - Math.round(trimEndSeconds * this.sampleRate));
    const bytes = new Uint8Array(44 + count * 2);
    const view = new DataView(bytes.buffer);
    const text = (offset: number, value: string) => {
      for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);
    };
    text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE');
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, this.sampleRate, true);
    view.setUint32(28, this.sampleRate * 2, true); view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, count * 2, true);
    let offset = 44;
    let skip = this.retainedSamples - window;
    for (const chunk of this.chunks) {
      if (skip >= chunk.length) { skip -= chunk.length; continue; }
      if (offset === bytes.length) break;
      for (const sample of chunk.subarray(skip, skip + (bytes.length - offset) / 2)) {
        view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
        offset += 2;
      }
      skip = 0;
    }
    // Avoid spreading an entire recording onto the JS call stack.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const encoded: string[] = [];
    for (let i = 0; i < bytes.length; i += 3) {
      const value = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      encoded.push(alphabet[(value >>> 18) & 63] + alphabet[(value >>> 12) & 63] +
        (i + 1 < bytes.length ? alphabet[(value >>> 6) & 63] : '=') +
        (i + 2 < bytes.length ? alphabet[value & 63] : '='));
    }
    return encoded.join('');
  }
}
