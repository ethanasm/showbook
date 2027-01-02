import { useCallback } from 'react';
import { trpc } from './trpc';

/**
 * Where the account stands. `plan` is set only while Free, Pass and Pro apply;
 * then `subscription.status` is null and `pass.status` has the subscription.
 * `status` is null when nothing is sold, and undefined until that is known.
 * `SubscriptionGate` asks the first itself: only that one locks the app.
 */
export function useSubscription(options: {
  enabled: boolean;
  staleTime?: number;
  refetchOnMount?: 'always';
}) {
  const locking = trpc.subscription.status.useQuery(undefined, options);
  const off = locking.data === null;
  const plans = trpc.pass.status.useQuery(undefined, { ...options, enabled: options.enabled && off });
  const plan = plans.data ?? (plans.data === null || plans.isError ? null : undefined);
  return {
    status: locking.data ?? (off ? plan && plan.subscription : undefined),
    plan: off ? (plan ?? null) : null,
    /** When the server last said so. The phone keeps old answers for offline. */
    planAsOf: plans.dataUpdatedAt,
    isLoading: locking.isLoading || plans.isLoading,
    /** Nothing could be read, which isn't the same as nothing being sold. */
    failed: (locking.isError && locking.data === undefined) || (off && plans.isError && plans.data === undefined),
    retry: () => void (off ? plans : locking).refetch(),
  };
}

/** Ask again after anything that can change it. */
export function useRefreshSubscription(): () => Promise<unknown> {
  const utils = trpc.useUtils();
  return useCallback(
    () => Promise.all([
      utils.subscription.status.invalidate(),
      utils.pass.status.invalidate(),
      utils.setlistIntel.predictedSetlist.invalidate(),
      utils.setlistIntel.predictedFestivalSetlists.invalidate(),
    ]),
    [utils],
  );
}
