const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/transactionForm.ts','utf8'),{
  compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:exports_});
const {amountError, validDate, localDate, defaultAccount, matchingSavedTransaction}=exports_;

test('expense and opening-balance validation agrees with decimal API limits', () => {
  for (const value of ['5','0.01','1.23','.50','999999999999.99']) assert.equal(amountError(value),undefined,value);
  for (const value of ['','0','1.005','99oops','1e3','-1','1.2.3','Infinity','1000000000000']) assert.ok(amountError(value),value);
  assert.equal(amountError('0.00',true),undefined);
  assert.ok(amountError('',true));
});
test('edit and add dates reject invalid calendar days', () => {
  assert.equal(validDate('2028-02-29'),true);
  assert.equal(validDate('2027-02-29'),false);
  assert.equal(validDate('2026-04-31'),false);
  assert.equal(validDate('2026-13-01'),false);
  assert.equal(localDate(new Date(2026,11,24,23,59)),'2026-12-24');
});
test('last saved account defaults only to still-available account; no guess among wallets', () => {
  const cash={id:'c'}, momo={id:'m'}, bank={id:'b'};
  assert.equal(defaultAccount([cash,momo,bank],'m'),momo);
  assert.equal(defaultAccount([cash,momo],'deleted'),undefined);
  assert.equal(defaultAccount([cash],null),cash);
  assert.equal(defaultAccount([],null),undefined);
});
test('Edit shortcut only accepts a unique exact client ID, never similar amount or note', () => {
  const a={id:'a',client_id:'saved'}, b={id:'b',client_id:'different'};
  assert.equal(matchingSavedTransaction([a,b],'saved'),a);
  assert.equal(matchingSavedTransaction([a,b],'unknown'),undefined);
  assert.equal(matchingSavedTransaction([a,{...a,id:'c'}],'saved'),undefined);
});
test('new APK version metadata is aligned, runtime isolated, and release notes are present', () => {
  const {expo}=JSON.parse(fs.readFileSync('app.json'));
  const pkg=JSON.parse(fs.readFileSync('package.json'));
  const lock=JSON.parse(fs.readFileSync('package-lock.json'));
  assert.equal(pkg.version,expo.version);
  assert.equal(lock.version,expo.version);
  assert.equal(lock.packages[''].version,expo.version);
  assert.equal(expo.runtimeVersion.policy,'appVersion');
  assert.ok(expo.android.versionCode>=5);
  assert.match(fs.readFileSync('src/components/shared/ActivityCenter.tsx','utf8'), /const changes = \[\s*\[/);
});
