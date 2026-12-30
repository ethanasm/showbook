/**
 * Telling RevenueCat about purchases on the website. It decides nothing there
 * (`sync.ts` has saved the row by then), so failing only means trying again.
 *
 * RevenueCat takes one request at a time for a purchase and answers 429 to the
 * next, and Stripe can send two events in the same second. So one post at a time
 * for each account, with a claim in the database that runs out by itself.
 */

import { and, eq, isNull, lt, lte, or, type SQL } from 'drizzle-orm';
import { userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { stripeIsSandbox, webBilling } from '../subscription';
import { BillingProviderError } from './http';
import { getPurchases, reportStripePurchase, type Purchase } from './revenuecat';
import { isRunning, isUnpaid, listedAs, type StripeSubscription } from './stripe';

const log = child({ component: 'api.billing' });

/** With waiting for its turn. Stripe is waiting for our answer. */
const GIVE_UP_MS = 10_000;
/** Longer than a turn, which ends when we give up. It only matters if the server stops half-way. */
const CLAIM_MS = 30_000;
const POLL_MS = 200;
const RETRY_AFTER_MS = [1_000, 3_000];
/** A renewal is listed once it is paid, an hour or more after it is due. */
const NOT_LISTED_MS = 2 * 60 * 60_000;
/** By then Stripe's own tries and many of the check's have failed. */
const REFUSED_MS = 24 * 60 * 60_000;
/** One that ended longer ago has been told, or doesn't matter any more. */
const RECENT_S = 30 * 86_400;
/** What RevenueCat calls a subscription it can't read, such as one that is over. */
const NOT_VALID = '7103';

let speed = 1;
/** Every time above except the last two gets this much shorter. */
export function __speedUpTellingForTests(factor: number): void {
  speed = factor;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms / speed));

interface Turn {
  db: Database;
  userId: string;
  row: SQL | undefined;
  claim: Date;
  /** Since when RevenueCat has had something to hear. */
  since: Date;
  giveUpAt: number;
}

/**
 * Have RevenueCat read these subscriptions from Stripe again. False when it wouldn't:
 * the row keeps `untoldSince`, and the scheduled check tries again.
 * `mustList` is one that it has to show as paid for afterwards, `since` when the event
 * behind this happened.
 */
export async function tellRevenueCat(
  db: Database,
  userId: string,
  subs: StripeSubscription[],
  { mustList, since }: { mustList?: StripeSubscription; since?: Date } = {},
): Promise<boolean> {
  const billing = webBilling();
  if (!billing) return false;
  const giveUpAt = Date.now() + GIVE_UP_MS / speed;
  const row = and(
    eq(userSubscriptions.userId, userId),
    eq(userSubscriptions.store, 'stripe'),
    eq(userSubscriptions.sandbox, stripeIsSandbox()),
  );
  const taken = await takeTurn(db, row, giveUpAt);
  if (!taken) {
    log.warn({ event: 'billing.report.refused', userId, reason: 'busy' }, 'Could not get a turn to tell RevenueCat');
    return markUntold(db, row);
  }
  const { claim } = taken;
  try {
    const startedAt = new Date();
    const began = Math.min(...[since, taken.untoldSince, startedAt].flatMap((date) => (date ? [date.getTime()] : [])));
    const turn: Turn = { db, userId, row, claim, since: new Date(began), giveUpAt };
    const recent = startedAt.getTime() / 1000 - RECENT_S;
    for (const sub of subs) {
      if (isUnpaid(sub) || (!isRunning(sub) && (sub.ended_at ?? 0) < recent)) continue;
      if (!(await report(billing.revenueCatStripeKey, sub, turn))) return await markUntold(db, row);
    }
    if (mustList && !(await lists(billing.revenueCatKey, mustList, turn))) return await markUntold(db, row);
    await db
      .update(userSubscriptions)
      .set({ untoldSince: null })
      // Not a change saved since.
      .where(and(row, lte(userSubscriptions.updatedAt, startedAt)));
    return true;
  } finally {
    await db
      .update(userSubscriptions)
      .set({ tellingUntil: null })
      .where(and(row, eq(userSubscriptions.tellingUntil, claim)));
  }
}

/** Another turn may have cleared it, for a change this one had to pass on. */
async function markUntold(db: Database, row: SQL | undefined): Promise<false> {
  await db
    .update(userSubscriptions)
    .set({ untoldSince: new Date() })
    .where(and(row, isNull(userSubscriptions.untoldSince)));
  return false;
}

async function takeTurn(
  db: Database,
  row: SQL | undefined,
  giveUpAt: number,
): Promise<{ claim: Date; untoldSince: Date | null } | null> {
  for (;;) {
    const now = new Date();
    const claim = new Date(now.getTime() + CLAIM_MS);
    const [taken] = await db
      .update(userSubscriptions)
      .set({ tellingUntil: claim })
      .where(and(row, or(isNull(userSubscriptions.tellingUntil), lt(userSubscriptions.tellingUntil, now))))
      .returning({ untoldSince: userSubscriptions.untoldSince });
    if (taken) return { claim, untoldSince: taken.untoldSince };
    if (Date.now() + POLL_MS / speed > giveUpAt) return null;
    await wait(POLL_MS);
  }
}

async function report(key: string, sub: StripeSubscription, turn: Turn): Promise<boolean> {
  const { db, userId, row, claim, since, giveUpAt } = turn;
  for (let attempt = 0; ; attempt++) {
    // Gone when the account was deleted meanwhile, and RevenueCat has to forget it.
    const [mine] = await db
      .select({ userId: userSubscriptions.userId })
      .from(userSubscriptions)
      .where(and(row, eq(userSubscriptions.tellingUntil, claim)));
    if (!mine) return false;
    try {
      await reportStripePurchase(key, userId, sub.id, giveUpAt);
      return true;
    } catch (err) {
      const { status, code, retryAfterMs } =
        err instanceof BillingProviderError ? err : { status: null, code: null, retryAfterMs: 0 };
      // Usual for one that is over. There is nothing more to tell then.
      if (!isRunning(sub) && status === 400 && code === NOT_VALID) return true;
      const stuck = since.getTime() < Date.now() - REFUSED_MS;
      log[stuck ? 'error' : 'warn'](
        { event: 'billing.report.refused', userId, status, code, attempt, ...(status ? {} : { err }) },
        'RevenueCat did not take a subscription',
      );
      const pause = RETRY_AFTER_MS[attempt];
      if (status !== 429 || pause === undefined) return false;
      const ms = Math.max(pause, retryAfterMs);
      if (Date.now() + ms / speed >= giveUpAt) return false;
      await wait(ms);
    }
  }
}

/** An ended or unpaid purchase of the same plan is an earlier one. */
async function lists(key: string, sub: StripeSubscription, { userId, since, giveUpAt }: Turn): Promise<boolean> {
  let purchases: Purchase[];
  try {
    purchases = await getPurchases(key, userId, giveUpAt);
  } catch (err) {
    log.warn({ event: 'billing.report.unchecked', userId, err }, 'Could not check that RevenueCat lists a purchase');
    return false;
  }
  const listed = purchases.some(
    (p) =>
      p.store === 'stripe' &&
      p.is_sandbox === stripeIsSandbox() &&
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
