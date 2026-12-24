import { profileGet } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import type { StatementData } from '../utils/statementGenerator';

function amount(value: unknown) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '' || !Number.isFinite(Number(value))) {
    throw new Error('Invalid amount in statement');
  }
  return Number(value);
}

export async function fetchTransactionPages(owner: string, params: Record<string, string> = {}): Promise<any[]> {
  let total: number | undefined;
  const rows: any[] = [];
  const ids = new Set<string>();
  for (let page = 1; page <= 100; page++) {
    const { data: payload } = await profileGet(owner, '/transactions/', { params: { ...params, page, per_page: 100 } });
    const count = payload?.pagination?.total;
    if (!Array.isArray(payload?.data) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 ||
        (total !== undefined && count !== total) || payload.data.length > 100) throw new Error('History changed');
    total = count;
    for (const row of payload.data) {
      if (typeof row?.id !== 'string' || ids.has(row.id)) throw new Error('History changed');
      ids.add(row.id);
      rows.push(row);
    }
    if (rows.length === count) return rows;
    if (rows.length > count || payload.data.length === 0) throw new Error('Incomplete history');
  }
  throw new Error('Too many transactions to export at once');
}

export async function loadMonthlyStatement(owner: string, year: number, month: number): Promise<StatementData> {
  const local = useAuthStore.getState().user;
  if (!local || local.id !== owner) throw new Error('Account changed');
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;
  const start_date = monthStr + '-01';
  const end_date = monthStr + '-' + String(new Date(year, month, 0).getDate()).padStart(2, '0');
  const [sum, cat, transactions] = await Promise.all([
    profileGet(owner, '/reports/monthly', { params: { year, month } }),
    profileGet(owner, '/reports/categories', { params: { start_date, end_date, transaction_type: 'expense' } }),
    fetchTransactionPages(owner, { start_date, end_date }),
  ]);
  const summary = sum.data;
  if (summary?.period !== monthStr || summary.transaction_count !== transactions.length ||
      !Array.isArray(cat.data?.categories)) throw new Error('Statement changed while loading');
  const totalIncome = amount(summary.total_income);
  const totalExpense = amount(summary.total_expense);
  const netSavings = amount(summary.net);
  if (useAuthStore.getState().user?.id !== owner) throw new Error('Account changed');
  return {
    userName: local.full_name || 'CediSmart Member',
    userPhone: local.phone || '', monthName: new Date(year, month - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' }),
    totalIncome, totalExpense, netSavings, savingsRate: totalIncome > 0 ? netSavings * 100 / totalIncome : 0,
    categoryBreakdown: cat.data.categories.map((c: any) => ({ name: c.name, amount: amount(c.amount), percentage: amount(c.percentage) })),
    transactions: transactions.map(t => {
      if (typeof t.transaction_date !== 'string' || !t.transaction_date.startsWith(monthStr + '-') ||
          !['income','expense','transfer'].includes(t.transaction_type)) throw new Error('Invalid transaction in statement');
      return { date: t.transaction_date, description: t.description || t.category?.name || 'Transaction',
        category: t.category?.name || 'General', account: t.account?.name || 'Wallet', type: t.transaction_type, amount: amount(t.amount) };
    }),
  };
}
