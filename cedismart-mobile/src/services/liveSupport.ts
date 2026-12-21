// Interim speech and text are display-only. Only final provider responses can carry actions.
export function isInterruption(transcript: string, reply: string) {
  const words = (text: string) => text.toLowerCase().match(/[a-zɛɔŋ0-9]+/g) || [];
  const spoken = new Set<string>(words(reply));
  const incoming = words(transcript);
  const different = incoming.filter(word => !spoken.has(word) && word.length > 1);
  if (!different.length || different.length < incoming.length / 2) return false;
  return different.length >= 2 || /^(stop|wait|pause|no|cancel|hey|hi|hello|sorry|hold|enough)$/.test(different[0]);
}

export function privateText(value: string, hide: boolean) {
  if (!hide) return value;
  // Also cover amounts spoken as words in English transcripts.
  return value.replace(/\b(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|point|and)[\s-]+){1,20}(?:ghana\s+)?(?:cedis?|pesewas?)\b/gi, '••••')
    .replace(/(?:GH[₵¢]|GHS|[₵¢$])?\s*\d+(?:[.,:/-]\d+)*(?:\s*(?:ghana\s+)?(?:cedis?|pesewas?|GHS|%))?/gi,
    match => (match.startsWith(' ') ? ' ' : '') + '••••');
}

export function safeDelta(text: string) {
  // Hold partial tags, JSON and Markdown links until the final structured message arrives.
  return text.split('[')[0].replace(/[*_`#]/g, '').trim();
}

export class ReplyStream {
  private line = '';
  private draft = '';
  private result = '';
  constructor(private onText: (next: string) => void) {}
  append(bytes: string) {
    const lines = (this.line + bytes).split('\n');
    this.line = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (typeof event.delta === 'string') {
        this.draft = event.delta ? this.draft + event.delta : '';
        this.onText(safeDelta(this.draft));
      }
      if (typeof event.response === 'string') this.result = event.response;
    }
  }
  finish() {
    this.append('\n');
    if (!this.result.trim()) throw new Error('Reply interrupted');
    return this.result;
  }
}

export type InsightMode = 'Spending' | 'Trends' | 'Budgets';

export function topicFor(text: string): InsightMode | null {
  if (/budget|limit|overspent/i.test(text)) return 'Budgets';
  if (/trend|month|compar/i.test(text)) return 'Trends';
  if (/spend|spent|expenses?|saving|save money|breakdown/i.test(text)) return 'Spending';
  return null;
}

export function suggestions(text: string, auth: boolean) {
  if (auth) return /pin/i.test(text) ? ['How do I reset my PIN?', 'How can I protect my account?']
    : ['What if the code expires?', 'How do I get another code?'];
  if (/sms|momo|wallet/i.test(text)) return ['How do I verify the balance?', 'Show my spending this week'];
  if (/budget|overspent/i.test(text)) return ['Which category is closest to its limit?', 'How can I stay on track?'];
  if (topicFor(text)) return ['Compare my last two months', 'Where could I cut back?'];
  if (/income|balance/i.test(text)) return ['How much can I spend today?', 'Show my current budgets'];
  return ['What are my next steps?', 'Show my spending this week'];
}

export function weekRanges(today: Date) {
  // Ghana uses UTC year-round. Compare the same weekdays in each week.
  const fromMonday = (today.getUTCDay() + 6) % 7;
  const day = (offset: number) => new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10);
  return { start: day(-fromMonday), end: day(0), previousStart: day(-fromMonday - 7), previousEnd: day(-7) };
}

export function weekComparison(current: number, prior: number) {
  if (!Number.isFinite(prior) || prior < 0 || !Number.isFinite(current)) return '';
  if (!prior) return current ? 'No spending in the same period last week' : 'No spending in either period';
  const change = Math.round((current - prior) * 100 / prior);
  return change ? `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than the same days last week`
    : 'About the same as last week';
}
