export const ONBOARDING_KEY = 'cedismart.welcome-tour.v1';
export const WELCOME_PAGE = 3;
export function initialWelcomePage(visited: string | null | undefined) {
  return visited === 'true' ? WELCOME_PAGE : 0;
}
export function tourPage(current: number, action: 'next' | 'back' | 'skip') {
  if (action === 'skip') return WELCOME_PAGE;
  return Math.min(WELCOME_PAGE, Math.max(0, current + (action === 'next' ? 1 : -1)));
}
