export const SETTINGS_SECTIONS = [
  ['profile', 'Profile'], ['accounts', 'Tracked accounts'], ['appearance', 'Appearance'],
  ['security', 'Security'], ['notifications', 'Notifications'], ['data', 'Data & storage'],
  ['guides', 'Guides'], ['support', 'Support'], ['updates', 'App & system'], ['actions', 'Account actions'],
] as const;
export type SettingsSection = typeof SETTINGS_SECTIONS[number][0];
export function sectionScrollOffset(offsets: Partial<Record<SettingsSection, number>>, section: SettingsSection): number | undefined {
  const offset = offsets[section];
  return typeof offset === 'number' && Number.isFinite(offset) ? Math.max(0, offset - 8) : undefined;
}
