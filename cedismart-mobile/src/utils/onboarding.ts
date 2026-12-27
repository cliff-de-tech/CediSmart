export const WELCOME_PAGE = 3;
export function tourPage(current: number, action: 'next' | 'back' | 'skip') {
  if (action === 'skip') return WELCOME_PAGE;
  return Math.min(WELCOME_PAGE, Math.max(0, current + (action === 'next' ? 1 : -1)));
}
// Only successful account creation opts into the introduction. Same-owner
// session refresh preserves it; login/profile switches never inherit it.
export function signupTourOwner(current: string | null, next: string, newAccount = false) {
  return newAccount ? next : current === next ? current : null;
}
