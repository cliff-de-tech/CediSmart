export function adjacentMonth(date: Date, offset: number) {
  // The 31st must not roll past February when the user selects previous/next.
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

export type ReportCategory = { id: string; name: string; color?: string | null; icon?: string | null; amount: string; percentage: string };
export type ReportSummary = { total_income: string; total_expense: string; net: string; top_expense_category?: { name: string; amount: string } | null };
export function reportNumber(value: unknown): number | undefined {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && value.trim() === '')) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}
export function topExpenseCategories(categories: ReportCategory[] | undefined) {
  return (Array.isArray(categories) ? categories : []).filter(c => typeof c.name === 'string' && (reportNumber(c.amount) ?? 0) > 0)
    .sort((a, b) => Number(b.amount) - Number(a.amount) || a.name.localeCompare(b.name));
}
export function monthlyTakeaway(summary: ReportSummary | undefined, month: string, format: (value: number | string) => string, hidden: boolean) {
  const income = reportNumber(summary?.total_income), spent = reportNumber(summary?.total_expense), net = reportNumber(summary?.net);
  if (income === undefined || spent === undefined || net === undefined || income < 0 || spent < 0) return undefined;
  if (spent === 0 && income === 0) return `No income or spending recorded for ${month} yet. Add an expense or income on Home to get started.`;
  if (hidden) return `Your recorded activity for ${month} is ready. Turn off privacy mode to see amounts.`;
  if (spent === 0) return `You recorded ${format(income)} in income and no spending for ${month}. Add an expense on Home when you make one.`;
  const top = summary?.top_expense_category;
  if (top && typeof top.name === 'string' && (reportNumber(top.amount) ?? 0) > 0) {
    return `${top.name} was your largest recorded expense category in ${month}, out of ${format(spent)} spent in total.`;
  }
  return `You recorded ${format(spent)} in spending and ${format(income)} in income for ${month}.`;
}
