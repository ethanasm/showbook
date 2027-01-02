/**
 * Keeping `user_subscriptions` in step with what was bought.
 *
 * Stripe's word decides about a purchase on the website, and is saved before
 * RevenueCat hears of it, so RevenueCat being busy or out of date never opens or
 * closes anything there. Apple's purchases are read from RevenueCat. Everything
 * reads the whole list and saves it, so it can run twice or out of order.
 */

import { and, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { userSubscriptions, users, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import {
  appleSandboxFlags,
  productFor,
  productPeriod,
  RENEWAL_SLACK_MS,
  stripeIsSandbox,
  webBilling,
  type Subscription,
  type WebBilling,
} from '../subscription';
import { saleCurrency } from './regions';
import { recordTrial } from './trials';
import { deleteCustomer, getPurchases, type Purchase } from './revenuecat';
import { tellRevenueCat } from './tell';
import {
  billingCountry,
  cancelSubscription,
  expireOpenSessions,
  getCharge,
  getCheckout,
  getSubscription,
  hasBegun,
  isRunning,
  isUnpaid,
  latestInvoice,
  listCharges,
  listedAs,
  listSubscriptions,
  markedFor,
  paidWith,
  showbookPrices,
  type StripeCharge,
  type StripeSubscription,
} from './stripe';

const log = child({ component: 'api.billing' });

const DAY_MS = 86_400_000;

export function requireWebBilling(): WebBilling {
  const billing = webBilling();
  if (!billing) throw new Error('Paying on the website is not set up');
  return billing;
}

type Saved = Pick<
  Subscription,
  'store' | 'sandbox' | 'productId' | 'isTrial' | 'periodStartedAt' | 'expiresAt' | 'paymentFailedAt' | 'willRenew'
>;

const earliest = (...dates: Date[]) => new Date(Math.min(...dates.map(Number)));

/** An Apple purchase as the row to save. `before` is the row it replaces. */
function fromApple(purchase: Purchase, before: Saved | undefined): Saved {
  const row: Saved = {
    store: 'app_store',
    sandbox: purchase.is_sandbox,
    productId: purchase.productId,
    isTrial: purchase.period_type === 'trial',
    periodStartedAt: purchase.purchase_date,
    expiresAt: purchase.expires_date,
    paymentFailedAt: null,
    willRenew: purchase.unsubscribe_detected_at === null,
  };
  if (purchase.refunded_at) {
    return { ...row, expiresAt: earliest(row.expiresAt, purchase.refunded_at), willRenew: false };
  }
  const failedAt = purchase.billing_issues_detected_at;
  if (!failedAt) return row;
  // It ends access when the paid days do, with no extra time. A trial keeps its last
  // day, although Apple can try the card a day early.
  const trialEnd = before?.isTrial && before.productId === row.productId ? before.expiresAt : null;
  return {
    ...row,
    isTrial: row.isTrial || trialEnd !== null,
    expiresAt: trialEnd ? earliest(trialEnd, row.expiresAt) : row.expiresAt,
    paymentFailedAt: failedAt,
  };
}

/** A Stripe subscription as the row to save. `refunded`: paid back in full, so it is over. */
function fromStripe(
  sub: StripeSubscription,
  productId: string,
  { refunded, before, now }: { refunded: boolean; before: Saved | undefined; now: Date },
): Saved | null {
  const [item] = sub.items.data;
  if (!item) return null;
  const at = (seconds: number) => new Date(seconds * 1000);
  const start = at(item.current_period_start);
  const row: Saved = {
    store: 'stripe',
    sandbox: stripeIsSandbox(),
    productId,
    isTrial: sub.status === 'trialing',
    periodStartedAt: start,
    expiresAt: at(item.current_period_end),
    paymentFailedAt: null,
    willRenew: !sub.cancel_at_period_end && !sub.cancel_at,
  };
  if (refunded || sub.status === 'canceled') {
    const ends = [row.expiresAt, now, ...(sub.ended_at ? [at(sub.ended_at)] : []), ...(before ? [before.expiresAt] : [])];
    return { ...row, expiresAt: earliest(...ends), willRenew: false };
  }
  if (!isUnpaid(sub)) return row;
  // The new period starts when its payment is due, so that is when it failed and
  // when the paid days ended.
  const isTrial = sub.trial_end !== null && Math.abs(item.current_period_start - sub.trial_end) < DAY_MS / 1000;
  return { ...row, isTrial, expiresAt: isTrial ? at(sub.trial_end!) : start, paymentFailedAt: start };
}

const endOf = (row: Pick<Saved, 'expiresAt'>) => row.expiresAt.getTime();
const longest = (a: Saved | undefined, b: Saved) => (a && endOf(a) >= endOf(b) ? a : b);
const isRow = (userId: string, store: Subscription['store'], sandbox = stripeIsSandbox()) =>
  and(eq(userSubscriptions.userId, userId), eq(userSubscriptions.store, store), eq(userSubscriptions.sandbox, sandbox));

/** `untold`: RevenueCat has to hear of it. */
async function save(
  db: Database,
  userId: string,
  row: Saved,
  { readAt, eventAt, untold = false }: { readAt: Date; eventAt?: Date; untold?: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    // One in Apple's sandbox, on the live server, is App Review or TestFlight.
    if (row.isTrial && (!row.sandbox || stripeIsSandbox())) await recordTrial(tx, userId);
    await tx
      .insert(userSubscriptions)
      .values({ userId, ...row, untoldSince: untold ? readAt : null, lastEventAt: eventAt ?? null, updatedAt: readAt })
      .onConflictDoUpdate({
        target: [userSubscriptions.userId, userSubscriptions.store, userSubscriptions.sandbox],
        set: {
          ...row,
          // From when it began, so that it can be told how long it has gone on.
          ...(untold ? { untoldSince: sql`coalesce(${userSubscriptions.untoldSince}, excluded.untold_since)` } : {}),
          updatedAt: readAt,
          lastEventAt: sql`greatest(${userSubscriptions.lastEventAt}, excluded.last_event_at)`,
        },
        // Not over what a newer read saved.
        setWhere: lte(userSubscriptions.updatedAt, readAt),
      });
  });
}

interface InStripe {
  /** Every one that began, with those that are over. */
  subs: StripeSubscription[];
  row: Subscription | undefined;
}

/**
 * Read this customer's subscriptions from Stripe and save the one that lasts
 * longest. `seen` is one Stripe just told us about, `isEvent` that RevenueCat has
 * to hear of it whatever is saved.
 */
async function syncStripe(
  db: Database,
  userId: string,
  customer: string,
  { seen, eventAt, isEvent = false }: { seen?: StripeSubscription; eventAt?: Date; isEvent?: boolean } = {},
): Promise<InStripe> {
  const { stripeKey } = requireWebBilling();
  const readAt = new Date();
  // Our own row first: a refund marked after that makes this answer too old to save.
  const [before] = await db.select().from(userSubscriptions).where(isRow(userId, 'stripe'));
  const [listed, prices] = await Promise.all([
    listSubscriptions(stripeKey, customer, { ended: true }),
    showbookPrices(stripeKey),
  ]);
  const subs = [...listed, ...(seen && !listed.some((sub) => sub.id === seen.id) ? [seen] : [])].filter(hasBegun);

  let best: Saved | undefined;
  for (const sub of subs) {
    const period = [...prices].find(([, price]) =>
      sub.items.data.some((item) => item.price.id === price.id || item.price.product === price.product),
    )?.[0];
    const refunded = before?.refundedIds.includes(sub.id) ?? false;
    const row = period && fromStripe(sub, productFor(period), { refunded, before, now: readAt });
    if (row) best = longest(best, row);
  }
  if (subs.length === 0 && before) {
    // Stripe has none, as after the customer was deleted there.
    const { store, sandbox, productId, isTrial, periodStartedAt } = before;
    const expiresAt = earliest(before.expiresAt, readAt);
    best = { store, sandbox, productId, isTrial, periodStartedAt, expiresAt, paymentFailedAt: null, willRenew: false };
  }
  if (best) {
    const now = best;
    const changed =
      !before ||
      now.productId !== before.productId ||
      now.willRenew !== before.willRenew ||
      endOf(now) !== endOf(before) ||
      now.paymentFailedAt?.getTime() !== before.paymentFailedAt?.getTime();
    await save(db, userId, now, { readAt, eventAt, untold: isEvent || changed });
  }
  const [row] = await db.select().from(userSubscriptions).where(isRow(userId, 'stripe'));

  // Stripe goes on charging after a refund unless the subscription is cancelled.
  for (const sub of subs) {
    if (!row?.refundedIds.includes(sub.id) || sub.status === 'canceled') continue;
    await cancelSubscription(stripeKey, sub.id);
    Object.assign(sub, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) });
    log.info({ event: 'billing.refund.cancelled', userId }, 'Cancelled a refunded subscription');
  }
  return { subs, row };
}

export interface SyncOptions {
  /** When the event that led to this happened. */
  eventAt?: Date;
  /** The purchases moved to another account: end the Apple rows no longer listed here. */
  movedAway?: boolean;
}

/** Read this account's purchases from RevenueCat and save Apple's. */
async function syncApple(
  db: Database,
  userId: string,
  { eventAt, movedAway = false }: SyncOptions,
): Promise<Purchase[]> {
  const { revenueCatKey } = requireWebBilling();
  const readAt = new Date();
  const flags = appleSandboxFlags();
  const [purchases, ...rows] = await Promise.all([
    getPurchases(revenueCatKey, userId),
    ...flags.map((sandbox) => db.select().from(userSubscriptions).where(isRow(userId, 'app_store', sandbox))),
  ]);
  for (const [i, sandbox] of flags.entries()) {
    const best = latestFromApple(purchases, sandbox, rows[i]?.[0], movedAway ? readAt : null);
    if (best) await save(db, userId, best, { readAt, eventAt });
  }
  return purchases;
}

/**
 * The row for Apple's real purchases, or for its test ones. RevenueCat lists one of each
 * product, so in live mode a real one and a test one can hide each other; the row of the
 * hidden one stays. `endedAt`: when they moved to another account.
 */
function latestFromApple(
  purchases: Purchase[],
  sandbox: boolean,
  before: Subscription | undefined,
  endedAt: Date | null,
): Saved | undefined {
  let best: Saved | undefined;
  const listed = purchases.filter(
    (p) => p.is_sandbox === sandbox && p.store === 'app_store' && productPeriod(p.productId),
  );
  for (const purchase of listed) best = longest(best, fromApple(purchase, before));
  // One hidden behind the other kind may well be here still, whatever moved.
  const hidden = purchases.some((p) => p.productId === before?.productId && p.is_sandbox !== sandbox);
  // A purchase left out of the list hasn't ended. It runs to its own dates.
  if (before && !listed.some((p) => p.productId === before.productId)) {
    const { store, productId, isTrial, periodStartedAt, expiresAt, paymentFailedAt, willRenew } = before;
    const kept = { store, sandbox, productId, isTrial, periodStartedAt, expiresAt, paymentFailedAt, willRenew };
    best = longest(
      best,
      endedAt && !hidden
        ? { ...kept, expiresAt: earliest(expiresAt, endedAt), paymentFailedAt: null, willRenew: false }
        : kept,
    );
  }
  return best;
}

async function customerOf(db: Database, userId: string): Promise<{ customer: string | null } | undefined> {
  const [account] = await db
    .select({ customer: users.stripeCustomerId })
    .from(users)
    .where(eq(users.id, userId));
  return account;
}

async function syncBoth(
  db: Database,
  userId: string,
  options: SyncOptions,
): Promise<(InStripe & { purchases: Purchase[] }) | null> {
  const account = await customerOf(db, userId);
  if (!account) return null;
  const { customer } = account;
  // Neither waits for the other: one being down mustn't hold up what the other says.
  const [stripe, apple] = await Promise.allSettled([
    customer ? syncStripe(db, userId, customer, options) : { subs: [], row: undefined },
    syncApple(db, userId, options),
  ]);
  if (stripe.status === 'rejected') throw stripe.reason;
  if (apple.status === 'rejected') throw apple.reason;
  let found: InStripe = stripe.value;
  const purchases = apple.value;

  // Stripe's own report of a refund may have been lost. RevenueCat's word isn't
  // enough to end anything, so ask Stripe.
  const suspect = found.subs.some(
    (sub) =>
      isRunning(sub) &&
      purchases.some(
        (p) => p.store === 'stripe' && listedAs(sub).includes(p.productId) && sub.created * 1000 < Number(p.refunded_at),
      ),
  );
  if (customer && suspect) {
    for (const charge of await listCharges(requireWebBilling().stripeKey, customer)) {
      if (charge.refunded) found = (await endRefunded(db, userId, customer, charge)) ?? found;
    }
  }
  return { ...found, purchases };
}

/** Read what this account bought and save it. Null when there is no such account. */
export async function syncAccount(
  db: Database,
  userId: string,
  options: SyncOptions = {},
): Promise<Purchase[] | null> {
  return (await syncBoth(db, userId, options))?.purchases ?? null;
}

type Recorded = 'done' | 'pending' | 'not_paid' | 'not_ours';

/**
 * The page Stripe's checkout returns to. `userId` is who is signed in. It leaves
 * RevenueCat to the webhook, which comes at the same moment.
 */
export async function completeCheckout(db: Database, sessionId: string, userId: string): Promise<Recorded> {
  const billing = requireWebBilling();
  const session = await getCheckout(billing.stripeKey, sessionId);
  const owner = session && markedFor(session.metadata);
  if (!owner || owner !== userId) return 'not_ours';
  if (session.status !== 'complete' || !session.subscription) return 'not_paid';
  const seen = session.subscription;
  // Its first payment was refused, or still needs the buyer's bank.
  if (!hasBegun(seen)) return 'not_paid';
  const customer = (await customerOf(db, owner))?.customer ?? seen.customer;
  const { row } = await syncStripe(db, owner, customer, { seen });
  if (!row) return outOfStep(owner, seen);
  log.info({ event: 'billing.checkout.completed', userId, from: 'page' }, 'Checkout completed');
  return 'done';
}

function outOfStep(userId: string, sub: StripeSubscription): Recorded {
  if (!isRunning(sub)) return 'done';
  log.error({ event: 'billing.checkout.out_of_step', userId }, 'Stripe has a subscription that opens nothing');
  return 'pending';
}

/**
 * Stripe's webhook. `started` comes once for each subscription, when its trial or
 * first paid period begins, and `paid` for each payment and each one put right.
 * `since` is when that happened. `pending`: RevenueCat has to be told again.
 */
export async function subscriptionChanged(
  db: Database,
  id: string,
  what: 'started' | 'paid' | 'changed',
  since: Date,
): Promise<Recorded> {
  const billing = requireWebBilling();
  const subscription = await getSubscription(billing.stripeKey, id);
  const owner = subscription && markedFor(subscription.metadata);
  if (!owner) return 'not_ours';
  if (!hasBegun(subscription)) return 'not_paid';
  const account = await customerOf(db, owner);
  if (!account) {
    // Paid while deleting the account, where it can no longer be cancelled.
    if (subscription.status !== 'canceled') {
      await cancelSubscription(billing.stripeKey, subscription.id);
      log.warn({ event: 'billing.checkout.no_account', userId: owner }, 'Cancelled a subscription with no account');
    }
    return 'not_ours';
  }
  // Not the event's own customer: after one was deleted in Stripe there is a newer
  // one, with what is running now.
  const { row, subs } = await syncStripe(db, owner, account.customer ?? subscription.customer, {
    seen: subscription,
    eventAt: since,
    isEvent: true,
  });
  if (!row) return outOfStep(owner, subscription);
  if (isRunning(subscription) && (what === 'started' || !row.billedIn)) {
    await saveCountry(db, owner, subscription.customer);
  }
  if (what === 'started') {
    log.info({ event: 'billing.checkout.completed', userId: owner, from: 'webhook' }, 'Checkout completed');
  }
  // At a renewal Stripe starts the new period an hour before it takes the money, and
  // RevenueCat lists it only once it is paid.
  const mustList = what === 'changed' ? undefined : subs.find((sub) => sub.id === id && isRunning(sub));
  return (await tellRevenueCat(db, owner, subs, { mustList, since })) ? 'done' : 'pending';
}

/**
 * Where it was billed can be another country than where the buyer seemed to be, as
 * through a VPN. The sale stands: someone looks at it in Stripe before the trial ends.
 * That line names only the country, and the row says whose it is. Logged once, however
 * often Stripe sends the event. Without a country in Stripe the row keeps what it has.
 */
async function saveCountry(db: Database, userId: string, customer: string): Promise<void> {
  const billedIn = await billingCountry(requireWebBilling().stripeKey, customer);
  if (!billedIn) return;
  const changed = await db
    .update(userSubscriptions)
    .set({ billedIn })
    .where(and(isRow(userId, 'stripe'), sql`${userSubscriptions.billedIn} is distinct from ${billedIn}`))
    .returning({ userId: userSubscriptions.userId });
  if (changed.length > 0 && !saleCurrency(billedIn, { test: stripeIsSandbox() })) {
    log.error({ event: 'billing.sold_elsewhere', country: billedIn }, "Billed in a country the website doesn't sell in");
  }
}

/**
 * Stripe's webhook: money went back, here or straight from Stripe or Link. All of
 * the current period's payment ends access at once and for good. Anything else
 * changes nothing, and someone looks at it in Stripe.
 */
export async function chargeRefunded(db: Database, customer: string, chargeId: string): Promise<Recorded> {
  const [account] = await db.select({ id: users.id }).from(users).where(eq(users.stripeCustomerId, customer));
  if (!account) return 'not_ours';
  // Stripe sends the same event for part of a payment.
  const charge = await getCharge(requireWebBilling().stripeKey, chargeId);
  const ended = charge?.refunded ? await endRefunded(db, account.id, customer, charge) : null;
  if (!ended) {
    const reason = !charge ? 'no_such_charge' : charge.refunded ? 'earlier_period' : 'partial';
    log.warn({ event: 'billing.refund.ignored', userId: account.id, reason }, 'A refund that ends nothing');
    return 'done';
  }
  return (await tellRevenueCat(db, account.id, ended.subs)) ? 'done' : 'pending';
}

/** Null when this wasn't the payment for the current period of any subscription. */
async function endRefunded(
  db: Database,
  userId: string,
  customer: string,
  charge: StripeCharge,
): Promise<InStripe | null> {
  const { stripeKey } = requireWebBilling();
  if (!charge.payment_intent) return null;
  const subs = (await listSubscriptions(stripeKey, customer, { ended: true })).filter(hasBegun);
  let refunded: StripeSubscription | undefined;
  for (const sub of subs) {
    if (paidWith((await latestInvoice(stripeKey, sub.id)).invoice) !== charge.payment_intent) continue;
    refunded = sub;
    break;
  }
  if (!refunded) return null;
  const { id } = refunded;
  const mine = isRow(userId, 'stripe');
  const [known] = await db.select({ ids: userSubscriptions.refundedIds }).from(userSubscriptions).where(mine);
  // Its start was never heard of, and the refund needs a row to be kept in.
  if (!known) await syncStripe(db, userId, customer);
  const another = subs.some((sub) => sub.id !== id && isRunning(sub) && !known?.ids.includes(sub.id));
  const now = new Date();
  // Before anything else that can fail.
  await db
    .update(userSubscriptions)
    .set({
      refundedIds: sql`array_append(array_remove(${userSubscriptions.refundedIds}, ${id}), ${id})`,
      updatedAt: now,
      untoldSince: sql`coalesce(${userSubscriptions.untoldSince}, ${now.toISOString()}::timestamptz)`,
      ...(another
        ? {}
        : {
            expiresAt: sql`least(${userSubscriptions.expiresAt}, ${now.toISOString()}::timestamptz)`,
            paymentFailedAt: null,
            willRenew: false,
          }),
    })
    .where(mine);
  // Cancels it too.
  return syncStripe(db, userId, customer);
}

/**
 * Read everything again, and with `tell` pass on what RevenueCat hasn't heard.
 * False when it still hasn't.
 */
export async function refreshAccount(
  db: Database,
  userId: string,
  { tell = false }: { tell?: boolean } = {},
): Promise<boolean> {
  const found = await syncBoth(db, userId, {});
  if (!found) return true;
  if (found.subs.filter(isRunning).length > 1) {
    log.error({ event: 'billing.paying_twice', userId }, 'Stripe has two running subscriptions for one account');
  }
  const running = found.subs.find(isRunning);
  // The event that would have said so was lost.
  if (running && found.row && !found.row.billedIn) await saveCountry(db, userId, running.customer);
  if (!tell || !found.row?.untoldSince) return true;
  return tellRevenueCat(db, userId, found.subs, { mustList: running });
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
          sql`${sub.expiresAt} > ${ago(30 * DAY_MS).toISOString()}::timestamptz`,
        ),
        // RevenueCat wasn't told of the last change, and Stripe's next try had its chance.
        and(
          lt(sub.untoldSince, ago(HOUR_MS / 6)),
          or(isNull(users.billingCheckedAt), lt(users.billingCheckedAt, ago(HOUR_MS))),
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
      if (!(await refreshAccount(db, userId, { tell: true }))) failed += 1;
    } catch (err) {
      failed += 1;
      log.warn({ event: 'billing.check.failed', userId, err }, 'Could not check a subscription');
    }
  }
  return { checked: due.length - failed, failed };
}
