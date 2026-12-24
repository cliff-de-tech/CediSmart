export type FinancialDataState = 'loading' | 'unavailable' | 'stale' | 'ready';

// An empty array and numeric zero are valid snapshots, unlike undefined.
// Hydrated on-device snapshots use updatedAt=1; they must be labelled until
// a verified network response refreshes them.
export function financialDataState(data: unknown, isLoading: boolean, isError: boolean, updatedAt: number): FinancialDataState {
  if (data === null || data === undefined) return isLoading && !isError ? 'loading' : 'unavailable';
  return isError || updatedAt <= 1 ? 'stale' : 'ready';
}

export function hasFinancialSnapshot(state: FinancialDataState): boolean {
  return state === 'ready' || state === 'stale';
}
