/**
 * The Showbook subscription: who has it, and what is open without it.
 *
 * Paying is in `billing/`, and whether any of it is on in `billing/mode.ts`. While
 * it is off nothing here reads the database, nothing is locked and the clients
 * show no sign of it.
 *
 * While it applies to an account, everything needs a trial or a paid
 * subscription except `OPEN_PROCEDURES`, the data download and the public
 * pages. The check is in `enforceAuth` (trpc.ts), so a new procedure is locked
 * by default. The plain API routes call `subscriptionRefusal`
 * (apps/web/lib/subscription-gate.ts).
 */

import { TRPCError } from '@trpc/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import { users, userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { accessPolicyOn, billingMode, freeBefore, freeEmails, testEmails } from './billing/mode';
import { saleCurrency } from './billing/regions';
import { hasUsedTrial } from './billing/trials';
import {
  isDemoUserId,
  needsSubscription,
  type PlanStatus,
  type SubscriptionCurrency,
  type SubscriptionOffer,
  type SubscriptionPeriod,
  type SubscriptionState,
  type SubscriptionStatus,
  type SubscriptionStore,
} from '@showbook/shared';

const log = child({ component: 'api.subscription' });

type Db = Pick<Database, 'select'>;
export type Subscription = typeof userSubscriptions.$inferSelect;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** How long after a failed payment the store may still try it. Apple's limit; Stripe's is 2 weeks. */
const RETRY_DAYS = 60;

export interface WebBilling {
  stripeKey: string;
  revenueCatKey: string;
  /** Only for reporting a Stripe purchase. Not a secret. */
  revenueCatStripeKey: string;
}

/**
 * The keys for paying on the website, or null when they aren't all set. Then
 * subscribing on the website only changes a pretend subscription, in test mode.
 */
export function webBilling(): WebBilling | null {
  if (billingMode() === 'off') return null;
  const {
    STRIPE_SECRET_KEY: stripeKey,
    REVENUECAT_SECRET_KEY: revenueCatKey,
    REVENUECAT_STRIPE_PUBLIC_KEY: revenueCatStripeKey,
  } = process.env;
  return stripeKey && revenueCatKey && revenueCatStripeKey
    ? { stripeKey, revenueCatKey, revenueCatStripeKey }
    : null;
}

/**
 * The iPhone app's public key, or null when Apple isn't connected. Then
 * subscribing on the phone only changes a pretend subscription, or is refused in live
 * mode. The app gets it from here, so a server decides whether its phones can buy. It takes the
 * website's keys too: those read back what was bought.
 */
export function appStoreKey(): string | null {
  const key = process.env.REVENUECAT_IOS_PUBLIC_KEY;
  // Every client gets it, so a secret key put here by mistake must not count.
  return webBilling() && key?.startsWith('appl_') ? key : null;
}

/** Whether a real store takes the payment, and not the test buttons. */
export function sellsFor(store: SubscriptionStore): boolean {
  return store === 'stripe' ? webBilling() !== null : appStoreKey() !== null;
}

function readNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** With VAT inside, except in dollars. Each has to match Stripe's. */
const PRICES: Record<SubscriptionCurrency, { monthly: number; yearly: number }> = {
  usd: { monthly: 2.99, yearly: 24.99 },
  eur: { monthly: 3.49, yearly: 29.99 },
  gbp: { monthly: 2.99, yearly: 24.99 },
  czk: { monthly: 79, yearly: 699 },
  dkk: { monthly: 29, yearly: 199 },
  huf: { monthly: 1490, yearly: 9990 },
  pln: { monthly: 14.99, yearly: 99.99 },
  ron: { monthly: 14.99, yearly: 129.99 },
  sek: { monthly: 39, yearly: 299 },
};

/** The test country shows another country's version of the page, in test mode only. */
function currencyIn(country: string | null | undefined): SubscriptionCurrency | null {
  const test = billingMode() === 'test';
  return saleCurrency((test && process.env.BILLING_TEST_COUNTRY) || country, { test });
}

/** For a visitor from this country, as Cloudflare names it. */
export function subscriptionOffer(country?: string | null): SubscriptionOffer {
  const currency = currencyIn(country) ?? 'usd';
  const suffix = currency.toUpperCase();
  const yearly = readNumber(`BILLING_YEARLY_${suffix}`, PRICES[currency].yearly);
  return {
    currency,
    monthly: readNumber(`BILLING_MONTHLY_${suffix}`, PRICES[currency].monthly),
    // 0 means there is no yearly price.
    yearly: yearly > 0 ? yearly : null,
    trialDays: Math.floor(readNumber('BILLING_TRIAL_DAYS', 14)),
  };
}

/** Whether what the website sells now is a test purchase. Live mode ignores Stripe's test ones. */
export function stripeIsSandbox(): boolean {
  return billingMode() !== 'live';
}

/**
 * Which of Apple's purchases count: test ones in test mode, and in live mode both,
 * because App Review and TestFlight buy in Apple's sandbox on the live server.
 */
export function appleSandboxFlags(): boolean[] {
  if (billingMode() === 'test') return [true];
  return appStoreKey() ? [false, true] : [false];
}

/** Test purchases open this many accounts at once in live mode, or TestFlight would be a free version. */
const MOST_TEST_ACCOUNTS = 10;

// ---------------------------------------------------------------------------
// Who has it
// ---------------------------------------------------------------------------

const PRODUCTS: Record<string, SubscriptionPeriod> = {
  showbook_monthly: 'monthly',
  showbook_yearly: 'yearly',
};
export function productFor(period: SubscriptionPeriod): string {
  return `showbook_${period}`;
}
export function productPeriod(productId: string): SubscriptionPeriod | null {
  return PRODUCTS[productId] ?? null;
}

/**
 * Each store's row stands on its own: a purchase that a payment provider's
 * answer leaves out hasn't ended, and its row runs to its own dates.
 */
export interface SubscriptionAccess {
  state: SubscriptionState;
  /** The one to show: the healthiest that is running, or the last that ended. */
  subscription: Subscription | null;
  /** All of them, in the order to show them. */
  subscriptions: Subscription[];
  /** Every one that is still running. */
  running: Subscription[];
  email: string | null;
}

/**
 * A subscription that is due to renew stays open this much longer. Stripe takes
 * an hour or more to charge a renewal, and the report of it can be late.
 */
export const RENEWAL_SLACK_MS = 24 * 60 * 60 * 1000;

function hasEnded(sub: Subscription, now: Date): boolean {
  const renewing = sub.willRenew && !sub.paymentFailedAt;
  return sub.expiresAt.getTime() + (renewing ? RENEWAL_SLACK_MS : 0) <= now.getTime();
}

export function subscriptionState(sub: Subscription, now: Date): SubscriptionState {
  const failedAt = sub.paymentFailedAt;
  if (hasEnded(sub, now)) {
    const retried = failedAt && sub.willRenew && failedAt.getTime() + RETRY_DAYS * 86_400_000 > now.getTime();
    return retried ? 'unpaid' : 'ended';
  }
  if (failedAt) return 'payment_problem';
  if (!sub.willRenew) return 'cancelled';
  return sub.isTrial ? 'trial' : 'active';
}

/** Which of two to show: one that will charge before one that won't. */
const SHOW_FIRST: SubscriptionState[] = ['active', 'trial', 'payment_problem', 'cancelled', 'unpaid', 'ended'];

/**
 * Free for good. An account only ever holds an address that Google or Apple said was
 * verified, so a match is enough. An Apple Hide My Email address isn't the person's own
 * and matches nothing.
 */
function isFree(account: { email: string | null; createdAt: Date }): boolean {
  const cutoff = freeBefore();
  const email = account.email?.trim().toLowerCase();
  return (cutoff !== null && account.createdAt < cutoff) || (email !== undefined && freeEmails().includes(email));
}

/**
 * For the sign-in log lines: `free: true` keeps an account that is free for good, or one of
 * the operator's test accounts, off the money dashboard, even while a subscription it bought
 * earlier runs. Nothing for anyone else, or when it can't be read: a log line must not fail
 * the sign-in.
 */
export async function signInMark(db: Db, userId: string | undefined): Promise<{ free?: true }> {
  if (!userId) return {};
  try {
    const [account] = await db
      .select({ email: users.email, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId));
    if (!account) return {};
    const email = account.email?.trim().toLowerCase();
    return isFree(account) || (email !== undefined && testEmails().includes(email)) ? { free: true } : {};
  } catch (err) {
    log.warn({ event: 'auth.signin_mark_failed', userId, err }, 'Could not tell whether a sign-in is from a free account');
    return {};
  }
}

/** Whether this account's test purchase is among the latest ones, so that a new App Review always gets in. */
async function isLatestTester(db: Db, userId: string, now: Date): Promise<boolean> {
  const sub = userSubscriptions;
  const at = now.toISOString();
  // As in `hasEnded`.
  const running = (row: string) => sql.raw(
    `${row}.expires_at > '${at}'::timestamptz - CASE WHEN ${row}.will_renew AND ${row}.payment_failed_at IS NULL
      THEN interval '${RENEWAL_SLACK_MS / 1000} seconds' ELSE interval '0' END`,
  );
  const latest = await db
    .select({ userId: sub.userId })
    .from(sub)
    .where(
      and(
        eq(sub.store, 'app_store'),
        eq(sub.sandbox, true),
        running('user_subscriptions'),
        // Paying for real, so it needs no place here.
        sql`NOT EXISTS (SELECT 1 FROM ${sub} paid
          WHERE paid.user_id = ${sub.userId} AND NOT paid.sandbox AND ${running('paid')})`,
      ),
    )
    .orderBy(desc(sub.periodStartedAt), sub.userId)
    .limit(MOST_TEST_ACCOUNTS);
  return latest.some((row) => row.userId === userId);
}

/** What counts in live mode: real purchases, and Apple's test ones within the limit. */
async function countedLive(db: Db, userId: string, subs: Subscription[], now: Date): Promise<Subscription[]> {
  const real = subs.filter((sub) => !sub.sandbox);
  if (real.some((sub) => !hasEnded(sub, now)) || !appleSandboxFlags().includes(true)) return real;
  const tests = subs.filter((sub) => sub.sandbox && sub.store === 'app_store' && !hasEnded(sub, now));
  return tests.length > 0 && (await isLatestTester(db, userId, now)) ? [...tests, ...real] : real;
}

/** Where the account stands, or null when the subscription doesn't apply to it. */
export async function getSubscriptionAccess(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<SubscriptionAccess | null> {
  // Every visitor shares the demo, and it can't subscribe.
  if (billingMode() === 'off' || isDemoUserId(userId)) return null;
  const rows = await db
    .select({
      email: users.email,
      createdAt: users.createdAt,
      subscription: userSubscriptions,
    })
    .from(users)
    .leftJoin(userSubscriptions, eq(userSubscriptions.userId, users.id))
    .where(eq(users.id, userId));
  const [account] = rows;
  if (!account) return null;

  const bought = rows.flatMap(({ subscription }) =>
    // Access comes only from this app's own products.
    subscription && productPeriod(subscription.productId) ? [subscription] : [],
  );
  const counted = billingMode() === 'live' ? await countedLive(db, userId, bought, now) : bought;
  const subscriptions = counted.sort((a, b) => {
    const rank = (sub: Subscription) => SHOW_FIRST.indexOf(subscriptionState(sub, now));
    return rank(a) - rank(b) || b.expiresAt.getTime() - a.expiresAt.getTime();
  });
  const running = subscriptions.filter((sub) => !hasEnded(sub, now));
  const subscription = subscriptions[0] ?? null;
  const state = subscription ? subscriptionState(subscription, now) : 'none';
  const access = { state, subscription, subscriptions, running, email: account.email };
  // One that is running is still shown, or nobody could cancel it.
  return needsSubscription(access) && isFree(account) ? { ...access, state: 'included' } : access;
}

/** False when this account has to subscribe before it can use the app. */
export async function canUseApp(db: Db, userId: string): Promise<boolean> {
  // Free Logbook is open to everyone. What costs money is checked where it is
  // spent (access-policy.ts).
  if (accessPolicyOn()) return true;
  return !needsSubscription(await getSubscriptionAccess(db, userId));
}

// ---------------------------------------------------------------------------
// The refusal
// ---------------------------------------------------------------------------

/**
 * What an account that has to subscribe can still call: subscribing, and
 * leaving. Apple requires in-app account deletion whatever the account paid.
 */
const OPEN_PROCEDURES: ReadonlySet<string> = new Set([
  'subscription.status',
  'subscription.checkout',
  'subscription.manage',
  'subscription.refresh',
  'subscription.withdrawal',
  'subscription.withdraw',
  'subscription.testSubscribe',
  'subscription.testEvent',
  'account.access',
  'account.delete',
  'shows.deleteAll',
  'push.revoke',
]);

/**
 * FORBIDDEN, not TOO_MANY_REQUESTS: the clients retry those by themselves, and
 * the phone keeps a refused offline change on screen instead of resending it.
 * The formatter in trpc.ts adds `data.subscriptionRequired`. A connected
 * assistant reads the message out, so it has to make sense on its own.
 */
export class SubscriptionRequiredError extends TRPCError {
  constructor() {
    super({
      code: 'FORBIDDEN',
      message: 'This Showbook account needs a subscription. Open Showbook to subscribe.',
    });
    this.name = 'SubscriptionRequiredError';
  }
}

export async function assertCanCall(db: Db, userId: string, path: string): Promise<void> {
  if (billingMode() === 'off' || OPEN_PROCEDURES.has(path)) return;
  if (!(await canUseApp(db, userId))) throw new SubscriptionRequiredError();
}

/** True for one made with the test buttons, which no store knows about. */
export function isPretend(sub: Subscription | null): boolean {
  return billingMode() === 'test' && sub !== null && sub.sandbox && !sellsFor(sub.store);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

let saidNoCountry = '';

/** The website sells nothing then, and shows no button that could fail. */
function sayNoCountry(now: Date): void {
  const today = now.toISOString().slice(0, 10);
  if (saidNoCountry === today) return;
  saidNoCountry = today;
  log.error({ event: 'billing.no_country' }, 'No country from Cloudflare, so the website sells nothing');
}

/** What the clients show. Null hides the subscription everywhere. */
export async function getSubscriptionStatus(
  db: Db,
  userId: string,
  country?: string | null,
  now: Date = new Date(),
): Promise<SubscriptionStatus | null> {
  // The clients lock the whole app on this. With plans they ask `pass.status`.
  return accessPolicyOn() ? null : readSubscriptionStatus(db, userId, country, now);
}

/** The same, also while Free, Pass and Pro apply. */
export async function readSubscriptionStatus(
  db: Db,
  userId: string,
  country?: string | null,
  now: Date = new Date(),
): Promise<SubscriptionStatus | null> {
  const access = await getSubscriptionAccess(db, userId, now);
  if (!access) return null;
  const { state, subscriptions, email } = access;
  // One the store is still trying to charge for has to stay in sight.
  const shown = subscriptions.filter((sub) => !hasEnded(sub, now) || subscriptionState(sub, now) === 'unpaid');
  const live = shown[0] ?? null;
  const offer = subscriptionOffer(country);
  const billing = webBilling();
  const soldOnWeb = currencyIn(country) !== null;
  if (billing && !country && !soldOnWeb) sayNoCountry(now);
  // Trying it in TestFlight doesn't use up the real one.
  const hadOne = subscriptions.some((sub) => billingMode() === 'test' || !sub.sandbox);
  const trialUsed = hadOne || (billing !== null && (await hasUsedTrial(db, userId)));
  return {
    state,
    stores: shown.map((sub) => sub.store),
    sandbox: live?.sandbox ?? false,
    testMode: billingMode() === 'test',
    pretend: isPretend(live),
    webCheckout: billing !== null,
    soldOnWeb,
    appStoreKey: appStoreKey(),
    period: live ? productPeriod(live.productId) : null,
    endsAt: live ? live.expiresAt.toISOString() : null,
    email,
    offer: trialUsed ? { ...offer, trialDays: 0 } : offer,
  };
}

/** Each store on its own, for the page that tells two subscriptions apart. */
export async function readStorePlans(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<Pick<PlanStatus, 'stores' | 'webRefunded'>> {
  const subscriptions = (await getSubscriptionAccess(db, userId, now))?.subscriptions ?? [];
  return {
    stores: subscriptions
      .map((sub) => ({ store: sub.store, state: subscriptionState(sub, now), endsAt: sub.expiresAt.toISOString() }))
      .filter(({ state }) => state !== 'ended'),
    // Worth saying for a month, then the page goes back to the renewal date.
    webRefunded: subscriptions.some(
      (sub) =>
        sub.store === 'stripe' &&
        sub.refundedIds.length > 0 &&
        hasEnded(sub, now) &&
        sub.expiresAt.getTime() > now.getTime() - 30 * 86_400_000,
    ),
  };
}
