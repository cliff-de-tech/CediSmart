const glyphs = {
  'fast-food':'food', 'restaurant':'food', utensils:'food', bus:'transport', car:'transport',
  'phone-portrait':'phone', smartphone:'phone', home:'home', flash:'utilities', zap:'utilities',
  medical:'health', 'heart-pulse':'health', shirt:'clothing', school:'education',
  'game-controller':'entertainment', film:'entertainment', basket:'groceries', cart:'groceries',
  card:'fees', receipt:'fees', heart:'giving', people:'family', wallet:'savings', briefcase:'business',
  'ellipsis-horizontal':'other', cash:'salary', laptop:'freelance', 'trending-up':'growth',
  gift:'gift', 'stats-chart':'growth', 'add-circle':'other',
} as const;
export type CategoryGlyph = typeof glyphs[keyof typeof glyphs] | 'tag';
export function categoryGlyph(name?: string | null, icon?: string | null): CategoryGlyph {
  const key = String(icon || '').toLowerCase().replace(/-(outline|sharp)$/, '') as keyof typeof glyphs;
  if (Object.prototype.hasOwnProperty.call(glyphs, key)) return glyphs[key];
  const n = String(name || '').toLowerCase();
  if (/grocer|market|supermarket/.test(n)) return 'groceries';
  if (/food|chop|dining|restaurant/.test(n)) return 'food';
  if (/transport|trotro|fuel|ride|travel|\bcar\b/.test(n)) return 'transport';
  if (/fee|charge/.test(n)) return 'fees';
  if (/airtime|data|momo|mobile money|phone|internet/.test(n)) return 'phone';
  if (/rent|hous|home/.test(n)) return 'home';
  if (/bill|utilit|ecg|water|power|electric/.test(n)) return 'utilities';
  if (/health|medic|hospital|pharmacy/.test(n)) return 'health';
  if (/cloth|fashion|shop/.test(n)) return 'clothing';
  if (/educat|school|tuition|book/.test(n)) return 'education';
  if (/entertain|leisure|gaming|subscription/.test(n)) return 'entertainment';
  if (/family|support/.test(n)) return 'family';
  if (/tithe|church|charity|giving/.test(n)) return 'giving';
  if (/gift|allowance/.test(n)) return 'gift';
  if (/salary|wage|payroll/.test(n)) return 'salary';
  if (/freelance/.test(n)) return 'freelance';
  if (/invest|return|profit/.test(n)) return 'growth';
  if (/saving|income/.test(n)) return 'savings';
  if (/business|work|job/.test(n)) return 'business';
  if (/other|misc/.test(n)) return 'other';
  return 'tag';
}
// Stored custom colors can be arbitrary or too pale for one theme. Use a
// validated tint for decoration, and consistent high contrast glyph ink.
export function categoryTint(color: string | null | undefined, dark: boolean) {
  return /^#[0-9a-fA-F]{6}$/.test(color || '') ? color + '26' : dark ? '#ffffff19' : '#0a6e4a18';
}

export function categoryGridColumns(width: number, fontScale: number) {
  return Math.max(2, Math.min(4, Math.floor(Math.max(0, width - 48) / (88 * Math.max(1, fontScale)))));
}
