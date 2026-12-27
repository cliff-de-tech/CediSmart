const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const exports_={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/onboarding.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exports_});
const {tourPage,WELCOME_PAGE,signupTourOwner}=exports_;
test('three introductory slides progress, back and skip without trapping new users',()=>{
  assert.equal(tourPage(0,'next'),1);assert.equal(tourPage(1,'next'),2);assert.equal(tourPage(2,'next'),WELCOME_PAGE);assert.equal(tourPage(0,'back'),0);assert.equal(tourPage(1,'back'),0);assert.equal(tourPage(1,'skip'),WELCOME_PAGE);assert.equal(tourPage(WELCOME_PAGE,'next'),WELCOME_PAGE);
});
test('tour owner is triggered only by completed registration and never leaks to another profile',()=>{
  assert.equal(signupTourOwner(null,'existing'),null);
  assert.equal(signupTourOwner(null,'new',true),'new');
  assert.equal(signupTourOwner('new','new'),'new');
  assert.equal(signupTourOwner('new','another'),null);
  assert.equal(signupTourOwner(null,'new'),null);
  assert.equal(signupTourOwner('new','another',true),'another');
});
test('welcome precedes registration; only confirmed new accounts enter the tour',()=>{
  const s=fs.readFileSync('src/screens/auth/WelcomeScreen.tsx','utf8');
  assert.match(s,/getItem\('redirect_to_login'\)[\s\S]*replace\('Login'\)/);
  assert.match(s,/<WelcomeTour page=\{WELCOME_PAGE\}/);assert.match(s,/navigate\('Register'\)/);assert.match(s,/navigate\('Login'\)/);
  assert.doesNotMatch(s,/pending_trial_opt_in|useSignUp|logout/);
  const pin=fs.readFileSync('src/screens/auth/SetPINScreen.tsx','utf8');assert.match(pin,/await setActiveTokens[\s\S]*login\(user, \{ newAccount: true \}\)/);assert.match(pin,/login\(trialResponse.data, \{ newAccount: true \}\)/);assert.doesNotMatch(pin,/JSON.stringify\(payload\)|JSON.stringify\(response.data\)/);
  const login=fs.readFileSync('src/screens/auth/LoginScreen.tsx','utf8');assert.doesNotMatch(login,/newAccount: true/);
  const root=fs.readFileSync('src/navigation/RootNavigator.tsx','utf8');assert.match(root,/isAuthenticated \? \(user\?\.id && postSignupTourOwner === user.id \?[\s\S]*PostSignupWelcomeTour[\s\S]*AppNavigator/);
  const auth=fs.readFileSync('src/stores/authStore.ts','utf8');assert.match(auth,/postSignupTourOwner: signupTourOwner\(state.postSignupTourOwner, user.id, options\?\.newAccount\)/);assert.match(auth,/logout:[\s\S]*postSignupTourOwner: null/);
});
test('preview starts at welcome and demonstrates slides without creating an account',()=>{
  const settings=fs.readFileSync('src/screens/settings/SettingsScreen.tsx','utf8');assert.match(settings,/title="Welcome tour"[\s\S]*setWelcomePreviewPage\(WELCOME_PAGE\); setWelcomePreviewVisible\(true\)/);assert.match(settings,/onPage=\{next => next === WELCOME_PAGE \? closeWelcomePreview\(\) : setWelcomePreviewPage\(next\)\}/);assert.match(settings,/onRegister=\{\(\) => setWelcomePreviewPage\(0\)\} onLogin=\{closeWelcomePreview\}/);
  const tour=fs.readFileSync('src/components/shared/WelcomeTour.tsx','utf8');assert.match(tour,/if \(reduceMotion \|\| !active\) return/);assert.match(tour,/Animated\.loop/);assert.match(tour,/animation\.stop\(\)/);assert.match(tour,/Optional SMS sync is disabled in this Beta/);assert.match(tour,/Ghana mobile number/);assert.doesNotMatch(tour,/AsyncStorage|apiClient|useAuthStore/);
});

test('phone illustration has no label competing with its navigation bar',()=>{ const tour=fs.readFileSync('src/components/shared/WelcomeTour.tsx','utf8');assert.doesNotMatch(tour,/>\s*ILLUSTRATION\s*</); });
