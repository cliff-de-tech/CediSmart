import { profileGet, profilePatch } from '../api/client';

export type SmartCategoryNotice = {
  id: string;
  amount: string;
  transaction_type: 'income' | 'expense';
  transaction_date: string;
  description: string | null;
  category_id: string;
  category_name: string;
  status: 'categorized' | 'needs_review' | 'edited';
  reason: string;
  created_category: boolean;
  initial_category_name: string;
  initial_reason: string;
  can_remember: boolean;
  can_undo: boolean;
  is_legacy: boolean;
};
export type SmartCategoryPage = { items: SmartCategoryNotice[]; has_more: boolean };
export type CategoryOption = { id: string; name: string; color: string | null; icon: string | null };
export type CategoryChange =
  | { category_id: string; remember: boolean }
  | { new_category_name: string; remember: boolean }
  | { undo: true };

const root = '/transactions/smart-categories';
export const SMART_PAGE_SIZE = 30;
export const smartCategoryQueryKey = (owner: string | undefined) => ['transactions', 'smart-category-activity', owner] as const;
export async function loadSmartCategories(owner: string, offset: number, signal?: AbortSignal) {
  const r = await profileGet<SmartCategoryPage>(owner, root + '/activity', {
    params: { offset, limit: SMART_PAGE_SIZE }, signal,
  });
  return r.data;
}
export async function reviewSmartCategory(owner: string, notice: SmartCategoryNotice, change: CategoryChange) {
  // The server rejects monetary/other fields, stale categories and foreign profile IDs.
  const r = await profilePatch<SmartCategoryNotice>(owner, root + '/' + notice.id, {
    expected_category_id: notice.category_id, ...change,
  });
  return r.data;
}
export function uniqueNotices(pages: SmartCategoryPage[]) {
  const byId = new Map<string, SmartCategoryNotice>();
  for (const page of pages) for (const row of page.items) if (!byId.has(row.id)) byId.set(row.id, row);
  return [...byId.values()];
}
export function smartNoticeTitle(row: SmartCategoryNotice) {
  if (row.status === 'needs_review') return 'Category needs review';
  if (row.status === 'edited') return 'Category updated · ' + row.category_name;
  return (row.created_category ? 'Created category · ' : 'Auto-categorized · ') + row.category_name;
}
