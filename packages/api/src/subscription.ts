/**
 * The Showbook subscription: who has it, and what is open without it.
 *
 * Off unless `BILLING_MODE=test`. While it is off nothing here reads the
 * database, nothing is locked and the clients show no sign of it.
 * There is no mode that takes real payments yet: any other value counts as
 * off, so nobody can be locked out with no way to pay. So does test mode on
 * the live database, or with a `BILLING_FREE_BEFORE` that can't be read, where
 * it would lock accounts that are meant to stay open.
 *
 * While it applies to an account, everything needs a trial or a paid
 * subscription except `OPEN_PROCEDURES`, the data download and the public
 * pages. The check is in `enforceAuth` (trpc.ts), so a new procedure is locked
 * by default. The plain API routes call `subscriptionRefusal`
 * (apps/web/lib/subscription-gate.ts).
 */

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { users, userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import {
  isDemoUserId,
  needsSubscription,
  type SubscriptionOffer,
  type SubscriptionPeriod,
  type SubscriptionState,
  type SubscriptionStatus,
} from '@showbook/shared';

const log = child({ component: 'api.subscription' });

type Db = Pick<Database, 'select'>;
export type Subscription = typeof userSubscriptions.$inferSelect;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** How long the app stays open after a failed payment. Apple retries for up to this long. */
export const GRACE_DAYS = 16;

let warned: string | null = null;

/** By name, as scripts/guard-not-prod-db.mjs does. */
function isLiveDatabase(): boolean {
  return /\/showbook_prod(_[^/?]*)?(\?|$)/.test(process.env.DATABASE_URL ?? '');
}

export function billingMode(): 'off' | 'test' {
  const mode = process.env.BILLING_MODE || 'off';
  if (mode === 'off') return mode;
  const reason = refusedBecause(mode);
  if (!reason) return 'test';
  if (warned !== reason) {
    warned = reason;
    log.warn(
      { event: 'subscription.mode_refused', mode, reason },
      'BILLING_MODE can not be used here; the subscription stays off',
    );
  }
  return 'off';
}

function refusedBecause(mode: string): 'unknown_mode' | 'live_database' | 'bad_free_before' | null {
  if (mode !== 'test') return 'unknown_mode';
  if (isLiveDatabase()) return 'live_database';
  return process.env.BILLING_FREE_BEFORE && !freeBefore() ? 'bad_free_before' : null;
}

function readNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function subscriptionOffer(): SubscriptionOffer {
  const yearly = readNumber('BILLING_YEARLY_USD', 19.99);
  return {
    monthlyUsd: readNumber('BILLING_MONTHLY_USD', 2.99),
    // 0 means there is no yearly price.
    yearlyUsd: yearly > 0 ? yearly : null,
    trialDays: Math.floor(readNumber('BILLING_TRIAL_DAYS', 14)),
  };
}

/** Accounts made before this have the app free for good. Unset: none do. */
function freeBefore(): Date | null {
  const raw = process.env.BILLING_FREE_BEFORE;
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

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
  /** Every one that is still running. */
  running: Subscription[];
  email: string | null;
}

/** When access stops for this subscription if nothing else happens. */
export function subscriptionEndsAt(sub: Subscription): Date {
  const grace = sub.graceUntil;
  return grace && grace > sub.expiresAt ? grace : sub.expiresAt;
}

export function subscriptionState(sub: Subscription, now: Date): SubscriptionState {
  if (subscriptionEndsAt(sub) <= now) return 'ended';
  if (sub.graceUntil) return 'payment_problem';
  if (!sub.willRenew) return 'cancelled';
  return sub.isTrial ? 'trial' : 'active';
}

/** Which of two to show: one that will charge before one that won't. */
const SHOW_FIRST: SubscriptionState[] = ['active', 'trial', 'payment_problem', 'cancelled', 'ended'];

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

  const subscriptions = rows
    .flatMap(({ subscription }) =>
      // Access comes only from this app's own products.
      subscription && productPeriod(subscription.productId) ? [subscription] : [],
    )
    .sort((a, b) => {
      const rank = (sub: Subscription) => SHOW_FIRST.indexOf(subscriptionState(sub, now));
      return (
        rank(a) - rank(b) || subscriptionEndsAt(b).getTime() - subscriptionEndsAt(a).getTime()
      );
    });
  const running = subscriptions.filter((sub) => subscriptionState(sub, now) !== 'ended');
  const subscription = subscriptions[0] ?? null;
  const state = subscription ? subscriptionState(subscription, now) : 'none';
  const access = { state, subscription, running, email: account.email };
  const cutoff = freeBefore();
  if (needsSubscription(access) && cutoff && account.createdAt < cutoff) {
    return { ...access, state: 'included' };
  }
  return access;
}

/** False when this account has to subscribe before it can use the app. */
export async function canUseApp(db: Db, userId: string): Promise<boolean> {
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
  'subscription.testSubscribe',
  'subscription.testEvent',
  'account.access',
  'account.delete',
  'shows.deleteAll',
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

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/** What the clients show. Null hides the subscription everywhere. */
export async function getSubscriptionStatus(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<SubscriptionStatus | null> {
  const access = await getSubscriptionAccess(db, userId, now);
  if (!access) return null;
  const { state, subscription, running, email } = access;
  const live = running[0] ?? null;
  const offer = subscriptionOffer();
  return {
    state,
    stores: running.map((sub) => sub.store),
    sandbox: live?.sandbox ?? false,
    period: live ? productPeriod(live.productId) : null,
    endsAt: live ? subscriptionEndsAt(live).toISOString() : null,
    email,
    // One trial an account.
    offer: subscription ? { ...offer, trialDays: 0 } : offer,
  };
}
