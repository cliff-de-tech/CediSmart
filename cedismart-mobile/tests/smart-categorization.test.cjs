const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const read = p => fs.readFileSync(p, 'utf8');
const exportsObject = {};
const requests = [];
const api = {
  profileGet: async (...args) => {requests.push(['get', ...args]); return {data:{items:[],has_more:false}};},
  profilePatch: async (...args) => {requests.push(['patch', ...args]); return {data:{status:'edited'}};},
};
vm.runInNewContext(ts.transpileModule(read('src/services/smartCategories.ts'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports:exportsObject,require: n => {assert.equal(n,'../api/client');return api;}});
const {smartCategoryQueryKey, loadSmartCategories, reviewSmartCategory, uniqueNotices, smartNoticeTitle} = exportsObject;

test('wallet notices are profile-scoped, paginated, and duplicate pages never repeat a transaction', async () => {
  assert.deepEqual(Array.from(smartCategoryQueryKey('a')), ['transactions','smart-category-activity','a']);
  assert.notDeepEqual(Array.from(smartCategoryQueryKey('a')), Array.from(smartCategoryQueryKey('b')));
  await loadSmartCategories('a',30);
  const request = requests.at(-1);
  assert.equal(request[1],'a');
  assert.equal(request[2],'/transactions/smart-categories/activity');
  assert.equal(request[3].params.offset,30);
  assert.deepEqual(Array.from(uniqueNotices([{items:[{id:'x'},{id:'y'}]},{items:[{id:'x'},{id:'z'}]}]),x=>x.id), ['x','y','z']);
});

test('category review is scoped and category-only and guards stale corrections', async () => {
  await reviewSmartCategory('a',{id:'wallet-1',category_id:'old',amount:'20',transaction_date:'2026-12-26'},{new_category_name:'Utilities',remember:true});
  const r = requests.at(-1);
  assert.equal(r[1],'a');
  assert.equal(r[2],'/transactions/smart-categories/wallet-1');
  assert.deepEqual(JSON.parse(JSON.stringify(r[3])),{expected_category_id:'old',new_category_name:'Utilities',remember:true});
  await reviewSmartCategory('a',{id:'wallet-1',category_id:'new'},{undo:true});
  assert.deepEqual(JSON.parse(JSON.stringify(requests.at(-1)[3])),{expected_category_id:'new',undo:true});
  assert.equal(smartNoticeTitle({status:'needs_review',category_name:'Other Expense'}),'Category needs review');
  assert.equal(smartNoticeTitle({status:'categorized',category_name:'Digital Subscriptions',created_category:true}),'Created category · Digital Subscriptions');
});

test('notification center integrates wallet decisions with privacy, edit and load-more actions', () => {
  const center=read('src/components/shared/ActivityCenter.tsx'), review=read('src/components/shared/SmartCategoryReview.tsx');
  assert.match(center,/enabled: !!owner && !releaseOnly/);
  assert.match(center,/formatGHS\(item.amount\)/);
  assert.match(center,/transactions.filter\(t=>!smartIds.has\(t.id\)\)/);
  assert.match(center,/SmartCategoryReview/);
  assert.match(center,/Load older wallet category notices/);
  assert.match(review,/useAuthStore.getState\(\).user\?\.id === owner/);
  assert.match(review,/rememberEnabled && remember|rememberEnabled&&remember/);
  assert.match(review,/Undo automatic categorization/);
  assert.match(center,/Smart wallet categories/);
});
