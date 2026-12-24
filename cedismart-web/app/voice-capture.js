// Accumulate roughly 80 ms at a time. No microphone sound is routed to the output.
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(Math.round(sampleRate * 0.08));
    this.used = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel)
      for (const sample of channel) {
        this.block[this.used++] = sample;
        if (this.used === this.block.length) {
          this.port.postMessage(this.block);
          this.used = 0;
        }
      }
    return true;
  }
}
registerProcessor('cedismart-voice', VoiceCapture);
