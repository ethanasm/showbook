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
 * `useLeaveWizardIfOnboarded` covers the gate falling back to the wizard
 * (slow or offline launch): if the server answer arrives while the user
 * is in the wizard and says done, it skips them into the tabs.
 */

import React from 'react';
import { useRouter } from 'expo-router';
import { trpc } from './trpc';
import { useAuth } from './auth';

export function useRecordOnboarding(): () => void {
  const utils = trpc.useUtils();
  const { mutate } = trpc.preferences.completeOnboarding.useMutation({
    // Background write; no buzz at the end of the wizard, even offline.
    meta: { haptic: false },
    onError: () => {
      // Drop the optimistic value so the sync can retry from real data.
      void utils.preferences.get.invalidate();
    },
  });
  return React.useCallback(() => {
    // Mark the cached preferences done first, so the sync in the tabs
    // doesn't see the welcome screen's prefetched null and send a second
    // request while this one is in flight.
    utils.preferences.get.setData(undefined, (old) =>
      old?.preferences
        ? {
            ...old,
            preferences: {
              ...old.preferences,
              completedOnboardingAt: old.preferences.completedOnboardingAt ?? new Date(),
            },
          }
        : old,
    );
    mutate(undefined, { onError: () => undefined });
  }, [mutate, utils]);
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

export function useLeaveWizardIfOnboarded(): void {
  const { isFirstRun, markFirstRunComplete } = useAuth();
  const router = useRouter();
  const prefsQuery = trpc.preferences.get.useQuery(undefined, { enabled: isFirstRun });
  const completed = prefsQuery.data?.preferences?.completedOnboardingAt != null;
  const leftRef = React.useRef(false);

  // `isFirstRun` is already false by the time the wizard's own finish
  // marks the cache done (it awaits markFirstRunComplete first), so this
  // only fires for a user who was sent here by mistake.
  React.useEffect(() => {
    if (!completed || !isFirstRun || leftRef.current) return;
    leftRef.current = true;
    void markFirstRunComplete().then(() => router.replace('/(tabs)'));
  }, [completed, isFirstRun, markFirstRunComplete, router]);
}
