const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadTS(file, mocks = {}, extraGlobals = {}) {
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports,
    require: (name) => {
      if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
      return mocks[name];
    },
    setTimeout, clearTimeout, setInterval, clearInterval, ...extraGlobals,
  }, { filename: file });
  return exports;
}

const { SpeechDetector, recognitionError } = loadTS('src/services/voiceSession.ts');

test('quiet speech is submitted only after a full pause', () => {
  const detector = new SpeechDetector();
  for (let t = 100; t <= 1200; t += 100) assert.equal(detector.update(t, -55).shouldSend, false);
  for (let t = 1300; t < 2000; t += 100) assert.equal(detector.update(t, -80).shouldSend, false);
  assert.equal(detector.update(2000, -80).shouldSend, true);
});

test('short pauses and quieter trailing syllables do not cut off a sentence', () => {
  const detector = new SpeechDetector();
  for (let t = 100; t <= 1000; t += 100) detector.update(t, -50);
  for (let t = 1100; t <= 1600; t += 100) assert.equal(detector.update(t, -80).shouldSend, false);
  for (let t = 1700; t <= 2300; t += 100) assert.equal(detector.update(t, -60).shouldSend, false);
  assert.equal(detector.update(2800, -80).shouldSend, false);
  assert.equal(detector.update(3300, -80).shouldSend, true);
});

test('silence and a single click do not send a recording', () => {
  const detector = new SpeechDetector();
  for (let t = 100; t <= 30000; t += 100) {
    const result = detector.update(t, t === 1000 ? -25 : -90);
    assert.equal(result.shouldSend, false);
    assert.equal(result.timedOut, t === 30000);
  }
});

test('missing metering is visible and never masquerades as an end of speech', () => {
  const detector = new SpeechDetector();
  detector.update(100, -45);
  detector.update(200, -45);
  for (let t = 300; t <= 3000; t += 100) assert.equal(detector.update(t).shouldSend, false);
  assert.equal(detector.update(3100, NaN).meteringUnavailable, true);
  assert.equal(detector.update(3200, -80).shouldSend, false);
});

test('continuous speech is bounded and a new detector starts cleanly', () => {
  const detector = new SpeechDetector();
  for (let t = 100; t < 45000; t += 100) assert.equal(detector.update(t, -30).shouldSend, false);
  assert.equal(detector.update(45000, -30).shouldSend, true);
  assert.equal(new SpeechDetector().update(1000, -90).shouldSend, false);
});

test('duplicate timestamps cannot promote a click into speech', () => {
  const detector = new SpeechDetector();
  detector.update(100, -30);
  detector.update(100, -30);
  assert.equal(detector.update(2000, -90).shouldSend, false);
});

test('legacy and new recognition failures are explicit; actual silence is distinct', () => {
  assert.ok(recognitionError({ transcript: 'Voice note received' }));
  assert.ok(recognitionError({ error_code: 'recognition_unavailable', transcript: '' }));
  assert.equal(recognitionError({ transcript: '' }), null);
  assert.equal(recognitionError({ transcript: 'What is my balance?' }), null);
});

function playbackHarness(write = async () => {}, sampling = false) {
  const players = [], deleted = [], timers = new Map();
  let timerId = 0, now = 0;
  const service = loadTS('src/services/voiceService.ts', {
    './mascotMotion': loadTS('src/services/mascotMotion.ts'),
    'expo-audio': { setAudioModeAsync: async () => {}, createAudioPlayer: () => {
      const player = { removed: false, isAudioSamplingSupported: sampling, samplingEnabled: false,
        play() {}, remove() { this.removed = true; },
        setAudioSamplingEnabled(enabled) { this.samplingEnabled = enabled; },
        addListener(name, callback) { if (name === 'audioSampleUpdate') this.sampleCallback = callback; else this.callback = callback; return { remove() {} }; },
        emit(status) { this.callback(status); },
        sample(channels) { this.sampleCallback?.({ channels }); },
      };
      players.push(player);
      return player;
    } },
    'expo-file-system/legacy': {
      cacheDirectory: 'cache/', EncodingType: { Base64: 'base64' },
      writeAsStringAsync: write, deleteAsync: async (file) => { deleted.push(file); },
    },
  }, {
    Date: { now: () => now },
    setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearInterval: (id) => timers.delete(id),
  }).voiceService;
  return { service, players, deleted, setTime: time => { now = time; }, tick: (time) => { now = time; [...timers.values()].forEach(fn => fn()); } };
}

test('successful neural playback finishes once and releases resources', async () => {
  const h = playbackHarness();
  let started = 0, done = 0, failed = 0;
  await h.service.speakNeural('audio', () => started++, () => done++, () => failed++);
  h.players[0].emit({ playing: true, currentTime: 0.2, duration: 1 });
  h.players[0].emit({ playing: false, currentTime: 1, duration: 1, didJustFinish: true });
  h.players[0].emit({ didJustFinish: true });
  assert.equal(started, 1); assert.equal(done, 1); assert.equal(failed, 0);
  assert.equal(h.players[0].removed, true); assert.equal(h.deleted.length, 1);
});

test('playback error is reported without importing or calling device speech', async () => {
  const h = playbackHarness(); let failed = 0;
  await h.service.speakNeural('audio', undefined, undefined, () => failed++);
  h.players[0].emit({ error: 'invalid audio' });
  assert.equal(failed, 1); assert.equal(h.players[0].removed, true);
});

test('interrupt during a pending file write never starts stale audio', async () => {
  let release; const pendingWrite = new Promise(resolve => { release = resolve; });
  const h = playbackHarness(() => pendingWrite); let done = 0;
  const speaking = h.service.speakNeural('audio', undefined, () => done++);
  await Promise.resolve(); await Promise.resolve();
  await h.service.stop(); release(); await speaking;
  assert.equal(h.players.length, 0); assert.equal(done, 0);
});

test('callbacks from interrupted audio cannot restart listening', async () => {
  const h = playbackHarness(); let done = 0;
  await h.service.speakNeural('first', undefined, () => done++);
  await h.service.stop();
  h.players[0].emit({ didJustFinish: true });
  assert.equal(done, 0);
  await h.service.speakNeural('second', undefined, () => done++);
  h.players[1].emit({ didJustFinish: true });
  assert.equal(done, 1);
});

test('audio that never starts or stalls produces a recoverable error', async () => {
  for (const started of [false, true]) {
    const h = playbackHarness(); let failed = 0;
    await h.service.speakNeural('audio', undefined, undefined, () => failed++);
    if (started) h.players[0].emit({ playing: true, currentTime: 0, duration: 10 });
    h.tick(16000);
    assert.equal(failed, 1); assert.equal(h.players[0].removed, true);
  }
});

test('room noise does not prevent automatic submission after speech', () => {
  const detector = new SpeechDetector();
  for (let t = 100; t <= 1000; t += 100) assert.equal(detector.update(t, -45).shouldSend, false);
  for (let t = 1100; t <= 2200; t += 100) detector.update(t, -24);
  let sent = false;
  for (let t = 2300; t <= 3400; t += 100) sent ||= detector.update(t, -45).shouldSend;
  assert.equal(sent, true, 'speech must send when the user pauses, even though the room is not silent');
});

const { supportHistory, voiceText, voiceProposal, resolveProposal, restoreSessions } =
  loadTS('src/services/supportUi.ts');

test('chat resumes the latest nonempty session with interrupted sends available for retry', () => {
  const messages = [{ id: 'one', role: 'user', status: 'sending', content: 'Where is my wallet?' }];
  const sessions = restoreSessions([
    { updatedAt: 100, messages: [] }, { updatedAt: 1, messages },
    { updatedAt: 5, messages },
  ]);
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].updatedAt, 5);
  assert.equal(sessions[0].messages[0].status, 'failed');
  assert.equal(messages[0].status, 'sending');
});

test('support retries omit UI messages, older failures, and previous attachment data', () => {
  const history = supportHistory([
    { id: 'default_greeting', role: 'model', content: 'Hi' },
    { id: 'old', role: 'user', content: 'My receipt', image_base64: 'private' },
    { id: 'reply', role: 'model', content: 'Thanks' },
    { id: 'skip', role: 'user', content: 'Previous', status: 'failed' },
    { id: 'err_123', role: 'model', content: 'Connection error' },
    { id: 'retry', role: 'user', content: 'Retry', status: 'failed' },
  ], 'retry');
  assert.equal(JSON.stringify(history), JSON.stringify([
    { role: 'user', content: 'My receipt' }, { role: 'model', content: 'Thanks' },
    { role: 'user', content: 'Retry' },
  ]));
  assert.equal(voiceText('**Review** [PROPOSED_TRANSACTION: {"amount":25}] [ACTION:NAV_TRANSACTIONS]'), 'Review');
});

test('voice proposals preserve income, and ambiguous wallets or categories require review', () => {
  const tx = voiceProposal({ amount: '25', type: 'income', account_type: 'mobile_money', category: 'Salary' });
  const wallets = [{ id: 'cash', name: 'Cash', account_type: 'cash' },
    { id: 'one', name: 'MTN', account_type: 'mobile_money' }];
  const categories = [{ id: 'salary', name: 'Salary', category_type: 'income' }];
  assert.equal(tx.transaction_type, 'income');
  assert.equal(resolveProposal(tx, wallets, categories).account_id, 'one');
  assert.equal(resolveProposal(tx, [...wallets, { id: 'two', name: 'Telecel', account_type: 'mobile_money' }], categories), null);
  assert.equal(resolveProposal(tx, wallets, [{ name: 'Transport', category_type: 'income' }]), null);
  assert.equal(voiceProposal({ amount: '-1', type: 'income', category: 'Salary' }), null);
  assert.equal(voiceProposal({ amount: '25', type: 'unknown', category: 'Salary' }), null);
});

const { VoiceCapture } = loadTS('src/services/voiceCapture.ts', { './voiceSession': { SpeechDetector } });

function mic(capture, ms, amplitude, rate = 16000) {
  const pcm = new Float32Array(Math.round(rate * ms / 1000));
  for (let i = 0; i < pcm.length; i++) pcm[i] = amplitude * Math.sin(2 * Math.PI * 240 * i / rate);
  return capture.append({ sampleRate: rate, channels: 1, data: pcm.buffer });
}

test('short greeting after zero-filled startup submits over room noise, even inside a single Android buffer', () => {
  for (const rate of [16000, 44100, 48000]) {
    const v = new VoiceCapture();
    for (let i = 0; i < 4; i++) mic(v, 100, 0, rate);
    for (let i = 0; i < 5; i++) assert.equal(mic(v, 100, 0.005, rate).hasSpeech, false);
    assert.equal(mic(v, 100, 0.08, rate).hasSpeech, true);
    for (let i = 0; i < 5; i++) assert.equal(mic(v, 100, 0.005, rate).shouldSend, false);
    assert.equal(mic(v, 100, 0.005, rate).shouldSend, true);
  }
});

test('a brief greeting before calibration survives uneven buffers and long leading silence is clipped', () => {
  for (const delay of [0, 5000]) {
    const v = new VoiceCapture();
    for (let i = 0; i < delay; i += 100) mic(v, 100, 0.0001);
    for (const length of [13, 44, 13, 50]) mic(v, length, 0.01);
    for (let i = 0; i < 9; i++) mic(v, 100, 0.0001);
    assert.equal(mic(v, 100, 0.0001).shouldSend, true);
    const wav = Buffer.from(v.toWavBase64(), 'base64');
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(40), wav.length - 44);
    assert.ok(wav.length < 4 * 32000);
    assert.ok(wav.readInt16LE(wav.length - 32000 - 10) !== 0);
  }
});

test('empty buffers, steady room noise and clicks are not submitted', () => {
  const v = new VoiceCapture();
  for (let i = 0; i < 79; i++) assert.equal(mic(v, 100, 0).shouldSend, false);
  assert.equal(mic(v, 100, 0).noSignal, true);
  assert.equal(v.hasSignal, false);
  for (let i = 0; i < 20; i++) assert.equal(mic(v, 100, 0.006).hasSpeech, false);
  mic(v, 12, 1);
  for (let i = 0; i < 20; i++) assert.equal(mic(v, 100, 0.006).shouldSend, false);
  assert.equal(v.hasSignal, true);
});

const { ReplyStream, weekComparison, weekRanges, privateText, isInterruption, topicFor, suggestions } =
  loadTS('src/services/liveSupport.ts');

test('partial captions have a bounded WAV window and do not trim the final recording', () => {
  const v = new VoiceCapture();
  for (let i = 0; i < 4; i++) mic(v, 100, 0.001);
  for (let i = 0; i < 85; i++) mic(v, 100, 0.2);
  const partial = Buffer.from(v.toWavBase64(1.8), 'base64');
  assert.equal(partial.readUInt32LE(40), 57600);
  assert.equal(partial.length, 57644);
  assert.equal(Buffer.from(v.toWavBase64(), 'base64').readUInt32LE(40), 284800);
});

test('playback echo is ignored, a distinct interjection stops a reply', () => {
  const answer = 'Here is your spending for the month';
  assert.equal(isInterruption('your spending for the month', answer), false);
  assert.equal(isInterruption('stop', answer), true);
  assert.equal(isInterruption('Stop', 'Tap stop to cancel'), false);
  assert.equal(isInterruption('How about food?', answer), true);
  assert.equal(isInterruption('', answer), false);
});

test('stream ignores provisional actions, handles chunk boundaries and requires final output', () => {
  const visible = [];
  const stream = new ReplyStream(text => visible.push(text));
  const raw = '{"delta":"Review \\u20b535"}\n{"delta":" [PROPOSED_TRANSACTION: {\\"amount\\":35}]"}\n{"response":"Review ₵35 [PROPOSED_TRANSACTION: {}]"}';
  for (const c of raw) stream.append(c);
  assert.equal(stream.finish(), 'Review ₵35 [PROPOSED_TRANSACTION: {}]');
  assert.deepEqual(visible, ['Review ₵35','Review ₵35']);
  const incomplete = new ReplyStream(() => {});
  incomplete.append('{"delta":"saved"}\n');
  assert.throws(() => incomplete.finish());
});

test('week comparisons cross year boundaries and avoid an invented percentage against zero', () => {
  const r = weekRanges(new Date('2026-01-01T05:00:00Z'));
  assert.deepEqual({...r}, {start:'2025-12-29',end:'2026-01-01',previousStart:'2025-12-22',previousEnd:'2025-12-25'});
  assert.match(weekComparison(88,100),/12% less/);
  assert.doesNotMatch(weekComparison(88,0),/%/);
  assert.equal(weekComparison(100,NaN),'');
  assert.equal(topicFor('monthly budgets'),'Budgets');
  assert.equal(topicFor('compare spending'),'Trends');
  assert.equal(topicFor('Hi'),null);
  assert.notDeepEqual(suggestions('How to budget',false),suggestions('What is MoMo',false));
});

test('privacy covers amounts, formats and account numbers without changing the original', () => {
  const s = 'GH₵ 12,345.25, ₵4, 50 cedis and 10 pesewas. 0241234567';
  assert.doesNotMatch(privateText(s,true),/\d/);
  assert.equal(privateText('Paid fifty-five Ghana cedis and two pesewas',true).includes('fifty'),false);
  assert.equal(privateText(s,false),s);
});

test('quoting an old transaction never puts it inside the command and stopped messages are excluded', () => {
  const history = supportHistory([{id:'1',content:'canceled transfer',role:'user',stopped:true},
    {id:'2',content:'explain',role:'user',quote:'log 20 cedis'}]);
  assert.equal(history.length,2);
  assert.equal(history[0].role,'model');
  assert.equal(history[1].content,'explain');
});

test('noise gate lifting after speech and an isolated click do not hold the mic open', () => {
  for (const noise of [0.004,0.018]) {
    const v = new VoiceCapture();
    mic(v, 600, 0.0001);
    mic(v, 620, 0.12);
    mic(v, 240, noise);
    mic(v, 20, 0.13);
    let sent = false;
    for (let t=0; t<1000; t+=100) sent ||= mic(v,100,noise).shouldSend;
    assert.ok(sent);
  }
});

test('trimmed upload keeps the first word, including before calibration', () => {
  const v = new VoiceCapture();
  mic(v,1260,0.16);
  assert.ok(mic(v,800,0.001).shouldSend);
  const wav = Buffer.from(v.turnAudio(), 'base64');
  assert.ok(wav.readInt16LE(50)>0);
  assert.equal(wav.length,44+1780*32);
  const late = new VoiceCapture();
  mic(late,4000,0.0001);
  mic(late,180,0.1);
  assert.ok(mic(late,600,0.0001).shouldSend);
  assert.equal(Buffer.from(late.turnAudio(),'base64').length,44+820*32);
});

test('only standalone greetings and playback controls match', () => {
  const { isGreeting, isPlaybackControl } = loadTS('src/services/voiceSession.ts');
  assert.ok(isGreeting('Hi!'));
  assert.ok(isGreeting('Hello Akosua.'));
  assert.ok(!isGreeting('Hi, check my balance.'));
  assert.ok(isPlaybackControl('Please stop.'));
  assert.ok(!isPlaybackControl('Stop, what about last month?'));
});

test('a bundled greeting plays without a temporary file or synthesis', async () => {
  let writes = 0, done = 0;
  const h = playbackHarness(async () => { writes++; });
  await h.service.speakNeural(42, undefined, () => done++);
  h.players[0].emit({ playing:true, currentTime:0.01, duration:2 });
  h.players[0].emit({ didJustFinish:true, currentTime:2, duration:2 });
  assert.equal(writes,0);
  assert.equal(done,1);
  assert.equal(h.deleted.length,0);
});

test('recent playback monitoring drops earlier speaker audio before handing over', () => {
  const v = new VoiceCapture();
  mic(v,500,0.0001);
  for (let i=0; i<60; i++) {
    mic(v,100,0.08);
    v.keepRecent(2);
  }
  assert.ok(Buffer.from(v.turnAudio(),'base64').length<=44+2000*32);
  assert.ok(mic(v,800,0.0001).shouldSend);
});

const { transcript, reconcile } = loadTS('src/services/conversations.ts', {
  './supportUi': loadTS('src/services/supportUi.ts'),
});

test('cloud conversations omit attachments, actions, stopped turns and internal notices', () => {
  const messages = [
    {id:'default_greeting',role:'model',content:'Welcome'},
    {id:'u',role:'user',content:'[Attached: bill.jpg] What was this?',image_base64:'bytes'},
    {id:'bad',role:'user',content:'draft',status:'failed'},
    {id:'diag_12',role:'model',content:'private'},
    {id:'stop',role:'user',content:'cancelled',stopped:true},
    {id:'file',role:'user',content:'file:///receipt.png'},
    {id:'m',role:'model',content:'Food [PROPOSED_TRANSACTION: {"amount":5}]',actions:['save']},
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(transcript(messages))), [
    {id:'u',role:'user',content:'What was this?'}, {id:'m',role:'model',content:'Food'},
  ]);
});

test('merging chat history twice keeps local cards, outgoing messages and remote deletions', () => {
  const local = [{id:'a',messages:[{id:'1',savedCards:['x']},{id:'3',status:'sending'}]}, {id:'b',messages:[]}];
  const remote = [{id:'b',deleted:true},{id:'a',messages:[{id:'1',content:'one'},{id:'2',content:'two'}],pinned:true}];
  const merged = reconcile(reconcile(local,remote),remote);
  assert.equal(merged.length,1);
  assert.equal(merged[0].pinned,true);
  assert.equal(merged[0].messages.map(m=>m.id).join(','),'1,2,3');
  assert.equal(merged[0].messages[0].savedCards[0],'x');
});

test('a queued chat delete replaces unsent text and only retries on the same account', async () => {
  const storage = new Map();
  let user = 'a', online = false;
  const sent = [];
  const {syncChats} = loadTS('src/services/accountSync.ts',{
    react:{},'react-native':{},'@tanstack/react-query':{},
    '../stores/authStore':{ useAuthStore:{getState:()=>({user:{id:user}})} },
    '@react-native-async-storage/async-storage':{__esModule:true,default:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}},
    '../api/client':{__esModule:true,default:{put:async (url, data)=>{if (!online) throw Error('offline'); sent.push(data);}}},
  });
  await assert.rejects(syncChats('a','id',{messages:[{content:'private'}]}),/offline/);
  await assert.rejects(syncChats('a','id',{deleted:true}),/offline/);
  assert.doesNotMatch([...storage.values()][0],/private/);
  online=true; user='b';
  await syncChats('a');
  assert.equal(sent.length,0);
  user='a';
  await syncChats('a');
  assert.deepEqual(JSON.parse(JSON.stringify(sent)),[{owner:'a',deleted:true}]);
});

test('old local lines stay before a rolling cloud window', () => {
  const local = [{id:'a',messages:[{id:'older'},{id:'middle'}]}];
  const remote = [{id:'a',messages:[{id:'middle'},{id:'newest'}]}];
  assert.equal(reconcile(local,remote)[0].messages.map(m=>m.id).join(','),'older,middle,newest');
});

test('assistant reactions are limited to explicit social messages and milestones', () => {
  const { assistantReaction, isAssistant, durationLabel } = loadTS('src/services/assistant.ts');
  assert.equal(assistantReaction('Thank you, Akosua!', 'akosua'), '❤️');
  assert.equal(assistantReaction('Medaase', 'kwame'), '🙌');
  assert.equal(assistantReaction('I finally hit my savings goal! 🎉', 'esi'), '🎉');
  for (const text of ['Thanks but I lost money', 'I didn’t hit my savings goal', 'Save GHS 50', 'Transfer failed', 'My PIN is locked']) {
    assert.equal(assistantReaction(text, 'esi'), undefined);
  }
  assert.equal(isAssistant('kwame'), true);
  assert.equal(isAssistant('constructor'), false);
  assert.equal(durationLabel(75), '01:15');
  assert.equal(durationLabel(3602), '60:02');
});

test('local reactions and call details survive reconciliation without entering prompts or cloud text', () => {
  const { supportHistory } = loadTS('src/services/supportUi.ts');
  const messages = [
    { id: 'user_1', role: 'user', content: 'Hi', assistantReaction: '👋' },
    { id: 'ai_2', role: 'model', content: 'Hello', reaction: '👍' },
    { id: 'call_3', role: 'model', content: 'Call ended', call: { ids: ['user_1', 'ai_2'], seconds: 65 } },
  ];
  const cloud = transcript(messages);
  assert.equal(cloud.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(supportHistory(messages))), [
    { role: 'user', content: 'Hi' }, { role: 'model', content: 'Hello' },
  ]);
  assert.equal(JSON.stringify(cloud).includes('Reaction'), false);
  assert.equal(JSON.stringify(cloud).includes('reaction'), false);
  const later = { id: 'user_4', role: 'user', content: 'New question' };
  const merged = reconcile([{ id: 'thread', messages }], [{ id: 'thread', messages: [...cloud, later] }]);
  assert.equal(merged[0].messages[3].id, later.id);
  assert.equal(merged[0].messages[0].assistantReaction, '👋');
  assert.equal(merged[0].messages[1].reaction, '👍');
  assert.equal(merged[0].messages[2].call.seconds, 65);
});

test('mascot motion responds to state, real levels, persona, and reduced motion', () => {
  const { mascotMotion, playbackLevel } = loadTS('src/services/mascotMotion.ts');
  assert.equal(playbackLevel([{ frames: [0, 0] }]), 0);
  assert.ok(playbackLevel([{ frames: [.2, -.2] }]) > playbackLevel([{ frames: [.02, -.02] }]));
  assert.equal(playbackLevel([{ frames: [NaN, Infinity] }]), 0);
  assert.equal(playbackLevel([{ frames: [1, -1] }]), 1);
  assert.ok(mascotMotion('speaking', .9, false, 0).mouth > mascotMotion('speaking', .1, false, 0).mouth);
  assert.ok(mascotMotion('listening', .8, false, 1).scale > 1);
  assert.notEqual(mascotMotion('thinking', 0, false, 1).tilt, mascotMotion('listening', 0, false, 1).tilt);
  assert.notEqual(mascotMotion('idle', 0, false, 0).duration, mascotMotion('idle', 0, false, 2).duration);
  for (const mode of ['idle', 'speaking', 'listening', 'thinking']) {
    const reduced = mascotMotion(mode, 1, true, 0);
    assert.deepEqual([reduced.travel, reduced.tilt, reduced.scale, reduced.mouth, reduced.blink], [0,0,1,0,false]);
  }
  assert.equal(mascotMotion('muted', 1, false, 0).blink, false);
});

test('a timed-out voice save checks the same reference and never automatically repeats the write', async () => {
  const { tryVoiceSave } = loadTS('src/services/voiceTransaction.ts');
  const payload = { client_id: 'reference-a', account_id: 'wallet-a', category_id: 'category-a', amount: 15,
    transaction_type: 'expense', transaction_date: '2026-12-26' };
  const row = { client_id: 'reference-a', account: { id: 'wallet-a' }, category: { id: 'category-a' },
    amount: '15.00', transaction_type: 'expense', transaction_date: '2026-12-26' };
  const attempts = [], reads = [];
  const post = async p => { attempts.push(p.client_id); throw new Error('response lost'); };
  const find = async id => { reads.push(id); return [row]; };
  assert.equal(await tryVoiceSave(payload, post, find, () => true), 'saved');
  assert.deepEqual(attempts, ['reference-a']); assert.deepEqual(reads, ['reference-a']);
  assert.equal(await tryVoiceSave(payload, post, async () => [{ ...row, amount: '30.00' }], () => true), 'unconfirmed');
  assert.equal(await tryVoiceSave(payload, post, async () => [], () => false), 'unconfirmed');
  assert.deepEqual(attempts, ['reference-a', 'reference-a']);
  // Explicitly retrying uses the same id even when the first POST committed.
  assert.equal(await tryVoiceSave(payload, post, find, () => true), 'saved');
  assert.deepEqual(new Set(attempts), new Set(['reference-a']));
});

test('voice recovery cards are not replayed as model instructions', () => {
  const { supportHistory } = loadTS('src/services/supportUi.ts');
  const history = supportHistory([{ role:'model', id:'save-a', content:'Save not confirmed [PROPOSED_TRANSACTION: {"amount":12}]', voiceRecovery:{client_id:'ref'} }]);
  assert.equal(history[0].content, 'An earlier voice save needs review. Do not repeat it automatically.');
});

test('playback drives the mascot with real samples, falls back only without samples, and releases sampling', async () => {
  const h = playbackHarness(async () => {}, true);
  const levels = [];
  await h.service.speakNeural('audio', undefined, undefined, undefined, { onAudioLevel: value => levels.push(value) });
  const player = h.players[0];
  assert.equal(player.samplingEnabled, true);
  player.emit({ playing: true, currentTime: .2, duration: 3 });
  player.sample([{ frames: [.2, -.2] }]);
  assert.ok(levels.at(-1) > .6);
  h.setTime(100);
  player.sample([{ frames: [0, 0] }]);
  assert.equal(levels.at(-1), 0);
  player.emit({ playing: true, currentTime: .4, duration: 3 });
  assert.equal(levels.at(-1), 0, 'real silence must not be overridden by fallback');
  player.emit({ playing: false, currentTime: 3, duration: 3, didJustFinish: true });
  assert.equal(player.samplingEnabled, false);
  const size = levels.length;
  player.sample([{ frames: [1, 1] }]);
  assert.equal(levels.length, size, 'stale sample callbacks must not animate a later call');
});

test('each assistant has its own short welcome and bundled audio', () => {
  const { CALL_INTRODUCTIONS, assistants, VOICE_PERSONAS } = loadTS('src/services/assistant.ts');
  assert.equal(new Set(Object.values(CALL_INTRODUCTIONS)).size, 3);
  for (const name of assistants) {
    assert.ok(CALL_INTRODUCTIONS[name].includes('CediSmart'));
    assert.ok(CALL_INTRODUCTIONS[name].includes(VOICE_PERSONAS[name].name));
    assert.ok(fs.statSync('src/assets/audio/' + name + '-intro.mp3').size > 10000);
  }
  const call = fs.readFileSync('src/components/voice/VoiceSupportModal.tsx', 'utf8');
  assert.match(call, /if \(!introduced\.current && foregroundRef\.current\)/);
  assert.match(call, /playResponse\(CALL_INTRODUCTIONS\[persona\], introductions\[persona\], turn\)/);
});

test('vector rig has independent gesture ranges and distinct closed-mouth states', () => {
  const { MASCOT_RIGS, rigPose } = loadTS('src/services/mascotRig.ts', {
    './mascotMotion': loadTS('src/services/mascotMotion.ts'),
  });
  assert.equal(MASCOT_RIGS.length, 3);
  for (let i = 0; i < MASCOT_RIGS.length; i++) {
    const r = MASCOT_RIGS[i];
    assert.ok(r.gesture.every(v => v > 0));
    for (const state of ['idle', 'listening', 'thinking', 'muted']) {
      assert.equal(rigPose(state, .9, false, i).opening, 0, state + ' has a closed mouth');
    }
    assert.equal(rigPose('speaking', 0, false, i).opening, 0, 'speech silence closes mouth');
    assert.ok(rigPose('speaking', .9, false, i).opening > rigPose('speaking', .2, false, i).opening);
    assert.notEqual(rigPose('idle', 0, false, i).left, rigPose('listening', 0, false, i).left);
    const a = rigPose('thinking', 0, true, i), b = rigPose('speaking', 1, true, i);
    assert.notEqual(a.lean, b.lean, 'reduced motion retains a distinct static pose');
    assert.deepEqual([b.leftSwing, b.rightSwing, b.nod, b.lift, b.blink], [0,0,0,0,false]);
  }
  assert.notEqual(rigPose('speaking', .5, false, 0).leftSwing, rigPose('speaking', .5, false, 1).leftSwing);
});

test('mascot rendering uses an independent native transform per arm, not a single bouncing portrait', () => {
  const s = fs.readFileSync('src/components/shared/ArticulatedMascot.tsx', 'utf8');
  assert.match(s, /joints\.left/);
  assert.match(s, /joints\.right/);
  assert.match(s, /<VectorArm index=\{index\} side="left"/);
  assert.match(s, /<VectorArm index=\{index\} side="right"/);
  assert.match(s, /<VectorCoinBody index=\{index\}/);
  assert.doesNotMatch(s, /bodyClip|SvgImage|SpritePart|mask=/);
  const art = fs.readFileSync('src/components/shared/VectorMascotArt.tsx', 'utf8');
  assert.match(art, /export function VectorEyes/);
  assert.match(art, /export function VectorMouth/);
  assert.doesNotMatch(art, /SvgImage|assistants\.png/);
  assert.match(s, /useAccessibilityPreferences/);
  assert.match(s, /cancelAnimation\(phase\)/);
});
