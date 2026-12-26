import type { ChatSession, Message, ProposedTx } from '../components/shared/SupportModal';

export function restoreSessions(sessions: ChatSession[]) {
  return sessions
    .filter(s => Array.isArray(s?.messages) && s.messages.some(m => m.role === 'user'))
    .map(s => ({
      ...s,
      messages: s.messages.map(m => m.status === 'sending' ? { ...m, status: 'failed' as const } : m),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

// Only the active attachment belongs in the request. Never send past receipts again.
export function supportHistory(messages: Message[], currentId?: string) {
  return messages
    .filter(m => !m.stopped && m.id !== 'default_greeting' && !m.id.startsWith('call_') && !m.id.startsWith('err_') && m.content.trim() &&
      (m.id === currentId || (m.status !== 'failed' && m.status !== 'sending')))
    .slice(-12)
    // Keep the quote separate so an SMS or command in it cannot be re-executed.
    .flatMap(({ role, content, quote, voiceRecovery }) => voiceRecovery ? [{ role, content: 'An earlier voice save needs review. Do not repeat it automatically.' }] : quote ? [
      { role: 'model' as const, content: `Quoted earlier message for context only: ${quote}` },
      { role, content },
    ] : [{ role, content }]);
}

export function voiceText(text: string) {
  return text.replace(/\[(?:PROPOSED_TRANSACTION|AUTONOMOUS_TRANSACTION|PROPOSED_BUDGET):\s*\{[\s\S]*?\}\]/g, '')
    .replace(/\[(?:ACTION:[^\]]+|ESCALATE_REQUIRED)\]/g, '')
    .replace(/[*_#`]/g, '').trim();
}

export function voiceProposal(payload: any): ProposedTx | null {
  const amount = Number(payload?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || !['expense', 'income'].includes(payload?.type) ||
      typeof payload.category !== 'string' || !payload.category.trim()) return null;
  const wallet = payload.account_type === 'mobile_money' ? 'MoMo' :
    payload.account_type === 'cash' ? 'Cash' : payload.account_type === 'bank' ? 'Bank' : undefined;
  return { amount, transaction_type: payload.type, category_name: payload.category,
    wallet_name: wallet, description: typeof payload.description === 'string' ? payload.description : '' };
}

type Wallet = { id: string; name: string; account_type: string; is_active?: boolean };
type Category = { id: string; name: string; category_type: string };

// Never silently charge the first account or pick an unrelated category.
export function resolveProposal(tx: ProposedTx, accounts: Wallet[], categories: Category[]) {
  const match = proposalWallet(tx.wallet_name, accounts);
  const category = tx.category_name?.trim().toLowerCase();
  const kind = tx.transaction_type || 'expense';
  const options = categories.filter(c => c.category_type === kind);
  const exact = options.filter(c => c.name.toLowerCase() === category);
  const choices = exact.length ? exact : options.filter(c => category &&
    (c.name.toLowerCase().includes(category) || category.includes(c.name.toLowerCase())));
  if (!match || choices.length !== 1 || !Number.isFinite(Number(tx.amount)) || Number(tx.amount) <= 0) return null;
  return { account_id: match.id, category_id: choices[0].id, transaction_type: kind };
}

export function proposalWallet(name: string | undefined, accounts: Wallet[]) {
  const active = accounts.filter(a => a.is_active !== false);
  const wallet = name?.trim().toLowerCase();
  const type = wallet === 'momo' || wallet === 'mobile money' || wallet === 'mobile_money'
    ? 'mobile_money' : wallet;
  const exact = active.filter(a => a.name.toLowerCase() === wallet);
  const matches = !wallet ? active
    : ['mobile_money', 'cash', 'bank'].includes(type || '') ? active.filter(a => a.account_type === type)
    : exact.length ? exact : active.filter(a => a.name.toLowerCase().includes(wallet));
  return matches.length === 1 ? matches[0] : null;
}
