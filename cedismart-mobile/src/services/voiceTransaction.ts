export type VoiceSavePayload = {
  client_id: string;
  account_id: string;
  category_id: string;
  amount: number;
  transaction_type: 'income' | 'expense';
  description: string;
  transaction_date: string;
  notes: string;
};

export function matchesVoiceSave(row: any, payload: VoiceSavePayload): boolean {
  return row?.client_id === payload.client_id
    && row?.account?.id === payload.account_id && row?.category?.id === payload.category_id
    && Number(row?.amount) === payload.amount && row?.transaction_type === payload.transaction_type
    && row?.transaction_date === payload.transaction_date;
}

// A timeout is not proof of failure. Look up the existing reference; never
// issue another POST automatically or generate a replacement reference.
export async function tryVoiceSave(
  payload: VoiceSavePayload,
  post: (payload: VoiceSavePayload) => Promise<unknown>,
  find: (clientId: string) => Promise<unknown>,
  current: () => boolean,
): Promise<'saved' | 'unconfirmed'> {
  if (!current()) return 'unconfirmed';
  try {
    await post(payload);
    return 'saved';
  } catch {
    if (!current()) return 'unconfirmed';
    try {
      const rows = await find(payload.client_id);
      if (Array.isArray(rows) && rows.some(row => matchesVoiceSave(row, payload))) return 'saved';
    } catch {}
    return 'unconfirmed';
  }
}
