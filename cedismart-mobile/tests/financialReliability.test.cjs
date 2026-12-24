const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto');

function load(path, mocks = {}) {
  const source = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, { exports, TextEncoder, TextDecoder, require(name) {
    if (!(name in mocks)) throw Error('Unexpected dependency ' + name);
    return mocks[name];
  } });
  return exports;
}

test('financial states separate real zeros/empty arrays from missing and stale data', () => {
  const { financialDataState: state, hasFinancialSnapshot } = load('src/utils/financialData.ts');
  assert.equal(state(undefined, true, false, 0), 'loading');
  assert.equal(state(undefined, false, true, 0), 'unavailable');
  assert.equal(state(undefined, false, false, 0), 'unavailable'); // paused network
  assert.equal(state([], false, false, 1000), 'ready');
  assert.equal(state(0, false, false, 1000), 'ready');
  assert.equal(state({ balance: 0 }, false, false, 1), 'stale');
  assert.equal(state({ balance: 10 }, false, true, 1000), 'stale');
  assert.equal(hasFinancialSnapshot('unavailable'), false);
  assert.equal(hasFinancialSnapshot('stale'), true);
});

function cacheMocks() {
  const store = new Map(), keys = new Map();
  const mockStore = data => ({
    getItem: async k => data.get(k) ?? null, setItem: async (k,v) => data.set(k,v), removeItem: async k => data.delete(k),
    getItemAsync: async k => data.get(k) ?? null, setItemAsync: async (k,v) => data.set(k,v), deleteItemAsync: async k => data.delete(k),
  });
  const aes = {
    AESEncryptionKey: {
      generate: async () => { const key = crypto.randomBytes(32); return { encoded: async () => key.toString('hex') }; },
      import: async key => Buffer.from(key, 'hex'),
    },
    AESSealedData: { fromCombined: raw => Buffer.from(raw, 'base64') },
    aesEncryptAsync: async (bytes,key,options) => {
      const nonce = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
      c.setAAD(options.additionalData);
      const output = Buffer.concat([nonce,c.update(bytes),c.final(),c.getAuthTag()]);
      return { combined: async () => output.toString('base64') };
    },
    aesDecryptAsync: async (sealed,key,options) => {
      const d = crypto.createDecipheriv('aes-256-gcm', key,sealed.subarray(0,12));
      d.setAAD(options.additionalData);d.setAuthTag(sealed.subarray(-16));
      return Buffer.concat([d.update(sealed.subarray(12,-16)),d.final()]);
    },
  };
  return { store, keys, aes, mockStore, api: load('src/services/profileReadCache.ts', {
    '@react-native-async-storage/async-storage': { default: mockStore(store) },
    'expo-secure-store': mockStore(keys), 'expo-crypto': aes,
  }) };
}

test('cache only persists explicitly owner-scoped eligible data; legacy unscoped cache is discarded', async () => {
  const {api,store} = cacheMocks();
  store.set('cedismart_query_cache_v1', 'unsafe unscoped');
  store.set('offline-transactions-storage','authoritative queued data');
  await api.discardLegacyReadCache();
  assert.equal(store.has('cedismart_query_cache_v1'),false);
  assert.equal(store.get('offline-transactions-storage'),'authoritative queued data');
  assert.equal(api.queryOwner(['accounts']),undefined);
  assert.equal(api.queryOwner(['categories','expense','a']),'a');
  assert.equal(api.queryOwner(['transactions','summary','a']),'a');
  assert.equal(api.isPersistableForProfile(['transactions','all','a'],'a'),false);
  assert.equal(api.isPersistableForProfile(['accounts','b'],'a'),false);
  await api.saveProfileReadCache('a',[
    { queryKey:['accounts','a'],data:[{amount:'secret-amount'}] },
    { queryKey:['accounts','b'],data:[{amount:'foreign'}] },
    { queryKey:['accounts'],data:['unscoped'] },
  ]);
  assert.equal(JSON.stringify([...store]).includes('secret-amount'),false);
  const own = await api.loadProfileReadCache('a');
  assert.equal(own.length,1);
  assert.equal(own[0].data[0].amount,'secret-amount');
  assert.equal((await api.loadProfileReadCache('b')).length,0);
});

test('authenticated cache cannot be swapped between profiles or opened after tampering; deleting one profile leaves the other', async () => {
  const {api,store,keys} = cacheMocks();
  await api.saveProfileReadCache('a',[{queryKey:['accounts','a'],data:['A']}]);
  await api.saveProfileReadCache('b',[{queryKey:['accounts','b'],data:['B']}]);
  const aKey='cedismart_read_cache_v2_a', bKey='cedismart_read_cache_v2_b';
  const bData=store.get(bKey);
  store.set(bKey,store.get(aKey));
  assert.equal((await api.loadProfileReadCache('b')).length,0);
  store.set(bKey,bData);
  const tampered=Buffer.from(store.get(aKey),'base64');tampered[15]^=1;
  store.set(aKey,tampered.toString('base64'));
  assert.equal((await api.loadProfileReadCache('a')).length,0);
  await api.purgeProfileReadCache('a');
  assert.equal(store.has(aKey),false);
  assert.equal(keys.has('cedismart_read_cache_key_v2_a'),false);
  assert.equal((await api.loadProfileReadCache('b'))[0].data[0],'B');
});

test('offline encryption reads legacy data and uses authenticated versioned ciphertext for new writes', async () => {
  const {keys,aes,mockStore} = cacheMocks();
  const legacyKey = Buffer.alloc(32, 9);
  keys.set('cedismart_storage_encryption_key',legacyKey.toString('hex'));
  const aesjs = require('aes-js');
  const legacyPlain = '{"queue":[{"amount":12}]}';
  const legacyCipher = new aesjs.ModeOfOperation.ctr(legacyKey,new aesjs.Counter(5));
  const legacyHex = aesjs.utils.hex.fromBytes(legacyCipher.encrypt(aesjs.utils.utf8.toBytes(legacyPlain)));
  const {encryptData,decryptData}=load('src/utils/secureStorage.ts',{
    'expo-secure-store':mockStore(keys),'aes-js':{default:aesjs},'expo-crypto':aes,
  });
  assert.equal(await decryptData(legacyHex),legacyPlain);
  const first=await encryptData(legacyPlain), second=await encryptData(legacyPlain);
  assert.ok(first.startsWith('gcm1:'));assert.notEqual(first,second);
  assert.equal(await decryptData(first),legacyPlain);
  const corrupted=Buffer.from(first.slice(5),'base64');corrupted[13]^=1;
  await assert.rejects(decryptData('gcm1:'+corrupted.toString('base64')));
  keys.delete('cedismart_storage_encryption_key_v2');
  await assert.rejects(decryptData(first),/key is unavailable/);
  assert.equal(keys.get('cedismart_storage_encryption_key'),legacyKey.toString('hex'));
});

function statementMock({count = 105, changed = false, duplicate = false} = {}) {
  let owner='a';
  const all = Array.from({length: count},(_,i)=>({id:String(i),transaction_date:'2026-12-03',transaction_type:'expense',amount:'2.00'}));
  const calls=[];
  const api = load('src/services/monthlyStatement.ts', {
    '../api/client': {profileGet: async (requested,url,config) => {
      assert.equal(requested,owner);
      calls.push([url,config.params]);
      if (url==='/reports/monthly') return {data:{period:'2026-12',transaction_count:count,total_income:'500.00',total_expense:'210.00',net:'290.00'}};
      if (url==='/reports/categories') return {data:{categories:[]}};
      const page=config.params.page;
      const data=all.slice((page-1)*100,page*100);
      if (duplicate && page===2) data[0]=all[0];
      return {data:{data,pagination:{total:changed&&page===2?count+1:count}}};
    }},
    '../stores/authStore': {useAuthStore:{getState:()=>({user:{id:owner,full_name:'Tester'}})}},
  });
  return {api,calls,switchOwner:()=>{owner='b';}};
}

test('monthly statements fetch all matching pages, use the real net value, and scope the month', async () => {
  const {api,calls} = statementMock();
  const s=await api.loadMonthlyStatement('a',2026,12);
  assert.equal(s.transactions.length,105);
  assert.equal(s.netSavings,290);
  assert.equal(s.savingsRate,58);
  for (const [url,params] of calls) if (url==='/transactions/') {
    assert.equal(params.start_date,'2026-12-01');assert.equal(params.end_date,'2026-12-31');
  }
  assert.equal(calls.filter(([url])=>url==='/transactions/').length,2);
});

test('changing or incomplete export is rejected instead of creating a misleading partial statement', async () => {
  for (const option of [{changed:true},{duplicate:true}]) {
    const {api}=statementMock(option);
    await assert.rejects(api.loadMonthlyStatement('a',2026,12),/History changed/);
  }
});
