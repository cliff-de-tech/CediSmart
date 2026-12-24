// Run with node --test tests/web-companion.test.cjs. No live account or microphone required.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function companion() {
  const nodes = new Map();
  const document = {
    getElementById(id) {
      if (!nodes.has(id))
        nodes.set(id, {
          addEventListener() {},
          setAttribute() {},
          querySelector() {
            return this;
          },
          classList: { remove() {} },
        });
      return nodes.get(id);
    },
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const context = vm.createContext({
    document,
    window: { addEventListener() {} },
    state: { aiMessages: [] },
    stopVoiceReply() {},
    voiceRequest: null,
    replyAudio: null,
    chatRequest: null,
    btoa,
    TextDecoder,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  for (const file of ['companion.js', 'voice.js']) {
    vm.runInContext(readFileSync(join(__dirname, '../cedismart-web/app', file), 'utf8'), context);
  }
  return context;
}

test('web voice emits a mono 16 kHz PCM WAV and suppresses speaker echo', () => {
  const app = companion();
  const wav = Buffer.from(app.pcmClip([new Float32Array(1600).fill(0.5)]), 'base64');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 3200);
  assert.equal(app.interruption('Try a budget', 'Try a budget.'), false);
  assert.equal(app.interruption('Stop.', 'Try a budget.'), 'stop');
  assert.equal(app.interruption('What about food?', 'Try a budget.'), true);
});

test('quiet, isolated clicks and mute never submit a turn, speech and a pause submit once', async () => {
  const app = companion();
  let calls = 0,
    sent = [];
  app.apiFetch = async () => {
    calls++;
    return { transcript: 'Hi' };
  };
  app.handleAiChatSubmit = (_, spoken) => sent.push(spoken);
  const v = vm.runInContext('currentVoice = {input:{},context:{sampleRate:48000}, noise:0.001}', app);
  app.clearUtterance(v);
  const pcm = (count, level) => {
    for (let i = 0; i < count; i++) app.processVoiceBlock(v, new Float32Array(3840).fill(level));
  };
  pcm(12, 0.001);
  pcm(1, 0.06);
  pcm(10, 0.001);
  v.muted = true;
  pcm(5, 0.04);
  pcm(10, 0);
  assert.equal(calls, 0);
  v.muted = false;
  pcm(3, 0.06);
  pcm(6, 0.001);
  assert.equal(calls, 0);
  pcm(10, 0.001);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.deepEqual(sent, ['Hi']);
});

test('streaming handles split characters, masks the preview and only accepts a final reply', async () => {
  const app = companion();
  app.state.isMasked = true;
  const bubble = app.document.getElementById('ai-typing-indicator');
  const data = Buffer.from('{"delta":"Paid ₵12.50 [ACTION:OPEN]"}\n{"response":"Paid ₵12.50"}\n');
  app.apiFetch = async () =>
    new Response(
      new ReadableStream({
        start(c) {
          const split = data.indexOf('₵') + 1;
          c.enqueue(data.subarray(0, split));
          c.enqueue(data.subarray(split));
          c.close();
        },
      }),
    );
  const result = await app.streamAnswer({}, new AbortController());
  assert.equal(result.response, 'Paid ₵12.50');
  assert.doesNotMatch(bubble.textContent, /12|ACTION|�/);
  assert.match(bubble.textContent, /••••/);
});

test('a web deletion replaces queued text and is scoped to the signed-in owner', () => {
  const app = companion();
  const values = {};
  app.localStorage = { setItem: (key, value) => (values[key] = value) };
  vm.runInContext("session = {owner:'A',key:'chat-edits-A',pending:{},fetch:{}}", app);
  app.editThread('test', { messages: [{ content: 'private' }] });
  app.editThread('test', { deleted: true });
  assert.deepEqual(JSON.parse(values['chat-edits-A']), { test: { deleted: true } });
});
