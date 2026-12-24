const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { TextDecoder } = require('node:util');

function load(file, mocks) {
  const js = ts.transpileModule(fs.readFileSync('src/' + file + '.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(js, { exports, TextDecoder, process: {env: {}}, console, require(name) {
    if (!(name in mocks)) throw new Error('Unexpected dependency ' + name);
    return mocks[name];
  } });
  return exports;
}
const tx = (id, account = 'account-A') => ({
  client_id: id, account_id: account, category_id: 'food', amount: 12,
  transaction_type: 'expense', transaction_date: '2026-12-23', queued_at: '2026-12-24T00:00:00.000Z',
});
const oldKey = 'offline-transactions-storage', newKey = oldKey + '-v2';
function mockQueue(storage = new Map(), fail = {write:false}) {
  const queueModule = load('stores/offlineStore', {
    zustand: require('zustand'),
    '@react-native-async-storage/async-storage': { default: {
      getItem: async key => storage.get(key) ?? null,
      setItem: async (key, value) => { if (fail.write) throw Error('Disk full'); storage.set(key, value); },
      removeItem: async key => storage.delete(key),
    } },
    '../utils/secureStorage': {
      encryptData: async raw => raw,
      decryptData: async raw => raw,
    },
  });
  return { ...queueModule, storage, store: queueModule.useOfflineStore.getState };
}
const ids = (q, owner) => Array.from(q.queueFor(q.store(), owner), x => x.client_id);
test('legacy queue remains hidden until actual account ownership is verified', async () => {
  const storage = new Map([[oldKey, JSON.stringify({state:{queue:[tx('a'),tx('b','account-B')]},version:0})]]);
  const q = mockQueue(storage);
  await q.store().load();
  assert.deepEqual(ids(q, 'A'), []);
  assert.deepEqual(ids(q, 'B'), []);
  assert.equal(q.store().legacy.length,2);
  assert.equal(await q.store().recoverLegacy('A',['account-A'],()=>true),1);
  assert.deepEqual(ids(q,'A'),['a']);
  assert.deepEqual(ids(q,'B'),[]);
  const r = mockQueue(storage);
  await r.store().load();
  assert.deepEqual(ids(r,'A'),['a']);
  assert.equal(r.store().legacy.length,1);
  assert.equal(await r.store().recoverLegacy('B',['account-B'],()=>true),1);
  assert.deepEqual(ids(r,'A'),['a']);
  assert.deepEqual(ids(r,'B'),['b']);
});
test('a profile clear cannot remove other owned or quarantined items', async () => {
  const q = mockQueue(new Map([[oldKey,JSON.stringify({state:{queue:[tx('legacy')]}})]]));
  await q.store().addTransaction('A',tx('a'));
  await q.store().addTransaction('B',tx('b','account-B'));
  await q.store().clearQueue('A');
  assert.deepEqual(ids(q,'A'),[]);
  assert.deepEqual(ids(q,'B'),['b']);
  assert.equal(q.store().legacy.length,1);
});
test('a failed write never reports success or erases existing durable state', async () => {
  const fail = {write:false};
  const q = mockQueue(new Map(),fail);
  await q.store().addTransaction('A',tx('a'));
  fail.write = true;
  await assert.rejects(q.store().addTransaction('A',tx('b')));
  assert.deepEqual(ids(q,'A'),['a']);
  assert.equal(q.store().storageError,true);
  const reread = mockQueue(q.storage);
  await reread.store().load();
  assert.deepEqual(ids(reread,'A'),['a']);
  fail.write = false;
  await q.store().addTransaction('A',tx('b'));
  assert.deepEqual(ids(q,'A'),['a','b']);
});
test('failed hydration never overwrites encrypted storage', async () => {
  const storage = new Map([[oldKey,'corrupt ciphertext']]);
  const q = mockQueue(storage);
  await assert.rejects(q.store().addTransaction('A',tx('a')));
  assert.equal(storage.get(oldKey),'corrupt ciphertext');
  assert.equal(storage.has(newKey),false);
});
test('durable queue-first submission retains first payload for same id', async () => {
  const q = mockQueue();
  await Promise.all([q.store().addTransaction('A',tx('one')), q.store().addTransaction('A',{...tx('one'),amount:999})]);
  assert.equal(q.queueFor(q.store(),'A').length,1);
  assert.equal(q.queueFor(q.store(),'A')[0].amount,12);
});
function syncEnv(q, control, post) {
  const api = {
    currentSessionRevision: () => control.rev, sessionChanged: rev => rev !== control.rev,
    profileGet: async owner => ({data:[{id:'account-' + owner}]}),
    profilePost: post,
  };
  return load('hooks/useOfflineSync', {
    react:{}, '@react-native-community/netinfo':{default:{}}, '../stores/offlineStore':q,
    '../api/client':api, '@tanstack/react-query':{},
    '@react-native-async-storage/async-storage':{default:{ getItem:async()=>null }},
    '../stores/authStore':{useAuthStore:{getState:()=>({user:{id:control.owner}})}},
    '../utils/notifications':{triggerLocalNotification:async()=>{}},
  });
}
const queryClient = { invalidateQueries:async()=>{} };
test('partial bulk failure removes only confirmed IDs and displays retry reason', async () => {
  const q = mockQueue(), control = {owner:'A',rev:1};
  await q.store().addTransaction('A',tx('a'));
  await q.store().addTransaction('A',tx('b'));
  await q.store().addTransaction('B',tx('other','account-B'));
  const sync = syncEnv(q,control, async (owner,path,body)=>{
    assert.equal(owner,'A');
    assert.deepEqual(Array.from(body.transactions,t=>t.client_id),['a','b']);
    return { data:{created:1,skipped:0,errors:[{client_id:'b',reason:'Account not found'}]} };
  });
  await sync.syncOwnerQueue('A',queryClient);
  assert.deepEqual(ids(q,'A'),['b']);
  assert.match(q.queueFor(q.store(),'A')[0].syncError,/Account/);
  assert.deepEqual(ids(q,'B'),['other']);
});
test('uncertain response remains queued; duplicate server skip confirms same client ID', async () => {
  const q = mockQueue(), control={owner:'A',rev:1};
  await q.store().addTransaction('A',tx('a'));
  let n=0;
  const sync=syncEnv(q,control,async (owner,path,body)=>{
    assert.equal(body.transactions[0].client_id,'a');
    if (++n === 1) throw Error('Timeout after server commit');
    return {data:{created:0,skipped:1,errors:[]}};
  });
  await sync.syncOwnerQueue('A',queryClient);
  assert.deepEqual(ids(q,'A'),['a']);
  await sync.syncOwnerQueue('A',queryClient);
  assert.deepEqual(ids(q,'A'),[]);
});
test('profile switch during response leaves both queues untouched; no request in wrong profile', async () => {
  const q=mockQueue(), control={owner:'A',rev:1};
  await q.store().addTransaction('A',tx('a'));
  await q.store().addTransaction('B',tx('b','account-B'));
  const sync=syncEnv(q,control,async owner=>{
    assert.equal(owner,'A'); control.owner='B';control.rev++;
    return {data:{created:1,skipped:0,errors:[]}};
  });
  await sync.syncOwnerQueue('A',queryClient);
  await sync.syncOwnerQueue('A',queryClient);
  assert.deepEqual(ids(q,'A'),['a']);
  assert.deepEqual(ids(q,'B'),['b']);
});
test('malformed server result cannot silently lose an entry', async () => {
  const q=mockQueue(), control={owner:'A',rev:1};
  await q.store().addTransaction('A',tx('a'));
  const sync=syncEnv(q,control,async()=>({data:{errors:[]}}));
  await sync.syncOwnerQueue('A',queryClient);
  assert.deepEqual(ids(q,'A'),['a']);
  assert.match(q.queueFor(q.store(),'A')[0].syncError,/not confirmed/);
});
test('concurrent sync calls use one request', async () => {
  const q=mockQueue(), control={owner:'A',rev:1};
  await q.store().addTransaction('A',tx('a'));
  let calls=0;
  const sync=syncEnv(q,control,async()=>{calls++;return {data:{created:1,skipped:0,errors:[]}}});
  await Promise.all([sync.syncOwnerQueue('A',queryClient),sync.syncOwnerQueue('A',queryClient)]);
  assert.equal(calls,1);
});

const jwt = owner => 'eyJhbGciOiJub25lIn0.' + Buffer.from(JSON.stringify({sub:owner})).toString('base64url') + '.fake';
function sessionEnv(owner='A', refresh) {
  const control = {owner};
  const tokens=new Map([['active_session_phone','phone-' + owner],['session_access_token_phone-'+owner,jwt(owner)],['session_refresh_token_phone-'+owner,'refresh-'+owner],['access_token',jwt(owner)],['refresh_token','refresh-'+owner]]);
  const axios = require('axios');
  const client = load('api/client', {
    '../services/walletSync':{clearWalletSync(){}},
    '../stores/authStore':{useAuthStore:{getState:()=>({user:control.owner?{id:control.owner}:null})}},
    axios:{default:{create:axios.create, post:refresh||(()=>{throw Error('unexpected refresh')})}},
    'base64-js':require('base64-js'),
    'expo-secure-store':{
      getItemAsync:async key=>tokens.get(key)??null,
      setItemAsync:async (key,value)=>{tokens.set(key,value);},
      deleteItemAsync:async key=>{tokens.delete(key);},
    },
  });
  return {client,tokens,control};
}
test('profile query pins JWT subject instead of using whichever token is active', async()=>{
  const {client,control}=sessionEnv();
  let dispatched=0;
  client.default.defaults.adapter=async config=>{
    dispatched++; assert.equal(config.headers.Authorization,'Bearer '+jwt('A'));
    return{status:200,statusText:'OK',headers:{},config,data:[]};
  };
  await client.profileGet('A','/accounts/');
  await assert.rejects(client.profileGet('B','/accounts/'));
  control.owner=null;
  await assert.rejects(client.profileGet('A','/accounts/'));
  assert.equal(dispatched,1);
});
test('late profile response cannot populate old query after session has changed',async()=>{
  const {client,control}=sessionEnv();
  let release, started;
  const begin=new Promise(r=>{started=r});
  client.default.defaults.adapter=async config=>{
    started(); await new Promise(r=>{release=r});
    return{status:200,statusText:'OK',headers:{},config,data:['old-account']};
  };
  const outstanding=client.profileGet('A','/accounts/');
  await begin;
  await client.setActiveTokens('phone-B',jwt('B'),'refresh-B');
  control.owner='B';
  release();
  await assert.rejects(outstanding,/session changed/i);
});
test('in-flight refresh for A cannot overwrite B or retry using B credentials',async()=>{
  let release, started;
  const begin = new Promise(r=>{started=r});
  const {client,control,tokens}=sessionEnv('A',async()=>{
    started(); await new Promise(r=>{release=r});
    return{data:{access_token:jwt('A'),refresh_token:'refresh-A2'}};
  });
  let dispatches=0;
  client.default.defaults.adapter=async config=>{
    dispatches++;
    throw Object.assign(Error('401'),{config,response:{status:401}});
  };
  const outstanding=client.profileGet('A','/accounts/');
  await begin;
  await client.setActiveTokens('phone-B',jwt('B'),'refresh-B');
  control.owner='B';
  release();
  await assert.rejects(outstanding,/session changed/i);
  assert.equal(tokens.get('access_token'),jwt('B'));
  assert.equal(tokens.get('refresh_token'),'refresh-B');
  assert.equal(dispatches,1);
});
