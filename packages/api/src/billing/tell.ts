/**
 * Telling RevenueCat about purchases on the website. It decides nothing there
 * (`sync.ts` has saved the row by then), so failing only means trying again.
 *
 * RevenueCat takes one request at a time for a purchase and answers 429 to the
 * next, and Stripe can send two events in the same second. So one post at a time
 * for each account, with a claim in the database that runs out by itself.
 */

import { and, eq, isNull, lt, lte, or } from 'drizzle-orm';
import { userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { webBilling } from '../subscription';
import { BillingProviderError } from './http';
import { getPurchases, reportStripePurchase } from './revenuecat';
import { isRunning, isUnpaid, listedAs, type StripeSubscription } from './stripe';

const log = child({ component: 'api.billing' });

/** With waiting for its turn. Stripe is waiting for our answer. */
const GIVE_UP_MS = 10_000;
/** Longer than a turn can take. It only matters if the server stops half-way. */
const CLAIM_MS = 30_000;
const POLL_MS = 200;
const RETRY_AFTER_MS = [1_000, 3_000];
/** How long RevenueCat may take to list a purchase before it is a fault. */
const NOT_LISTED_MS = 10 * 60_000;
/** One that ended longer ago has been told, or doesn't matter any more. */
const RECENT_S = 30 * 86_400;

let speed = 1;
export function __speedUpTellingForTests(factor: number): void {
  speed = factor;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms / speed));

/**
 * Have RevenueCat read these subscriptions from Stripe again. False when it wouldn't:
 * the row keeps `untoldSince`, and the scheduled check tries again.
 * `mustList` is one it has to show as paid for afterwards, reported at `since`.
 */
export async function tellRevenueCat(
  db: Database,
  userId: string,
  subs: StripeSubscription[],
  mustList?: { sub: StripeSubscription; since: Date },
): Promise<boolean> {
  const billing = webBilling();
  if (!billing) return false;
  const giveUpAt = Date.now() + GIVE_UP_MS;
  const row = and(
    eq(userSubscriptions.userId, userId),
    eq(userSubscriptions.store, 'stripe'),
    eq(userSubscriptions.sandbox, true),
  );
  const claim = await takeTurn(db, row, giveUpAt);
  if (!claim) {
    log.warn({ event: 'billing.report.refused', userId, reason: 'busy' }, 'Could not get a turn to tell RevenueCat');
    return false;
  }
  try {
    const startedAt = new Date();
    const recent = startedAt.getTime() / 1000 - RECENT_S;
    for (const sub of subs) {
      if (isUnpaid(sub) || (!isRunning(sub) && (sub.ended_at ?? 0) < recent)) continue;
      if (!(await report(billing.revenueCatStripeKey, userId, sub, giveUpAt))) return false;
    }
    if (mustList && !(await lists(billing.revenueCatKey, userId, mustList))) return false;
    await db
      .update(userSubscriptions)
      .set({ untoldSince: null })
      // Not a change saved since.
      .where(and(row, lte(userSubscriptions.untoldSince, startedAt)));
    return true;
  } finally {
    await db
      .update(userSubscriptions)
      .set({ tellingUntil: null })
      .where(and(row, eq(userSubscriptions.tellingUntil, claim)));
  }
}

async function takeTurn(
  db: Database,
  row: ReturnType<typeof and>,
  giveUpAt: number,
): Promise<Date | null> {
  for (;;) {
    const now = new Date();
    const claim = new Date(now.getTime() + CLAIM_MS);
    const [claimed] = await db
      .update(userSubscriptions)
      .set({ tellingUntil: claim })
      .where(and(row, or(isNull(userSubscriptions.tellingUntil), lt(userSubscriptions.tellingUntil, now))))
      .returning({ userId: userSubscriptions.userId });
    if (claimed) return claim;
    if (Date.now() + POLL_MS > giveUpAt) return null;
    await wait(POLL_MS);
  }
}

async function report(
  key: string,
  userId: string,
  sub: StripeSubscription,
  giveUpAt: number,
): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await reportStripePurchase(key, userId, sub.id, giveUpAt);
      return true;
    } catch (err) {
      const { status, code, retryAfterMs } =
        err instanceof BillingProviderError ? err : { status: null, code: null, retryAfterMs: 0 };
      log.warn(
        { event: 'billing.report.refused', userId, status, code, attempt, ...(status ? {} : { err }) },
        'RevenueCat did not take a subscription',
      );
      const pause = RETRY_AFTER_MS[attempt];
      if (status === 429 && pause !== undefined) {
        const ms = Math.max(pause, retryAfterMs);
        if (Date.now() + ms < giveUpAt) {
          await wait(ms);
          continue;
        }
      }
      // It reads some that are over as invalid. There is nothing more to tell then.
      return !isRunning(sub) && status !== null && status >= 400 && status < 500 && status !== 429;
    }
  }
}

/** An ended or unpaid purchase of the same plan is an earlier one. */
async function lists(
  key: string,
  userId: string,
  { sub, since }: { sub: StripeSubscription; since: Date },
): Promise<boolean> {
  const listed = (await getPurchases(key, userId)).some(
    (p) =>
      p.store === 'stripe' &&
      p.is_sandbox &&
      listedAs(sub).includes(p.productId) &&
      !p.refunded_at &&
      !p.billing_issues_detected_at &&
      p.expires_date > new Date(),
  );
  if (!listed) {
    // Usual for a moment, and asked again until it is there.
    const late = since.getTime() < Date.now() - NOT_LISTED_MS;
    log[late ? 'error' : 'warn'](
      { event: 'billing.checkout.not_listed', userId },
      "RevenueCat took a purchase but doesn't list it yet",
    );
  }
  return listed;
}
