"use client";

import { trpc } from "@/lib/trpc";

/** It may have been bought, cancelled or used on the phone since. */
const ALWAYS = { refetchOnMount: "always", refetchOnWindowFocus: "always" } as const;

/**
 * Where the account stands. `plan` is set only while Free, Pass and Pro apply;
 * then `subscription.status` is null and `pass.status` has the subscription.
 * `status` is null when nothing is sold, and undefined until that is known.
 */
export function useSubscription({ fresh = false, enabled = true } = {}) {
  const options = fresh ? ALWAYS : {};
  const locking = trpc.subscription.status.useQuery(undefined, { ...options, enabled }).data;
  const plans = trpc.pass.status.useQuery(undefined, { ...options, enabled: enabled && locking === null });
  const plan = plans.data ?? (plans.data === null || plans.isError ? null : undefined);
  return {
    status: locking ?? (locking === null ? (plan && plan.subscription) : undefined),
    plan: locking === null ? (plan ?? null) : null,
  };
}

/** Ask again after anything that can change it. */
export function useRefreshSubscription() {
  const utils = trpc.useUtils();
  return () => Promise.all([
    utils.subscription.status.invalidate(),
    utils.pass.status.invalidate(),
    utils.setlistIntel.predictedSetlist.invalidate(),
    utils.setlistIntel.predictedFestivalSetlists.invalidate(),
  ]);
}
