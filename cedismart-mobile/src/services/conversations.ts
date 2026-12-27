import type { ChatSession, Message } from '../components/shared/SupportModal';
import { voiceText } from './supportUi';

export type CloudLine = Pick<Message, 'id' | 'role' | 'content'>;
export type CloudChat = { id: string; messages: CloudLine[]; createdAt: number; updatedAt: number; pinned: boolean; deleted: boolean };

export function transcript(messages: Message[]): CloudLine[] {
  return messages.filter(m => m.id !== 'default_greeting' && !/^(err_|call_|diag_|esc_|resolved_)/.test(m.id) && !m.stopped &&
    (!m.status || m.status === 'sent')).slice(-200).map(({ id, role, content }) => ({
      id, role, content: voiceText(content).replace(/^\[Attached: [^\]]+\]\s*/, '').slice(0, 16000).trim(),
    })).filter(m => !!m.content && !/^(data:|file:|content:)/i.test(m.content));
}

export function reconcile(local: ChatSession[], cloud: CloudChat[]): ChatSession[] {
  const merged = new Map(local.map(s => [s.id, s]));
  for (const thread of cloud) {
    if (thread.deleted) { merged.delete(thread.id); continue; }
    const previous = merged.get(thread.id);
    // Preserve local receipt references and reviewed cards. Remote text never creates actions.
    const pending = new Map(previous?.messages.map(m => [m.id, m]));
    const lines = thread.messages.map(m => {
      const original = pending.get(m.id);
      pending.delete(m.id);
      return original ?? { ...m, status: 'sent' as const };
    });
    // The server retains the last 200 lines. Older local history belongs
    // before that window, never after the most recent assistant reply.
    const start = previous?.messages.findIndex(m => m.id === thread.messages[0]?.id) ?? -1;
    const older = start > 0 ? previous!.messages.slice(0,start).filter(m =>
      m.id !== 'default_greeting' && pending.delete(m.id)) : [];
    const greeting = pending.get('default_greeting');
    pending.delete('default_greeting');
    // A call card stays next to its last turn when later messages arrive from another device.
    const ordered: Message[] = [...older, ...lines, ...pending.values()];
    for (const card of [...pending.values()]) {
      const lastId = card.call?.ids.at(-1);
      if (!lastId) continue;
      const anchor = ordered.findIndex(m => m.id === lastId);
      const at = ordered.indexOf(card);
      if (anchor >= 0 && at > anchor + 1) {
        ordered.splice(at, 1);
        ordered.splice(anchor + 1, 0, card);
      }
    }
    const title = thread.messages.find(m => m.role === 'user')?.content || 'Conversation';
    merged.set(thread.id, {
      id: thread.id, title: previous?.title || title.slice(0, 48), pinned: thread.pinned,
      createdAt: thread.createdAt, updatedAt: thread.updatedAt,
      messages: [...(greeting ? [greeting] : []), ...ordered],
    });
  }
  return [...merged.values()].sort((a,b) => b.updatedAt - a.updatedAt);
}
