/**
 * Buying the subscription through Apple, for the subscribe screen. Does nothing
 * without a key, which the server sends only where Apple is set up.
 */

import React from 'react';
import { AppState } from 'react-native';
import { TRPCClientError } from '@trpc/client';
import type { SubscriptionPeriod, SubscriptionStatus } from '@showbook/shared';
import {
  buy,
  isCancelled,
  isOtherAccounts,
  purchaseErrorCode,
  purchaseErrorText,
  readPlans,
  restore as restoreFrom,
  signInToStore,
  waitUntilOpen,
  type ApplePlans,
} from '@/lib/apple-purchases';
import { loadAppStore } from '@/lib/apple-purchases-native';
import { useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';
import { reportClientEvent } from '@/lib/telemetry';
import { trpc } from '@/lib/trpc';
import { useRefreshSubscription } from '@/lib/useSubscription';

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
  /** Back to the plans, when a parent said no. */
  stopWaiting: () => void;
  reload: () => void;
  /** How the last try ended, for the screen that says so. Only with `screens`. */
  outcome: 'cancelled' | 'interrupted' | 'not_found' | 'open' | null;
  clearOutcome: () => void;
}

const OTHER_ACCOUNT =
  "This Apple account's subscription belongs to another Showbook account. Sign in to that one, or contact support if you deleted it.";
/** Purchases still going through, by account, so leaving the screen can't hide one. */
const waitingFor = new Map<string, ApplePurchase['waiting']>();
/** How often to look while a purchase waits: the server hears of it by itself. */
const LOOK_MS = 20_000;

/**
 * Apple hands a renewal to whichever account RevenueCat was last started with, so
 * start it for the one that pays. Otherwise the next account on this phone gets it.
 */
export function useAppleRenewals(status: SubscriptionStatus | null | undefined): void {
  const { user } = useAuth();
  const userId = user?.id;
  // This runs on every screen, so an answer it can't read must not break the app.
  const apiKey =
    status?.stores?.includes('app_store') && !status.pretend ? status.appStoreKey : null;
  React.useEffect(() => {
    if (!apiKey || !userId) return;
    let started = false;
    const start = async () => {
      if (started) return;
      started = true;
      try {
        const store = loadAppStore();
        if (store) await signInToStore(store, apiKey, userId);
      } catch (err) {
        started = false;
        report('start', err);
      }
    };
    void start();
    // It can fail offline, so try again when they come back to the app.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void start();
    });
    return () => sub.remove();
  }, [apiKey, userId]);
}

/** `elapsedMs`: how long a cancelled purchase took, to tell a closed sheet from an instant refusal. */
function report(stage: string, err: unknown, elapsedMs?: number): void {
  const cancelled = elapsedMs !== undefined;
  reportClientEvent({
    event: cancelled ? 'apple_purchase.cancelled' : 'apple_purchase.failed',
    message: purchaseErrorText(err),
    level: cancelled ? 'warn' : 'error',
    context: { stage, code: purchaseErrorCode(err), elapsedMs },
  });
}

/** `screens`: the plans say how it ended on a screen of its own, not in a toast. */
export function useApplePurchase(apiKey: string | null, { screens = false } = {}): ApplePurchase {
  const { user } = useAuth();
  const { showToast } = useFeedback();
  const refreshStatus = useRefreshSubscription();
  const { mutateAsync } = trpc.subscription.refresh.useMutation();
  const [plans, setPlans] = React.useState<ApplePlans | null>(null);
  const [problem, setProblem] = React.useState<ApplePurchase['problem']>(null);
  const [busy, setBusy] = React.useState(false);
  const [tries, setTries] = React.useState(0);
  const [outcome, setOutcome] = React.useState<ApplePurchase['outcome']>(null);
  const running = React.useRef(false);
  const userId = user?.id;
  const [waiting, showWaiting] = React.useState<ApplePurchase['waiting']>(null);
  const setWaiting = (next: ApplePurchase['waiting']) => {
    if (userId) waitingFor.set(userId, next);
    showWaiting(next);
  };
  React.useEffect(() => showWaiting((userId && waitingFor.get(userId)) || null), [userId]);

  React.useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refreshStatus(), LOOK_MS);
    return () => clearInterval(timer);
  }, [waiting, refreshStatus]);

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
  const opened = async () => {
    await refreshStatus();
    setWaiting(null);
    setOutcome('open');
  };
  const refresh = () => mutateAsync();

  const run = (stage: string, failed: string, work: () => Promise<unknown>) => {
    // The state is a render late for a second tap.
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setOutcome(null);
    void work()
      .catch(async (err: unknown) => {
        if (isOtherAccounts(err)) return say(OTHER_ACCOUNT);
        report(stage, err);
        if (!screens || stage !== 'buy') return say(failed);
        // It can have gone through all the same, and "still off" would invite a second one.
        let answered = false;
        const open = await waitUntilOpen(async () => {
          const now = await refresh();
          answered = true;
          return now;
        });
        if (open) return opened();
        if (answered) setOutcome('interrupted');
        else say(failed);
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };

  const subscribe = (period: SubscriptionPeriod) =>
    run('buy', "That didn't go through. If Apple charged you, tap Restore purchases.", async () => {
      const store = loadAppStore();
      const plan = plans?.[period];
      if (!store || !plan || !apiKey || !userId) return;
      // It may have been bought on the website or another phone since.
      const before = await mutateAsync({ buying: true }).catch((err: unknown) => {
        // Another one is unpaid or already there: nothing to buy, and why.
        if (!(err instanceof TRPCClientError) || err.data?.code !== 'CONFLICT') return null;
        void refreshStatus();
        return { open: false, refused: err.message };
      });
      if (!before) return say("Couldn't check your account. Nothing was charged. Try again in a few minutes.");
      if ('refused' in before) return say(before.refused);
      if (before.open) return opened();
      await signInToStore(store, apiKey, userId);
      const started = Date.now();
      const result = await buy(store, plan).catch((err: unknown) => {
        if (!isCancelled(err)) throw err;
        report('buy', err, Date.now() - started);
        return 'cancelled' as const;
      });
      if (result === 'cancelled') {
        // Apple can say so of a purchase that then goes through, so look before saying more.
        const now = await refresh().catch(() => null);
        if (now?.open) return opened();
        if (screens && now) return setOutcome('cancelled');
        // Mostly someone who closed Apple's sheet, so not shown as an error.
        showToast({
          kind: 'info',
          text: `Purchase not completed.${now ? ' Nothing was bought.' : ''}`,
        });
        return;
      }
      if (result === 'pending') return setWaiting('approval');
      if (await waitUntilOpen(refresh)) return opened();
      reportClientEvent({
        event: 'apple_purchase.not_open',
        message: 'Bought through Apple, but the server does not list it yet',
        level: 'error',
      });
      setWaiting('confirmation');
    });

  // What they have may have changed all the same, like a renewal that failed.
  const notFound = async () => {
    await refreshStatus();
    setOutcome('not_found');
  };

  const restore = () =>
    run('restore', "Couldn't restore your purchases. Try again.", async () => {
      const store = loadAppStore();
      if (screens && (!store || !apiKey)) {
        // Nothing to ask on this phone. It may have been bought on the website.
        return (await refresh()).open ? opened() : notFound();
      }
      if (!store || !apiKey || !userId) return;
      await signInToStore(store, apiKey, userId);
      const found = await restoreFrom(store);
      // Apple has one, so give RevenueCat time to list it.
      if (found ? await waitUntilOpen(refresh) : (await refresh()).open) return opened();
      if (found) return setWaiting('confirmation');
      if (screens) return notFound();
      say('This Apple account has no running Showbook subscription.');
    });

  const checkAgain = () =>
    run('check', "Couldn't check. Try again in a few minutes.", async () => {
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
    stopWaiting: () => setWaiting(null),
    reload: () => setTries((n) => n + 1),
    outcome,
    clearOutcome: () => setOutcome(null),
  };
}
