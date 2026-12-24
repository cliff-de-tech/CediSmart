const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { QueryClient, InfiniteQueryObserver } = require('@tanstack/query-core');

const code = ts.transpileModule(readFileSync(resolve(__dirname, '../src/utils/historyFilters.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const helper = { exports: {} };
vm.runInNewContext(code, { module: helper, exports: helper.exports, URLSearchParams, Set, Date });
const { buildHistoryFilters, historyPagePath, nextHistoryPage, flattenHistoryPages } = helper.exports;
const basic = { search: '', type: 'all', account: null, category: null, minAmount: '', maxAmount: '', dateRange: 'all' };

test('history paths pass every active filter to the server before pagination', () => {
  const built = buildHistoryFilters({ ...basic, search: '  wallet  ', account: 'acct', category: 'food', type: 'expense', minAmount: '.5', maxAmount: '10.99', dateRange: 'week' }, new Date(2026, 0, 3));
  assert.equal(built.error, null);
  const params = new URLSearchParams(historyPagePath(built.params, 2).split('?')[1]);
  const expected = { search: 'wallet', account_id: 'acct', category_id: 'food', transaction_type: 'expense', min_amount: '0.5', max_amount: '10.99', start_date: '2025-12-28', end_date: '2026-01-03', page: '2', per_page: '50' };
  assert.deepEqual(Object.fromEntries(params), expected);
});

test('history ranges are inclusive and respect local calendar dates', () => {
  const now = new Date(2026, 2, 1, 23, 50);
  for (const [dateRange, start] of [['today', '2026-03-01'], ['month', '2026-01-31'], ['year', '2026-01-01']]) {
    const { params, error } = buildHistoryFilters({ ...basic, dateRange }, now);
    assert.equal(error, null);
    const parsed = new URLSearchParams(params);
    assert.equal(parsed.get('start_date'), start);
    assert.equal(parsed.get('end_date'), '2026-03-01');
  }
  assert.equal(buildHistoryFilters(basic, now).params, '');
});

test('invalid, negative or inverted amount bounds do not form requests', () => {
  for (const bounds of [{ minAmount: 'a' }, { minAmount: '1e3' }, { minAmount: '-1' }, { minAmount: '2.001' }, { minAmount: '1000000000000' }, { minAmount: '20', maxAmount: '10' }]) {
    const result = buildHistoryFilters({ ...basic, ...bounds });
    assert.ok(result.error);
    assert.equal(result.params, '');
  }
});

test('next-page decisions follow server pagination, even for an empty page', () => {
  assert.equal(nextHistoryPage({ data: [], pagination: { page: 1, per_page: 50, total: 51 } }), 2);
  assert.equal(nextHistoryPage({ data: [], pagination: { page: 2, per_page: 50, total: 51 } }), undefined);
  const rows = flattenHistoryPages([{ data: [{ id: '1' }, { id: '2' }] }, { data: [{ id: '2' }, { id: '3' }] }]);
  assert.deepEqual(Array.from(rows, row => row.id), ['1', '2', '3']);
});

test('in-flight old page cannot leak into new filter or profile key', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let completeOld;
  const first = { data: [{ id: 'old-first' }], pagination: { page: 1, per_page: 50, total: 51 } };
  const oldOpts = {
    queryKey: ['transactions', 'all', 'profile-a', 'search=old', null],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => pageParam === 1 ? Promise.resolve(first) : new Promise(resolve => {
      void signal;
      completeOld = resolve;
    }),
    getNextPageParam: nextHistoryPage,
  };
  const observer = new InfiniteQueryObserver(client, oldOpts);
  const unsubscribe = observer.subscribe(() => {});
  await observer.refetch();
  const fetchOldPage = observer.fetchNextPage();
  await Promise.resolve();
  assert.ok(completeOld);
  const newOpts = {
    ...oldOpts,
    queryKey: ['transactions', 'all', 'profile-b', 'search=new', null],
    queryFn: async () => ({ data: [{ id: 'new-first' }], pagination: { page: 1, per_page: 50, total: 1 } }),
  };
  observer.setOptions(newOpts);
  await observer.refetch();
  completeOld({ data: [{ id: 'old-second' }], pagination: { page: 2, per_page: 50, total: 51 } });
  await fetchOldPage;
  assert.deepEqual(Array.from(flattenHistoryPages(observer.getCurrentResult().data.pages), row => row.id), ['new-first']);
  unsubscribe();
  client.clear();
});
