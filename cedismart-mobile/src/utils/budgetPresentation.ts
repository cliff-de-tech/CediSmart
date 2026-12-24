export type BudgetProgress = {
  id: string;
  budgeted_amount: string;
  spent_amount: string;
  percentage_used: number;
  alert_at_percent?: number;
  category?: { name: string };
  period?: { year: number; month: number };
};
export type BudgetWarning = { id: string; name: string; percent: number; over: boolean };

export function budgetWarnings(budgets: BudgetProgress[] | undefined, enabled: boolean, defaultThreshold: number, now = new Date()): BudgetWarning[] {
  if (!enabled || !Array.isArray(budgets)) return [];
  const fallback = Number.isFinite(defaultThreshold) && defaultThreshold >= 50 && defaultThreshold <= 100 ? defaultThreshold : 80;
  return budgets.flatMap(b => {
    if (b.period && (b.period.year !== now.getFullYear() || b.period.month !== now.getMonth() + 1)) return [];
    const percent = Number(b.percentage_used);
    const amount = Number(b.budgeted_amount);
    const limit = Number(b.alert_at_percent);
    const threshold = Number.isFinite(limit) && limit >= 1 && limit <= 100 ? limit : fallback;
    if (!Number.isFinite(percent) || !Number.isFinite(amount) || amount <= 0 || percent < threshold) return [];
    return [{ id: b.id, name: b.category?.name || 'Budget', percent, over: percent >= 100 }];
  }).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
}

// This is a planned allowance from recorded category budgets, not bank cash.
// Use the current month's actual remaining days, inclusive of today.
export function plannedDailyAllowance(budgets: BudgetProgress[] | undefined, now = new Date()) {
  if (!Array.isArray(budgets) || !budgets.length) return undefined;
  let budgeted = 0, spent = 0;
  for (const b of budgets) {
    if (b.period && (b.period.year !== now.getFullYear() || b.period.month !== now.getMonth() + 1)) return undefined;
    const limit = Number(b.budgeted_amount), used = Number(b.spent_amount);
    if (!Number.isFinite(limit) || !Number.isFinite(used) || limit <= 0 || used < 0) return undefined;
    budgeted += limit; spent += used;
  }
  const remaining = Math.max(0, budgeted - spent);
  const daysLeft = Math.max(1, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1);
  return { budgeted, spent, remaining, daysLeft, perDay: remaining / daysLeft };
}
