const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const exports_={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/onboarding.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exports_});
const {initialWelcomePage,tourPage,WELCOME_PAGE,ONBOARDING_KEY}=exports_;
test('first launch shows three slides; returning device goes directly to welcome',()=>{
  assert.equal(initialWelcomePage(null),0);assert.equal(initialWelcomePage('true'),WELCOME_PAGE);assert.equal(initialWelcomePage('bad'),0);
  assert.equal(tourPage(0,'next'),1);assert.equal(tourPage(1,'next'),2);assert.equal(tourPage(2,'next'),WELCOME_PAGE);assert.equal(tourPage(0,'back'),0);assert.equal(tourPage(1,'back'),0);assert.equal(tourPage(1,'skip'),WELCOME_PAGE);assert.equal(tourPage(WELCOME_PAGE,'next'),WELCOME_PAGE);assert.match(ONBOARDING_KEY,/welcome-tour/);
});
test('real welcome preserves phone registration, explicit login redirect takes precedence',()=>{
  const s=fs.readFileSync('src/screens/auth/WelcomeScreen.tsx','utf8');assert.match(s,/getItem\('redirect_to_login'\)[\s\S]*replace\('Login'\)[\s\S]*getItem\(ONBOARDING_KEY\)/);assert.match(s,/navigate\('Register'\)/);assert.match(s,/navigate\('Login'\)/);assert.match(s,/setItem\(ONBOARDING_KEY,'true'\)/);assert.doesNotMatch(s,/pending_trial_opt_in|useSignUp|logout/);
});
test('preview is isolated from session, storage and signup; animated cards respect accessibility and background',()=>{
  const settings=fs.readFileSync('src/screens/settings/SettingsScreen.tsx','utf8');assert.match(settings,/title="Welcome tour"[\s\S]*setWelcomePreviewPage\(0\); setWelcomePreviewVisible\(true\)/);assert.match(settings,/<WelcomeTour page=\{welcomePreviewPage\} onPage=\{setWelcomePreviewPage\} onClose=\{closeWelcomePreview\} onRegister=\{closeWelcomePreview\} onLogin=\{closeWelcomePreview\}/);
  const tour=fs.readFileSync('src/components/shared/WelcomeTour.tsx','utf8');assert.match(tour,/if \(reduceMotion \|\| !active\) return/);assert.match(tour,/Animated\.loop/);assert.match(tour,/animation\.stop\(\)/);assert.match(tour,/SMS auto-sync is disabled in this Beta/);assert.match(tour,/Ghana mobile number/);assert.doesNotMatch(tour,/AsyncStorage|apiClient|useAuthStore/);
});
