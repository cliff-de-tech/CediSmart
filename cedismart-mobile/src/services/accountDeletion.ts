// The exact confirmation phrase and selected profile are checked here as
// well as in the UI, so an accidental press cannot issue a deletion request.
export const DELETE_ACCOUNT_CONFIRMATION = 'DELETE';

export type AccountDeletionTarget = { id: string; phone: string; full_name?: string };

export type AccountDeletionResult =
  | 'invalid-confirmation'
  | 'profile-changed'
  | 'in-progress'
  | 'failed'
  | 'deleted'
  | 'deleted-with-cleanup-warning';

type AccountDeletionDependencies = {
  getActiveProfile: () => AccountDeletionTarget | null;
  deleteRemoteProfile: (ownerId: string) => Promise<unknown>;
  clearOwnerQueue: (ownerId: string) => Promise<void>;
  purgeOwnerReadCache: (ownerId: string) => Promise<void> | void;
  removeSavedProfile: (phone: string) => Promise<void>;
  clearLastLoginIfMatches: (phone: string) => Promise<void>;
};

export function createAccountDeletionController() {
  let inFlight = false;

  return {
    isBusy: () => inFlight,
    async confirm(
      confirmation: string,
      target: AccountDeletionTarget,
      deps: AccountDeletionDependencies,
    ): Promise<AccountDeletionResult> {
      if (inFlight) return 'in-progress';
      if (confirmation !== DELETE_ACCOUNT_CONFIRMATION) return 'invalid-confirmation';

      const active = deps.getActiveProfile();
      if (!target.id || !target.phone || active?.id !== target.id || active.phone !== target.phone) {
        return 'profile-changed';
      }

      inFlight = true;
      try {
        try {
          // This callback pins the auth token to target.id. Never send this
          // destructive request through an unscoped, dynamically switched session.
          await deps.deleteRemoteProfile(target.id);
        } catch {
          // A failed or ambiguous network response must not discard local data.
          return 'failed';
        }

        // Only clean up the owner confirmed by the server. Keep other profiles
        // and quarantined legacy entries intact, including if a cleanup fails.
        // Run all cleanup steps even when a previous step rejects.
        let cleanupFailed = false;
        for (const cleanup of [
          () => deps.clearOwnerQueue(target.id),
          () => deps.purgeOwnerReadCache(target.id),
          () => deps.removeSavedProfile(target.phone),
          () => deps.clearLastLoginIfMatches(target.phone),
        ]) {
          try { await cleanup(); } catch { cleanupFailed = true; }
        }

        return cleanupFailed ? 'deleted-with-cleanup-warning' : 'deleted';
      } finally {
        inFlight = false;
      }
    },
  };
}
