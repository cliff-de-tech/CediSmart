export type HistoryDateRange = 'all' | 'today' | 'week' | 'month' | 'year';

export interface HistoryFilters {
  search: string;
  type: 'all' | 'income' | 'expense';
  account: string | null;
  category: string | null;
  minAmount: string;
  maxAmount: string;
  dateRange: HistoryDateRange;
}

const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function amountBound(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '';
  // Match the server's Decimal(14,2) range; no exponent, negatives or partial text.
  if (!/^(?:\d{1,12}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const [whole, fractional] = value.split('.');
  return `${whole || '0'}${fractional ? '.' + fractional : ''}`;
}

export function buildHistoryFilters(filters: HistoryFilters, now = new Date()) {
  const min = amountBound(filters.minAmount);
  const max = amountBound(filters.maxAmount);
  if (min === null || max === null || (min && max && Number(min) > Number(max))) {
    return { params: '', error: 'Enter a valid amount range (0 or more, max two decimal places). Minimum cannot exceed maximum.' };
  }

  const params = new URLSearchParams();
  if (filters.search.trim()) params.set('search', filters.search.trim().slice(0, 100));
  if (filters.type !== 'all') params.set('transaction_type', filters.type);
  if (filters.category) params.set('category_id', filters.category);
  if (filters.account) params.set('account_id', filters.account);
  if (min) params.set('min_amount', min);
  if (max) params.set('max_amount', max);

  if (filters.dateRange !== 'all') {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const start = new Date(today);
    if (filters.dateRange === 'week') start.setDate(start.getDate() - 6);
    if (filters.dateRange === 'month') start.setDate(start.getDate() - 29);
    if (filters.dateRange === 'year') start.setMonth(0, 1);
    params.set('start_date', dateKey(start));
    params.set('end_date', dateKey(today));
  }
  return { params: params.toString(), error: null };
}

export function historyPagePath(filters: string, page: number) {
  const params = new URLSearchParams(filters);
  params.set('page', String(page));
  params.set('per_page', '50');
  return `/transactions/?${params.toString()}`;
}

export interface HistoryPage<T> {
  data: T[];
  pagination: { page: number; per_page: number; total: number };
}

export function nextHistoryPage<T>(last: HistoryPage<T>): number | undefined {
  const { page, per_page, total } = last.pagination;
  return page * per_page < total ? page + 1 : undefined;
}

export function flattenHistoryPages<T extends { id: string }>(pages: HistoryPage<T>[]): T[] {
  const seen = new Set<string>();
  return pages.flatMap(page => page.data.filter(item => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }));
}
