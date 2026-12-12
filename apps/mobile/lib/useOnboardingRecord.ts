/**
 * Server-side record of first-run completion
 * (`user_preferences.completedOnboardingAt`). The local SecureStore flag
 * is wiped on every sign-out, so this record is what keeps a returning
 * user out of the wizard (see `app/index.tsx`).
 *
 * `useRecordOnboarding` is the write, used by the wizard's finish.
 * `useOnboardingRecordSync` heals a missed write: if the wizard finished
 * offline, or the account predates the column and the backfill didn't
 * cover it, the next signed-in session in the tabs records it once.
 */

import React from 'react';
import { trpc } from './trpc';
import { useAuth } from './auth';

export function useRecordOnboarding(): () => void {
  const utils = trpc.useUtils();
  const { mutate } = trpc.preferences.completeOnboarding.useMutation({
    // Background write; no success buzz at the end of the wizard.
    meta: { haptic: false },
    onSuccess: () => {
      void utils.preferences.get.invalidate();
    },
  });
  return React.useCallback(() => {
    mutate(undefined, { onError: () => undefined });
  }, [mutate]);
}

export function useOnboardingRecordSync(): void {
  const { user, isFirstRun } = useAuth();
  const record = useRecordOnboarding();
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: !!user && !isFirstRun,
    staleTime: 5 * 60_000,
  });
  // Cached data is fine here: the write is idempotent (keeps the first
  // timestamp), so a stale null costs one no-op request at most.
  const missing =
    prefsQuery.data != null &&
    prefsQuery.data.preferences?.completedOnboardingAt == null;
  const sentRef = React.useRef(false);

  React.useEffect(() => {
    if (!missing || sentRef.current) return;
    sentRef.current = true;
    record();
  }, [missing, record]);
}
