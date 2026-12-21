// These cover the server's bounded provider attempts plus upload/network overhead.
export const VOICE_RECOGNITION_TIMEOUT_MS = 35000;
export const VOICE_SYNTHESIS_TIMEOUT_MS = 30000;

export class SpeechDetector {
  private lastTime = 0;
  private lastSpeechAt = 0;
  private firstSpeechAt = 0;
  private speechPeak = -160;
  private recentVoicedMs = 0;
  private noiseFloor: number | null = null;
  private lastMeterAt = 0;
  private detected = false;
  private peak = -160;
  private history: { time: number; level: number; duration: number }[] = [];

  update(time: number, metering?: number) {
    const elapsed = Math.max(0, Math.min(200, time - this.lastTime));
    this.lastTime = time;
    const hasMeter = typeof metering === 'number' && Number.isFinite(metering);
    let level = 0;
    let shouldSend = false;
    if (hasMeter && elapsed > 0) {
      this.lastMeterAt = time;
      this.peak = Math.max(this.peak, metering);
      // Android can start with zero-filled buffers. Treating those as room noise
      // pins the floor below the actual room and prevents any end-of-speech pause.
      if (this.history.length || metering > -100) {
        this.history.push({ time, level: metering, duration: elapsed });
      }
      this.history = this.history.filter((sample) => time - sample.time <= 2000);
      if (time >= 300 && this.history.length >= 3) {
        if (!this.detected) {
          const levels = this.history.map((sample) => sample.level).sort((a, b) => a - b);
          this.noiseFloor = Math.max(-100, levels[Math.floor((levels.length - 1) * 0.2)]);
        }
        // Allow a short, quiet greeting over a steady room tone.
        const onset = Math.max(-72, (this.noiseFloor ?? -70) + 6);
        if (!this.detected) {
          // Keep the opening syllables: speech may begin before room calibration finishes.
          let voicedMs = 0;
          let previousTime = 0;
          let voicedFrames = 0;
          let runPeak = -160;
          for (const sample of this.history) {
            if (sample.time - previousTime > 250 || sample.level <= onset) {
              voicedMs = voicedFrames = 0;
              runPeak = -160;
            }
            if (sample.level > onset) {
              runPeak = Math.max(runPeak, sample.level);
              voicedMs += sample.duration;
              voicedFrames++;
            }
            // A quick "hi" can have just 80–120 ms of voiced sound. Require
            // several short frames or two longer readings to reject single clicks.
            if (voicedMs >= 80 && voicedFrames >= 2) {
              if (!this.detected) this.firstSpeechAt = sample.time - voicedMs;
              this.speechPeak = Math.max(this.speechPeak, runPeak);
              this.detected = true;
              this.lastSpeechAt = sample.time;
            }
            previousTime = sample.time;
          }
        }
        if (this.detected) {
          // A phone can raise microphone gain when speech ends. A once-quiet room
          // must not keep resetting the pause timer. Decay the peak for softer words.
          const threshold = Math.max(onset - 2, this.speechPeak - 18);
          if (metering > threshold && metering < this.speechPeak - 9) {
            const tail = this.history.filter(frame => time - frame.time < 360);
            const levels = tail.map(frame => frame.level);
            if (time - tail[0].time >= 280 && Math.max(...levels) - Math.min(...levels) < 4) {
              this.noiseFloor = Math.max(...levels);
              this.lastSpeechAt = Math.min(this.lastSpeechAt, tail[0].time);
            }
          }
          if (metering > Math.max(threshold, (this.noiseFloor ?? -70) + 4)) {
            this.recentVoicedMs += elapsed;
            if (this.recentVoicedMs >= 40) {
              this.lastSpeechAt = time;
              this.speechPeak = Math.max(metering, this.speechPeak - elapsed * 0.006);
            }
          } else {
            this.recentVoicedMs = 0;
            const pauseMs = this.lastSpeechAt - this.firstSpeechAt <= 440 ? 560 : 800;
            shouldSend = time - this.lastSpeechAt >= pauseMs;
          }
        }
      }
      level = Math.max(0, Math.min(1, (metering - (this.noiseFloor ?? -70)) / 35));
    } else if (!hasMeter && this.detected) {
      // Missing readings are not evidence of a pause.
      this.lastSpeechAt = time;
    }
    return {
      level,
      hasSpeech: this.detected,
      firstSpeechAt: this.firstSpeechAt,
      lastSpeechAt: this.lastSpeechAt,
      // Bound a very long utterance even when it started before calibration.
      shouldSend: shouldSend || (time >= 45000 && (this.detected || this.peak > -68)),
      timedOut: !this.detected && time >= 30000,
      meteringUnavailable: time - this.lastMeterAt >= 1500,
    };
  }
}

export function recognitionError(data: { error_code?: string; transcript?: string }): string | null {
  // Understand old deployments too, until the server update has been deployed.
  if (data.error_code || data.transcript?.trim() === 'Voice note received') {
    return 'Speech recognition is unavailable right now. Retry your recording, or type your message.';
  }
  return null;
}

export function isGreeting(transcript: string) {
  return /^(?:hi|hey|hello)(?: there| (?:cedismart|akosua|kwame|esi))?[.!?, ]*$/i.test(transcript.trim());
}

export function isPlaybackControl(transcript: string) {
  return /^(?:(?:please|hey) )?(?:stop|wait|pause|hold on|cancel|enough)(?: please)?[.!?, ]*$/i.test(transcript.trim());
}
