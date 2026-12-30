/**
 * Buying the subscription through Apple, for the subscribe screen. Does nothing
 * without a key, which the server sends only where Apple is set up.
 */

import React from 'react';
import type { SubscriptionPeriod } from '@showbook/shared';
import {
  buy,
  purchaseErrorCode,
  readPlans,
  signInToStore,
  waitUntilOpen,
  type ApplePlans,
} from '@/lib/apple-purchases';
import { loadAppStore } from '@/lib/apple-purchases-native';
import { useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';
import { describeError, reportClientEvent } from '@/lib/telemetry';
import { trpc } from '@/lib/trpc';

export interface ApplePurchase {
  /** Null until the App Store has answered. */
  plans: ApplePlans | null;
  /** Why there is nothing to buy. */
  problem: 'old_app' | 'failed' | null;
  /** Bought, but not open yet. */
  waiting: 'approval' | 'confirmation' | null;
  busy: boolean;
  subscribe: (period: SubscriptionPeriod) => void;
  restore: () => void;
  checkAgain: () => void;
  reload: () => void;
}

function report(stage: string, err: unknown): void {
  reportClientEvent({
    event: 'apple_purchase.failed',
    message: describeError(err),
    level: 'error',
    context: { stage, code: purchaseErrorCode(err) },
  });
}

export function useApplePurchase(apiKey: string | null): ApplePurchase {
  const { user } = useAuth();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const { mutateAsync } = trpc.subscription.refresh.useMutation();
  const [plans, setPlans] = React.useState<ApplePlans | null>(null);
  const [problem, setProblem] = React.useState<ApplePurchase['problem']>(null);
  const [waiting, setWaiting] = React.useState<ApplePurchase['waiting']>(null);
  const [busy, setBusy] = React.useState(false);
  const [tries, setTries] = React.useState(0);
  const userId = user?.id;

  React.useEffect(() => {
    if (!apiKey || !userId) return;
    const store = loadAppStore();
    if (!store) {
      setProblem('old_app');
      return;
    }
    let current = true;
    setPlans(null);
    setProblem(null);
    void (async () => {
      try {
        await signInToStore(store, apiKey, userId);
        const found = await readPlans(store);
        if (current) setPlans(found);
      } catch (err) {
        report('prices', err);
        if (current) setProblem('failed');
      }
    })();
    return () => {
      current = false;
    };
  }, [apiKey, userId, tries]);

  const say = (text: string) => showToast({ kind: 'error', text });
  // The gate then takes the account back into the app.
  const opened = () => utils.subscription.status.invalidate();
  const refresh = () => mutateAsync();

  const run = (stage: string, failed: string, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void work()
      .catch((err: unknown) => {
        report(stage, err);
        say(failed);
      })
      .finally(() => setBusy(false));
  };

  const subscribe = (period: SubscriptionPeriod) =>
    run('buy', "That didn't go through. If Apple charged you, tap Restore purchases.", async () => {
      const store = loadAppStore();
      const plan = plans?.[period];
      if (!store || !plan || !apiKey || !userId) return;
      // It may have been bought on the website or another phone since.
      const before = await refresh().catch(() => null);
      if (!before) return say("Couldn't check your account. Nothing was charged. Try again in a minute.");
      if (before.open) return opened();
      await signInToStore(store, apiKey, userId);
      const result = await buy(store, plan);
      if (result === 'cancelled') return;
      if (result === 'pending') return setWaiting('approval');
      if (await waitUntilOpen(refresh)) return opened();
      reportClientEvent({
        event: 'apple_purchase.not_open',
        message: 'Bought through Apple, but the server does not list it yet',
        level: 'error',
      });
      setWaiting('confirmation');
    });

  const restore = () =>
    run('restore', "Couldn't restore your purchases. Try again.", async () => {
      const store = loadAppStore();
      if (!store || !apiKey || !userId) return;
      await signInToStore(store, apiKey, userId);
      await store.restorePurchases();
      const { open } = await refresh();
      if (open) return opened();
      say('This Apple account has no running Showbook subscription.');
    });

  const checkAgain = () =>
    run('check', "Couldn't check. Try again in a minute.", async () => {
      const { open } = await refresh();
      if (open) return opened();
      say('Not open yet. Try again in a few minutes.');
    });

  return {
    plans,
    problem,
    waiting,
    busy,
    subscribe,
    restore,
    checkAgain,
    reload: () => setTries((n) => n + 1),
  };
}
