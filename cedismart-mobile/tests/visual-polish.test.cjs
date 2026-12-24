const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(name) {
  const exports = {};
  const js = ts.transpileModule(fs.readFileSync(`src/utils/${name}.ts`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { exports, Date });
  return exports;
}
const {budgetWarnings, plannedDailyAllowance} = load('budgetPresentation');
const {categoryGlyph, categoryTint, categoryGridColumns} = load('categoryPresentation');
const {adjacentMonth, topExpenseCategories, reportNumber, monthlyTakeaway} = load('reportPresentation');
const {SETTINGS_SECTIONS,sectionScrollOffset,visibleSettingsSections} = load('settingsNavigation');
const now = new Date(2026,11,24);
const budget = (id, percent, alert=80, period={year:2026,month:12}) => ({id, category:{name:id},budgeted_amount:'100',spent_amount:String(percent),percentage_used: String(percent),alert_at_percent:alert,period});

test('Home has no warning for healthy, disabled, stale or different month budgets; exact individual thresholds apply',()=>{
  const rows=[budget('Food',79),budget('MoMo',20,25),budget('Transport',90,95),budget('Old',120,80,{year:2026,month:11})];
  assert.equal(budgetWarnings(rows,true,80,now).length,0);
  assert.equal(budgetWarnings([budget('Food',120)],false,80,now).length,0);
  const warnings=budgetWarnings([budget('Food',80),budget('Transport',120),budget('Airtime',25,25)],true,80,now);
  assert.deepEqual(Array.from(warnings,w=>[w.name,w.over]),[['Transport',true],['Food',false],['Airtime',false]]);
  assert.equal(budgetWarnings([{...budget('Invalid',120),budgeted_amount:'0'}],true,80,now).length,0);
  assert.equal(budgetWarnings([budget('Threshold',70,undefined)],true,80,now).length,0);
});
test('daily allowance stays available in Budgets, excludes untrusted data and includes today',()=>{
  const v=plannedDailyAllowance([budget('Food',20),budget('Transport',60)],now);
  assert.equal(v.daysLeft,8); assert.equal(v.remaining,120); assert.equal(v.perDay,15);
  assert.equal(plannedDailyAllowance([budget('Over',150)],now).perDay,0);
  assert.equal(plannedDailyAllowance([],now),undefined);
  assert.equal(plannedDailyAllowance([{...budget('Invalid',1),spent_amount:'none'}],now),undefined);
  assert.equal(plannedDailyAllowance([budget('Old',20,80,{year:2026,month:11})],now),undefined);
  assert.equal(plannedDailyAllowance([budget('Food',20,80,{year:2028,month:2})],new Date(2028,1,29)).daysLeft,1);
});
test('category glyphs distinguish common Ghanaian expenses and respect validated seed icons',()=>{
  for (const [name,icon,expected] of [['Food & Chop','fast-food-outline','food'],['Groceries','basket-outline','groceries'],['Transport & Trotro','bus-outline','transport'],['Mobile Money Fees','card-outline','fees'],['Family Support','people-outline','family'],['Church & Giving','heart-outline','giving'],['Salary','cash-outline','salary'],['Freelance','laptop-outline','freelance'],['Other Expense','ellipsis-horizontal-outline','other']]) assert.equal(categoryGlyph(name,icon),expected);
  assert.equal(categoryGlyph('Tithe'), 'giving');
  assert.equal(categoryGlyph('Unknown','__proto__'),'tag');
  assert.equal(categoryTint('#FF8800',false),'#FF880026');
  assert.equal(categoryTint('bad-color',false),'#0a6e4a18');
  assert.equal(categoryGridColumns(320,1),3); assert.equal(categoryGridColumns(412,1),4); assert.equal(categoryGridColumns(360,1.8),2);
});
test('month selector never skips February or breaks across New Year',()=>{
  const next=adjacentMonth(new Date(2026,0,31),1); assert.equal(next.getMonth(),1); assert.equal(next.getDate(),1);
  const last=adjacentMonth(new Date(2026,0,31),-1); assert.equal(last.getFullYear(),2025); assert.equal(last.getMonth(),11);
});
test('reports never present missing data as zero and privacy does not reveal amounts or comparisons',()=>{
  const fmt=n=>`GH₵${n}`;
  assert.equal(reportNumber(null),undefined); assert.equal(reportNumber(''),undefined); assert.equal(reportNumber('0'),0);
  assert.equal(monthlyTakeaway(undefined,'December',fmt,false),undefined);
  assert.equal(monthlyTakeaway({total_income:'0',total_expense:'0',net:'0'},'December',fmt,false).includes('No income or spending recorded'),true);
  const summary={total_income:'100',total_expense:'130',net:'-30',top_expense_category:{name:'Food',amount:'100'}};
  assert.match(monthlyTakeaway(summary,'December',fmt,false),/Food.*GH₵130/);
  assert.doesNotMatch(monthlyTakeaway(summary,'December',fmt,true),/100|130|30|GH₵|Food/);
  assert.deepEqual(Array.from(topExpenseCategories([{name:'A',amount:'1'},{name:'B',amount:'5'},{name:'C',amount:'0'},{name:'Invalid',amount:'NaN'}]), c=>c.name),['B','A']);
});
test('all settings section shortcuts have actual measured scroll anchors',()=>{
  const source=fs.readFileSync('src/screens/settings/SettingsScreen.tsx','utf8');
  assert.equal(new Set(Array.from(SETTINGS_SECTIONS,x=>x[0])).size, 10);
  for (const [key] of SETTINGS_SECTIONS) assert.ok(source.includes(`recordSection('${key}')`),key);
  assert.equal(sectionScrollOffset({updates:1290},'updates'),1282);
  assert.equal(sectionScrollOffset({profile:2},'profile'),0);
  assert.equal(sectionScrollOffset({},'actions'),undefined);
  assert.match(source,/animated: !reduceMotion/);
  assert.match(source,/accessibilityLabel="Search settings"/);
});
test('Home only includes warning, budget allowance remains in Budgets, and preview release notes describe the change',()=>{
  const home=fs.readFileSync('src/screens/dashboard/DashboardScreen.tsx','utf8');
  const budgets=fs.readFileSync('src/screens/budgets/BudgetsScreen.tsx','utf8');
  const reports=fs.readFileSync('src/screens/reports/ReportsScreen.tsx','utf8');
  const notes=fs.readFileSync('src/components/shared/ActivityCenter.tsx','utf8');
  assert.doesNotMatch(home,/Monthly Budgets Section|const BudgetCard|Safe to Spend Today Dynamic Budget Metric/);
  assert.match(home,/budgetsState === 'ready' && budgetPrefs\?\.owner === user\?\.id/);
  assert.match(home,/onPress=\{\(\) => navigation\.navigate\('BudgetsTab'\)\}/);
  assert.match(budgets,/Planned daily allowance/); assert.match(budgets,/not your available cash balance/);
  assert.ok(reports.indexOf('Monthly takeaway')<reports.indexOf('Where your money went'));
  assert.ok(reports.indexOf('Where your money went')<reports.indexOf('Spending over six months'));
  assert.match(reports,/Income minus spending/); assert.match(reports,/isAnimated=\{!reduceMotion\}/);
  assert.match(notes,/A cleaner Home/); assert.match(notes,/Easier navigation and readability/);
});

test('transaction details have accessible activation and a privacy-safe label, with reduced motion honored',()=>{
  const card=fs.readFileSync('src/components/shared/SwipeableTransactionCard.tsx','utf8');
  const home=fs.readFileSync('src/screens/dashboard/DashboardScreen.tsx','utf8');
  assert.match(card,/accessibilityRole="button" accessibilityLabel=\{accessibilityLabel\}/);
  assert.match(card,/onAccessibilityAction=.*actionName === 'activate'/);
  assert.match(card,/onAccessibilityTap=\{onPress\}/);
  assert.match(card,/reduceMotion: ReduceMotion.System/);
  assert.match(home,/hideBalances \? 'amount hidden' : formatGHS\(item.amount\)/);
});

test('Settings shows four section shortcuts initially and can reveal or collapse the remaining six',()=>{
  const source=fs.readFileSync('src/screens/settings/SettingsScreen.tsx','utf8');
  const notes=fs.readFileSync('src/components/shared/ActivityCenter.tsx','utf8');
  assert.deepEqual(Array.from(visibleSettingsSections(false),s=>s[0]),['profile','accounts','appearance','security']);
  assert.deepEqual(Array.from(visibleSettingsSections(true),s=>s[0]),Array.from(SETTINGS_SECTIONS,s=>s[0]));
  assert.equal(visibleSettingsSections(false).length,4);
  assert.match(source,/\[sectionsExpanded, setSectionsExpanded\] = useState\(false\)/);
  assert.match(source,/visibleSettingsSections\(sectionsExpanded\)\.map/);
  assert.match(source,/setSectionsExpanded\(expanded => !expanded\)/);
  assert.match(source,/accessibilityState=\{\{ expanded: sectionsExpanded \}\}/);
  assert.match(notes,/Less clutter in Settings/);
});
