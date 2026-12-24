// Voice and keyboard turns share the same conversation, stream and cancellation path.
let currentVoice;
const voicePersona = () => byId('voice-persona').value;

function syncVoiceUI() {
  const v = currentVoice;
  byId('voice-strip').hidden = !v;
  byId('start-voice').setAttribute('aria-pressed', String(!!v));
  byId('start-voice').querySelector('span').textContent = v ? 'End' : 'Voice';
  byId('skip-voice').hidden = !voiceRequest;
  byId('ai-autopilot-toggle').disabled = !!v;
  if (!v) return;
  byId('mute-voice').textContent = v.muted ? 'Unmute' : 'Mute';
  byId('quiet-voice').setAttribute('aria-pressed', String(v.quiet));
  byId('voice-status').textContent = !v.input
    ? 'Connecting…'
    : v.typing
      ? 'Mic paused while typing'
      : v.muted
        ? 'Microphone muted'
        : v.transcribing
          ? 'Transcribing…'
          : chatRequest
            ? 'Thinking…'
            : replyAudio
              ? 'Speaking · interrupt anytime'
              : voiceRequest
                ? 'Preparing voice…'
                : v.heard
                  ? 'Hearing you…'
                  : v.silence > 8
                    ? 'No sound · check your mic'
                    : 'Listening · hands-free';
}

function clearUtterance(v) {
  v.clips = [];
  v.duration = v.heard = v.pause = v.silence = 0;
  v.nextCaption = 1.65;
  v.interrupting = null;
  v.preview?.abort();
  v.preview = null;
  byId('voice-caption').textContent = '';
  byId('voice-level').value = 0;
}
function endConversationAudio() {
  const v = currentVoice;
  currentVoice = null;
  if (v) {
    clearUtterance(v);
    v.final?.abort();
    v.input?.disconnect();
    v.processor?.disconnect();
    if (v.processor?.port) v.processor.port.close();
    v.stream?.getTracks().forEach((track) => track.stop());
    void v.context?.close().catch(() => {});
  }
  stopVoiceReply();
}
function pauseMicrophone() {
  const v = currentVoice;
  if (!v) return;
  clearUtterance(v);
  v.final?.abort();
  v.stream?.getAudioTracks().forEach((track) => {
    track.enabled = !v.typing && !v.muted;
  });
  syncVoiceUI();
}
async function startVoice() {
  if (currentVoice) return endConversationAudio();
  if (state.isMasked) return showToast('Show amounts before starting voice.', 'error');
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    return showToast('Voice needs microphone support in a secure browser. You can still type here.', 'error');
  }
  stopVoiceReply();
  const v = (currentVoice = {
    quiet: false,
    muted: false,
    noise: 0.001,
    typing: !!byId('ai-chat-input').value,
  });
  byId('ai-autopilot-toggle').checked = false;
  byId('ai-autospeak-toggle').checked = false;
  clearUtterance(v);
  syncVoiceUI();
  try {
    const ctx = (v.context = new AudioContext());
    await ctx.resume();
    if (v !== currentVoice) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    if (v !== currentVoice) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    v.stream = stream;
    stream.getAudioTracks()[0].onended = () => {
      if (currentVoice === v) endConversationAudio();
    };
    const input = (v.input = ctx.createMediaStreamSource(stream));
    if (ctx.audioWorklet) {
      await ctx.audioWorklet.addModule('voice-capture.js?v=2.2.0');
      if (v !== currentVoice) return;
      v.processor = new AudioWorkletNode(ctx, 'cedismart-voice');
      v.processor.port.onmessage = (e) => processVoiceBlock(v, e.data);
    } else {
      v.processor = ctx.createScriptProcessor(4096, 1, 1);
      v.processor.onaudioprocess = (e) => processVoiceBlock(v, e.inputBuffer.getChannelData(0));
    }
    input.connect(v.processor);
    v.processor.connect(ctx.destination);
    pauseMicrophone();
  } catch (error) {
    if (v !== currentVoice) return;
    endConversationAudio();
    showToast(
      error.name === 'NotAllowedError'
        ? 'Allow microphone access to use voice.'
        : 'Microphone unavailable. You can still type here.',
      'error',
    );
  }
}

function pcmClip(clips) {
  const count = clips.reduce((n, clip) => n + clip.length, 0);
  const data = new DataView(new ArrayBuffer(44 + 2 * count));
  const label = (offset, s) => [...s].forEach((c, i) => data.setUint8(offset + i, c.charCodeAt(0)));
  label(0, 'RIFF');
  data.setUint32(4, 36 + 2 * count, true);
  label(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, 16000, true);
  data.setUint32(28, 32000, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  label(36, 'data');
  data.setUint32(40, 2 * count, true);
  let offset = 44;
  for (const clip of clips)
    for (const sample of clip) {
      data.setInt16(offset, Math.max(-1, Math.min(1, sample)) * 32767, true);
      offset += 2;
    }
  let binary = '';
  const bytes = new Uint8Array(data.buffer);
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(binary);
}

function processVoiceBlock(v, samples) {
  if (v !== currentVoice || v.typing || v.muted || v.transcribing || chatRequest) return;
  const ratio = v.context.sampleRate / 16000;
  const clip = new Float32Array(Math.round(samples.length / ratio));
  let energy = 0;
  for (let i = 0; i < clip.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    clip[i] = sum / (end - start);
    energy += clip[i] * clip[i];
  }
  const seconds = clip.length / 16000;
  const rms = Math.sqrt(energy / clip.length);
  byId('voice-level').value = Math.min(1, rms * 11);
  const speech = rms > Math.max(replyAudio ? 0.018 : 0.005, v.noise * 2.8);
  const previousQuiet = v.silence;
  v.silence = rms < 0.0001 ? v.silence + seconds : 0;
  if (previousQuiet > 8 !== v.silence > 8) syncVoiceUI();
  v.clips.push(clip);
  v.duration += seconds;
  if (speech) {
    v.pause = 0;
    if (!v.heard && voiceRequest) v.interrupting = state.aiMessages.at(-1)?.content || '';
    v.heard += seconds;
    if (v.heard === seconds) syncVoiceUI();
  } else if (!v.heard) {
    v.noise = v.noise * 0.94 + Math.min(0.01, rms) * 0.06;
    while (v.duration > 0.32 && v.clips.length > 1) v.duration -= v.clips.shift().length / 16000;
  } else v.pause += seconds;
  if (!v.heard) return;
  if (v.pause >= 0.62 || v.duration >= 28) {
    if (v.heard >= 0.125) void transcribe(v, true);
    else {
      clearUtterance(v);
      syncVoiceUI();
    }
  } else if (v.duration >= v.nextCaption && v.duration < 7.8 && !v.preview && !v.pause) {
    v.nextCaption = v.duration + 2;
    void transcribe(v, false);
  }
}

function interruption(transcript, reply) {
  const words = (s) => s.toLowerCase().match(/[\p{L}\d]+/gu) || [];
  const spoken = words(transcript);
  if (!spoken.length) return false;
  if (spoken.length <= 3 && spoken.some((word) => ['stop', 'pause', 'wait', 'quiet'].includes(word)))
    return 'stop';
  const previous = new Set(words(reply));
  return spoken.filter((word) => !previous.has(word)).length >= Math.min(2, spoken.length);
}

async function transcribe(v, final) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), final ? 30000 : 5000);
  const audio_base64 = pcmClip(v.clips);
  const long = v.duration > 7.99;
  const interrupting = v.interrupting;
  if (final) {
    v.transcribing = true;
    clearUtterance(v);
    v.final = controller;
    syncVoiceUI();
  } else v.preview = controller;
  try {
    const data = await apiFetch(long ? '/support/voice' : '/support/voice/captions', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify(
        long
          ? {
              audio_base64,
              audio_mime_type: 'audio/wav',
              synthesize_audio: false,
              language: state.aiLanguage,
              auto_pilot: false,
            }
          : { audio_base64 },
      ),
    });
    if (currentVoice !== v || controller.signal.aborted || v.muted || v.typing || chatRequest) return;
    const text = data.transcript?.trim();
    if (!text) return;
    if (interrupting !== null) {
      const distinct = interruption(text, interrupting);
      if (!distinct) return;
      stopVoiceReply();
      if (distinct === 'stop') {
        clearUtterance(v);
        return;
      }
    }
    if (!final) {
      byId('voice-caption').textContent = text;
      return;
    }
    void handleAiChatSubmit(null, text);
  } catch {
    if (final && currentVoice === v && !v.muted && !v.typing) {
      showToast('Couldn’t hear that turn. Check your connection and try again.', 'error');
    }
  } finally {
    clearTimeout(timeout);
    if (final) {
      v.transcribing = false;
      v.final = null;
    } else if (controller === v.preview) v.preview = null;
    if (v === currentVoice) syncVoiceUI();
  }
}

byId('start-voice').onclick = startVoice;
byId('skip-voice').onclick = stopVoiceReply;
byId('mute-voice').onclick = () => {
  currentVoice.muted = !currentVoice.muted;
  pauseMicrophone();
};
byId('quiet-voice').onclick = () => {
  currentVoice.quiet = !currentVoice.quiet;
  if (currentVoice.quiet) stopVoiceReply();
  syncVoiceUI();
};
const chatInput = byId('ai-chat-input');
chatInput.addEventListener('focus', () => {
  if (currentVoice) {
    currentVoice.typing = true;
    pauseMicrophone();
    stopVoiceReply();
  }
});
chatInput.addEventListener('blur', () => {
  if (currentVoice) {
    currentVoice.typing = !!chatInput.value;
    pauseMicrophone();
  }
});
window.addEventListener('pagehide', endConversationAudio);

// Some mobile browsers resize only the visual viewport when their keyboard opens.
function alignComposer() {
  if (document.activeElement !== chatInput || window.innerWidth > 900) return;
  const viewport = window.visualViewport;
  const height = viewport?.height || window.innerHeight;
  document.documentElement.style.setProperty('--chat-viewport', height + 'px');
  requestAnimationFrame(() => {
    if (document.activeElement !== chatInput) return;
    const bottom = byId('ai-chat-form').getBoundingClientRect().bottom;
    const overlap = bottom - (height + (viewport?.offsetTop || 0)) + 6;
    if (overlap > 0) window.scrollBy({ top: overlap, behavior: 'instant' });
  });
}
window.visualViewport?.addEventListener('resize', alignComposer);
chatInput.addEventListener('focus', alignComposer);
chatInput.addEventListener('blur', () => document.documentElement.style.removeProperty('--chat-viewport'));
