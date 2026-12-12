/**
 * Auth gate. Routes the user to the appropriate stack based on session state.
 *
 *   isLoading       → render nothing (avoid a flash to the wrong stack)
 *   offline + cache empty → render the offline screen so a cold-launch
 *                           with no signal doesn't strand the user on a
 *                           blank shell or a perpetually loading sign-in
 *   no user         → redirect to (auth)/signin
 *   user, first run → check the server-side onboarding record, then
 *                     redirect to (auth)/first-run/welcome or (tabs)
 *   user, returning → redirect to (tabs)
 *
 * "First run" here only means the local SecureStore flag is unset, and
 * every sign-out wipes that flag (including the session-expired banner's
 * "Sign in" path). So before showing the wizard, `FirstRunGate` asks the
 * server whether this account already finished it, and if so restores
 * the local flag instead.
 *
 * The offline gate is skipped in E2E mode (EXPO_PUBLIC_E2E_MODE=1).
 * The self-hosted Maestro emulator routes through the runner's host
 * network, which intermittently fails the NetInfo internet-reachable
 * probe — the test path is auth + navigation, not the offline UI, so
 * unconditionally falling through to the signin redirect keeps the
 * test reliable. The bypass is dead code in production builds (the
 * gate is set only by the `e2e` EAS profile in eas.json).
 */

import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Redirect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';
import { shouldRetryQuery } from '@/lib/trpc-retry';
import { useTheme } from '@/lib/theme';
import { isE2EMode } from '@/lib/auth-helpers';
import OfflineScreen from './_offline';

export default function Index(): React.JSX.Element | null {
  const { user, isLoading, isFirstRun } = useAuth();
  const { online } = useNetwork();
  const queryClient = useQueryClient();
  // `getAll()` returns 0 entries until the persister has hydrated. In the
  // worst case (offline cold launch, persister still loading) we'd render
  // the offline screen for a tick before redirecting; that's strictly
  // better than a blank route or a permanently-spinning sign-in form.
  const cacheEmpty = queryClient.getQueryCache().getAll().length === 0;

  if (!online && cacheEmpty && !isE2EMode()) {
    return <OfflineScreen />;
  }
  if (isLoading) return null;
  if (!user) return <Redirect href="/(auth)/signin" />;
  if (isFirstRun) return <FirstRunGate online={online} />;
  return <Redirect href="/(tabs)" />;
}

// How long to wait on the server before falling back to the wizard. The
// tRPC fetch has no timeout of its own, so a hung request would otherwise
// leave a blank screen.
const GATE_TIMEOUT_MS = 4000;

function FirstRunGate({ online }: { online: boolean }): React.JSX.Element | null {
  const { markFirstRunComplete } = useAuth();
  const { tokens } = useTheme();
  const [mountedAt] = React.useState(() => Date.now());
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    refetchOnMount: 'always',
    // One retry, and only for transient failures (the app-wide policy).
    retry: (n, err) => n < 1 && shouldRetryQuery(n, err),
  });
  const [timedOut, setTimedOut] = React.useState(false);
  // A done record is never undone, so cached data can answer yes. Only
  // data fetched since mount can answer no (a persisted-cache restore
  // landing after mount carries its old `dataUpdatedAt`).
  const completed = prefsQuery.data?.preferences?.completedOnboardingAt != null;
  const notDone =
    prefsQuery.isSuccess && prefsQuery.dataUpdatedAt >= mountedAt && !completed;

  React.useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), GATE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, []);

  // Restoring the local flag flips `isFirstRun`, and Index redirects to
  // the tabs on the next render.
  React.useEffect(() => {
    if (completed) void markFirstRunComplete();
  }, [completed, markFirstRunComplete]);

  if (completed) return null;
  // Not done on the server, or we can't ask (offline, request failed,
  // too slow): show the wizard, as before.
  if (notDone || prefsQuery.isError || !online || timedOut) {
    return <Redirect href="/(auth)/first-run/welcome" />;
  }
  return (
    <View
      testID="first-run-gate"
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: tokens.colors.bg,
      }}
    >
      <ActivityIndicator color={tokens.colors.muted} />
    </View>
  );
}
