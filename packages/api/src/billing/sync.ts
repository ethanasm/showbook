/**
 * Keeping `user_subscriptions` in step with what was bought.
 *
 * RevenueCat's list is the truth. A finished checkout, a webhook, the billing
 * page and the scheduled check all end in `syncAccount`, which reads the whole
 * list and saves it, so it can run twice or out of order.
 */

import { and, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { userSubscriptions, users, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import {
  billingMode,
  GRACE_DAYS,
  productFor,
  productPeriod,
  RENEWAL_SLACK_MS,
  subscriptionEndsAt,
  webBilling,
  type Subscription,
  type WebBilling,
} from '../subscription';
import { saleCurrency } from './regions';
import { recordTrial } from './trials';
import { deleteCustomer, getPurchases, reportStripePurchase, type Purchase } from './revenuecat';
import {
  billingCountry,
  cancelSubscription,
  expireOpenSessions,
  getCheckout,
  listedAs,
  listSubscriptions,
  markedFor,
  showbookPrices,
  type StripePrice,
  type StripeSubscription,
} from './stripe';

const log = child({ component: 'api.billing' });

const DAY_MS = 86_400_000;
/** How long a failed payment can still change a purchase after its last paid day. */
const CAN_BE_LATE_MS = (GRACE_DAYS + 14) * DAY_MS;

export function requireWebBilling(): WebBilling {
  const billing = webBilling();
  if (!billing) throw new Error('Paying on the website is not set up');
  return billing;
}

type Saved = Pick<
  Subscription,
  'store' | 'sandbox' | 'productId' | 'isTrial' | 'periodStartedAt' | 'expiresAt' | 'graceUntil' | 'willRenew'
>;

/** Our own product for a purchase, or null when it isn't one of ours. */
function ownProduct(purchase: Purchase, prices: Iterable<[string, StripePrice]>): string | null {
  if (purchase.store === 'app_store') return productPeriod(purchase.productId) ? purchase.productId : null;
  if (purchase.store !== 'stripe') return null;
  for (const [period, price] of prices) {
    if (purchase.productId === price.id || purchase.productId === price.product) {
      return productFor(period as 'monthly' | 'yearly');
    }
  }
  return null;
}

/** A purchase as the row to save. `before` is the row it replaces. */
export function toRow(
  purchase: Purchase,
  productId: string,
  before: Pick<Subscription, 'productId' | 'isTrial' | 'expiresAt'> | undefined,
): Saved {
  const row = {
    store: purchase.store as Subscription['store'],
    sandbox: purchase.is_sandbox,
    productId,
    isTrial: purchase.period_type === 'trial',
    periodStartedAt: purchase.purchase_date,
    expiresAt: purchase.expires_date,
    graceUntil: null,
    willRenew: purchase.unsubscribe_detected_at === null,
  };
  const earlier = (a: Date, b: Date) => (a < b ? a : b);
  if (purchase.refunded_at) {
    return { ...row, expiresAt: earlier(row.expiresAt, purchase.refunded_at), willRenew: false };
  }
  const failedAt = purchase.billing_issues_detected_at;
  if (!failedAt) return row;
  // A failed card doesn't shorten the trial, but gets no extra time after it: the
  // app would be free for 16 more days. Apple can fail it a day early.
  const trial = before?.isTrial && before.productId === productId ? before.expiresAt : null;
  if (row.isTrial || trial) {
    const expiresAt = trial ? earlier(trial, row.expiresAt) : row.expiresAt;
    return { ...row, isTrial: true, expiresAt, graceUntil: expiresAt };
  }
  // For Stripe, RevenueCat adds the days it keeps retrying to the end date.
  const expiresAt = row.store === 'stripe' ? earlier(row.expiresAt, failedAt) : row.expiresAt;
  const longest = new Date(failedAt.getTime() + GRACE_DAYS * DAY_MS);
  // Once Stripe gives up and cancels, RevenueCat's end date moves to that moment.
  const stripeEnd = purchase.expires_date > failedAt ? earlier(purchase.expires_date, longest) : longest;
  // Apple's own days count only when they are more than ours.
  const apples = purchase.grace_period_expires_date;
  const appleEnd = apples && apples > longest ? apples : longest;
  return { ...row, expiresAt, graceUntil: row.store === 'stripe' ? stripeEnd : appleEnd };
}

/**
 * The new period starts when its payment is due, so that is when it failed. A row
 * that was failing already keeps its date, or every new period would add 16 days.
 */
function withFailedPayment(purchase: Purchase, sub: StripeSubscription, before: Saved | undefined): Purchase {
  const dueAt = new Date((sub.items.data[0]?.current_period_start ?? sub.created) * 1000);
  const failedAt = before?.graceUntil && before.expiresAt < dueAt ? before.expiresAt : dueAt;
  return { ...purchase, billing_issues_detected_at: failedAt, expires_date: failedAt };
}

export interface SyncOptions {
  /** When the event that led to this happened. */
  eventAt?: Date;
  /** The purchases moved to another account: end the Apple rows no longer listed here. */
  movedAway?: boolean;
}

/** Read what this account bought and save it. Null when there is no such account. */
export async function syncAccount(
  db: Database,
  userId: string,
  { eventAt, movedAway = false }: SyncOptions = {},
): Promise<Purchase[] | null> {
  const billing = requireWebBilling();
  const [account] = await db
    .select({ customer: users.stripeCustomerId })
    .from(users)
    .where(eq(users.id, userId));
  if (!account) return null;

  const readAt = new Date();
  const [purchases, prices, rows] = await Promise.all([
    getPurchases(billing.revenueCatKey, userId),
    showbookPrices(billing.stripeKey),
    db.select().from(userSubscriptions).where(eq(userSubscriptions.userId, userId)),
  ]);

  // What RevenueCat can be slow to hear, a cancellation, or never says, a failed
  // payment (`isUnpaid`).
  const since = new Date(readAt.getTime() - CAN_BE_LATE_MS);
  const inStripe =
    account.customer &&
    purchases.some((p) => p.is_sandbox && ownProduct(p, prices) && p.store === 'stripe' && p.expires_date > since)
      ? await listSubscriptions(billing.stripeKey, account.customer)
      : null;

  // The one to keep for each store: the one that lasts longest.
  const best = new Map<string, Saved>();
  const listed = new Set<string>();
  const keyOf = (row: Pick<Saved, 'store' | 'sandbox'>) => `${row.store}:${row.sandbox}`;
  for (const said of purchases) {
    // Test mode is the only mode, so a real purchase has no business here.
    const productId = said.is_sandbox ? ownProduct(said, prices) : null;
    if (!productId) continue;
    const before = rows.find((row) => keyOf(row) === `${said.store}:${said.is_sandbox}`);
    const same = said.store === 'stripe' ? inStripe?.filter((sub) => listedAs(sub).includes(said.productId)) : null;
    const unpaid = same?.some(isRunning) ? undefined : same?.find(isUnpaid);
    const purchase = unpaid ? withFailedPayment(said, unpaid, before) : said;
    let row = toRow(purchase, productId, before);
    if (same?.length === 0) {
      const ends = [row.expiresAt, readAt, ...(before ? [before.expiresAt] : [])];
      const expiresAt = new Date(Math.min(...ends.map(Number)));
      row = { ...row, expiresAt, graceUntil: null, willRenew: false };
    }
    listed.add(`${keyOf(row)}:${productId}`);
    const other = best.get(keyOf(row));
    if (!other || endOf(other) < endOf(row)) best.set(keyOf(row), row);
  }

  // A purchase left out of the list hasn't ended. It runs to its own dates.
  for (const row of rows) {
    if (listed.has(`${keyOf(row)}:${row.productId}`)) continue;
    const { userId: _, lastEventAt: __, updatedAt: ___, ...kept } = row;
    if (movedAway && row.store === 'app_store') {
      kept.expiresAt = row.expiresAt < readAt ? row.expiresAt : readAt;
      kept.graceUntil = null;
      kept.willRenew = false;
    }
    const found = best.get(keyOf(row));
    if (!found || endOf(found) < endOf(kept)) best.set(keyOf(row), kept);
  }

  await db.transaction(async (tx) => {
    for (const row of best.values()) {
      if (row.isTrial) await recordTrial(tx, userId);
      await tx
        .insert(userSubscriptions)
        .values({ userId, ...row, lastEventAt: eventAt ?? null, updatedAt: readAt })
        .onConflictDoUpdate({
          target: [userSubscriptions.userId, userSubscriptions.store, userSubscriptions.sandbox],
          set: {
            ...row,
            updatedAt: readAt,
            lastEventAt: sql`greatest(${userSubscriptions.lastEventAt}, excluded.last_event_at)`,
          },
          // Not over what a newer read saved.
          setWhere: lte(userSubscriptions.updatedAt, readAt),
        });
    }
  });

  await stopRefunded(billing, account.customer, purchases, prices);
  return purchases;
}

function endOf(row: Pick<Saved, 'expiresAt' | 'graceUntil'>): number {
  return subscriptionEndsAt(row).getTime();
}

/** Stripe goes on charging after a refund unless the subscription is cancelled. */
async function stopRefunded(
  billing: WebBilling,
  customer: string | null,
  purchases: Purchase[],
  prices: Map<string, StripePrice>,
): Promise<void> {
  const refunded = purchases.filter(
    (p) => p.is_sandbox && p.store === 'stripe' && p.refunded_at && !p.unsubscribe_detected_at && ownProduct(p, prices),
  );
  if (!customer || refunded.length === 0) return;
  for (const sub of await listSubscriptions(billing.stripeKey, customer)) {
    // Not one bought since: RevenueCat can still be showing the old purchase.
    const refund = refunded.find(
      (p) => listedAs(sub).includes(p.productId) && sub.created * 1000 < p.refunded_at!.getTime(),
    );
    if (refund) {
      await cancelSubscription(billing.stripeKey, sub.id);
      log.info({ event: 'billing.refund.cancelled' }, 'Cancelled a refunded subscription');
    }
  }
}

/**
 * A finished Stripe checkout, from the page it returns to or from Stripe's
 * webhook. `userId` is who is signed in; the webhook has nobody. `pending` is
 * paid, but not in RevenueCat's answer yet: try again.
 */
export async function completeCheckout(
  db: Database,
  sessionId: string,
  userId?: string,
): Promise<'done' | 'pending' | 'not_paid' | 'not_ours'> {
  const billing = requireWebBilling();
  const session = await getCheckout(billing.stripeKey, sessionId);
  const owner = session && markedFor(session.metadata);
  if (!owner || (userId && owner !== userId)) return 'not_ours';
  const { subscription } = session;
  if (session.status !== 'complete' || !subscription) return 'not_paid';

  const [account] = await db
    .select({ customer: users.stripeCustomerId })
    .from(users)
    .where(eq(users.id, owner));
  if (account && !isUnpaid(subscription)) {
    await reportStripePurchase(billing.revenueCatStripeKey, owner, subscription.id);
  }
  const purchases = account ? await syncAccount(db, owner) : null;
  if (!purchases) {
    // Paid while deleting the account, where it can no longer be cancelled.
    if (subscription.status !== 'canceled') {
      await cancelSubscription(billing.stripeKey, subscription.id);
    }
    log.warn({ event: 'billing.checkout.no_account', userId: owner }, 'Cancelled a subscription with no account');
    return 'not_ours';
  }
  // An ended or unpaid purchase of the same plan is an earlier one. A checkout whose
  // subscription has ended since has nothing to wait for.
  const listed = purchases.some(
    (p) =>
      p.store === 'stripe' &&
      p.is_sandbox &&
      listedAs(subscription).includes(p.productId) &&
      !p.refunded_at &&
      !p.billing_issues_detected_at &&
      p.expires_date > new Date(),
  );
  if (isRunning(subscription) && !listed) {
    // Usual for a moment, and asked again until it is there.
    const late = subscription.created * 1000 < Date.now() - NOT_LISTED_MS;
    log[late ? 'error' : 'warn'](
      { event: 'billing.checkout.not_listed', userId: owner },
      "RevenueCat took a purchase but doesn't list it yet",
    );
    return 'pending';
  }
  // Stripe always reports a checkout, so once is enough.
  if (!userId && account?.customer) {
    // Bought from another country, or through a VPN. The sale stands: someone looks at
    // it in Stripe before the trial ends.
    const billedIn = await billingCountry(billing.stripeKey, account.customer);
    if (billedIn && !saleCurrency(billedIn, { test: billingMode() === 'test' })) {
      log.error({ event: 'billing.sold_elsewhere', userId: owner }, "Billed in a country the website doesn't sell in");
    }
  }
  log.info(
    { event: 'billing.checkout.completed', userId: owner, from: userId ? 'page' : 'webhook' },
    'Checkout completed',
  );
  return 'done';
}

export function isRunning(sub: StripeSubscription): boolean {
  return sub.status === 'active' || sub.status === 'trialing';
}

/**
 * The payment after the trial or a renewal failed. RevenueCat refuses to read such a
 * subscription ("The receipt is not valid") and goes on listing it as it was.
 */
function isUnpaid(sub: StripeSubscription): boolean {
  return sub.status === 'past_due' || sub.status === 'unpaid';
}

/** Have RevenueCat read this account's Stripe subscriptions again, then save. */
export async function refreshAccount(db: Database, userId: string): Promise<void> {
  const billing = requireWebBilling();
  const [account] = await db
    .select({ customer: users.stripeCustomerId })
    .from(users)
    .where(eq(users.id, userId));
  if (account?.customer) {
    const subs = await listSubscriptions(billing.stripeKey, account.customer);
    if (subs.filter(isRunning).length > 1) {
      log.error({ event: 'billing.paying_twice', userId }, 'Stripe has two running subscriptions for one account');
    }
    for (const sub of subs) {
      // One whose very first payment never went through isn't a purchase.
      if (sub.status !== 'incomplete' && !isUnpaid(sub)) {
        await reportStripePurchase(billing.revenueCatStripeKey, userId, sub.id);
      }
    }
  }
  await syncAccount(db, userId);
}

/**
 * Stop everything an account pays Stripe for, and have RevenueCat forget it.
 * Apple's subscriptions can only be cancelled with Apple.
 */
export async function closeBilling(userId: string, customer: string | null): Promise<void> {
  const billing = requireWebBilling();
  if (customer) {
    await expireOpenSessions(billing.stripeKey, customer);
    for (const sub of await listSubscriptions(billing.stripeKey, customer)) {
      await cancelSubscription(billing.stripeKey, sub.id);
    }
  }
  await deleteCustomer(billing.revenueCatKey, userId);
  log.info({ event: 'billing.closed', userId }, 'Billing closed for a deleted account');
}

/** How long RevenueCat may take to list a purchase before it is a fault. */
const NOT_LISTED_MS = 10 * 60_000;

/** Per run. Runs every 15 minutes, so this covers thousands of accounts a day. */
const CHECK_AT_MOST = 40;
const HOUR_MS = DAY_MS / 24;

/**
 * Look again without being told, in case a webhook never came: hourly around a
 * renewal and after opening the payment page, else daily, until a month after
 * the end.
 */
export async function checkSubscriptions(
  db: Database,
  now: Date = new Date(),
): Promise<{ checked: number; failed: number }> {
  if (!webBilling()) return { checked: 0, failed: 0 };
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const sub = userSubscriptions;
  const endsAt = sql`greatest(${sub.expiresAt}, ${sub.graceUntil})`;
  const triedAt = sql`max(${users.billingCheckedAt})`;
  const due = await db
    .select({ userId: users.id })
    .from(users)
    .leftJoin(sub, eq(sub.userId, users.id))
    .where(
      or(
        and(
          eq(sub.willRenew, true),
          lte(sub.expiresAt, now),
          gt(sub.expiresAt, ago(RENEWAL_SLACK_MS)),
          lt(sub.updatedAt, ago(HOUR_MS)),
        ),
        and(
          lt(sub.updatedAt, ago(DAY_MS)),
          sql`${endsAt} > ${ago(30 * DAY_MS).toISOString()}::timestamptz`,
        ),
        // Went to the payment page. The purchase may never have been recorded.
        and(
          gt(users.checkoutStartedAt, ago(3 * DAY_MS)),
          or(isNull(users.billingCheckedAt), lt(users.billingCheckedAt, ago(HOUR_MS))),
          sql`not exists (select 1 from ${sub} running where running.user_id = ${users.id}
            and running.store = 'stripe' and running.expires_at > ${now.toISOString()}::timestamptz)`,
        ),
      ),
    )
    .groupBy(users.id)
    // By the last try, so accounts that keep failing don't hold up the rest.
    .orderBy(sql`${triedAt} asc nulls first`)
    .limit(CHECK_AT_MOST);

  let failed = 0;
  for (const { userId } of due) {
    try {
      await db.update(users).set({ billingCheckedAt: now }).where(eq(users.id, userId));
      await refreshAccount(db, userId);
    } catch (err) {
      failed += 1;
      log.warn({ event: 'billing.check.failed', userId, err }, 'Could not check a subscription');
    }
  }
  return { checked: due.length - failed, failed };
}
