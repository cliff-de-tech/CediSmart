// Financial inputs must match the API's decimal precision and date format.
export function amountError(value: string, allowZero = false): string | undefined {
  if (!/^(?:\d+)(?:\.\d{1,2})?$/.test(value.trim()) &&
      !/^\.\d{1,2}$/.test(value.trim())) return 'Enter a valid amount (up to 2 decimal places).';
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount > 999999999999.99 || amount < 0 || (!allowZero && amount === 0))
    return allowZero ? 'Enter a balance from 0 to 999,999,999,999.99.' : 'Enter an amount greater than zero and within the allowed limit.';
}
export function localDate(d: Date): string {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function defaultAccount<T extends { id: string }>(accounts: T[], remembered: string | null): T | undefined {
  return accounts.find(account => account.id === remembered) ?? (accounts.length === 1 ? accounts[0] : undefined);
}
export function matchingSavedTransaction<T extends {client_id?: string | null}>(items: T[], clientId: string): T | undefined {
  const matches = items.filter(item => item.client_id === clientId);
  return matches.length === 1 ? matches[0] : undefined;
}
