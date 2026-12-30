/**
 * The EU and UK right to withdraw: within 14 days the buyer can end the contract
 * at once and get the money back. Cancelling is something else: it stops the
 * next payment. Only for purchases on the website; Apple handles its own.
 *
 * The windows are the UK's for both, which are the wider ones: 14 days from
 * subscribing, from the first payment, and from each yearly renewal. The whole
 * payment is refunded. The free trial stays used, but nothing stops someone from
 * paying, withdrawing and subscribing again: the law has no limit either.
 */

import { and, eq, lte, sql } from 'drizzle-orm';
import { users, userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { WITHDRAWAL_DAYS, type SubscriptionCurrency } from '@showbook/shared';
import { enqueueWithdrawal, type WithdrawalJob } from '../job-queue';
import type { WebBilling } from '../subscription';
import { canWithdraw } from './regions';
import { reportStripePurchase } from './revenuecat';
import {
  billingCountry,
  cancelSubscription,
  latestInvoice,
  listSubscriptions,
  refundPayment,
  type StripeSubscription,
} from './stripe';
import { refreshAccount, requireWebBilling } from './sync';

const log = child({ component: 'api.billing' });

const DAY_MS = 86_400_000;

export interface Refund {
  amount: number;
  currency: SubscriptionCurrency;
}
/** What the confirmation says. `at` is when it was asked for, as ISO text. */
export interface WithdrawalEmail {
  userId: string;
  email: string;
  subscription: string;
  at: string;
  refund: Refund | null;
  open: boolean;
  /** A payment that came after the first email, now refunded. */
  late: boolean;
}
export interface Withdrawal {
  subscription: string;
  /** The last day to do it. */
  until: Date;
  /** Null when nothing was paid, as during the trial. */
  refund: (Refund & { paymentIntent: string }) | null;
}

/** When the current window opened, or null when there is none. */
function windowStart(sub: StripeSubscription): Date | null {
  const [item] = sub.items.data;
  if (!item) return null;
  const at = (seconds: number) => new Date(seconds * 1000);
  if (sub.status === 'trialing') return at(sub.created);
  const firstPaid = sub.trial_end ?? sub.created;
  const isFirst = Math.abs(item.current_period_start - firstPaid) < DAY_MS / 1000;
  return isFirst || item.price.recurring?.interval === 'year' ? at(item.current_period_start) : null;
}

/** What this customer can withdraw from now, or null. */
export async function findWithdrawal(
  billing: WebBilling,
  customer: string,
  now: Date = new Date(),
): Promise<Withdrawal | null> {
  const billedIn = await billingCountry(billing.stripeKey, customer);
  for (const sub of await listSubscriptions(billing.stripeKey, customer)) {
    if (sub.status === 'incomplete' || !canWithdraw(billedIn, sub.currency)) continue;
    const start = windowStart(sub);
    if (!start) continue;
    const until = new Date(start.getTime() + WITHDRAWAL_DAYS * DAY_MS);
    // The last day counts to its end, wherever the buyer is.
    if (now.getTime() >= until.getTime() + DAY_MS) continue;
    return { subscription: sub.id, until, refund: (await newestInvoice(billing, sub.id)).payment };
  }
  return null;
}

type Payment = Withdrawal['refund'];

/** `open` while a payment for the newest invoice could still go through. */
async function newestInvoice(
  billing: WebBilling,
  id: string,
): Promise<{ payment: Payment; open: boolean }> {
  const invoice = await latestInvoice(billing.stripeKey, id);
  if (invoice?.status !== 'paid' || invoice.amount_paid === 0) {
    return { payment: null, open: invoice?.status === 'open' || invoice?.status === 'draft' };
  }
  const paid = invoice.payments?.data.find((p) => p.status === 'paid')?.payment.payment_intent;
  // Never tell someone they get nothing back when they did pay.
  if (!paid) throw new Error('Stripe has a paid invoice with no payment to refund');
  return {
    payment: {
      amount: invoice.amount_paid / 100,
      currency: invoice.currency as SubscriptionCurrency,
      paymentIntent: paid,
    },
    open: false,
  };
}

/** `open`: a payment could still go through, and would be refunded then. */
export interface WithdrawalResult {
  refund: Refund | null;
  open: boolean;
}

/**
 * Queued before anything is refunded, so a failure or a restart half-way
 * doesn't lose the withdrawal or its email. Null when none is possible.
 */
export async function withdraw(
  db: Database,
  billing: WebBilling,
  account: { userId: string; email: string | null; customer: string },
): Promise<(WithdrawalResult & { finished: boolean }) | null> {
  const found = await findWithdrawal(billing, account.customer);
  if (!found) return null;
  const { userId, email } = account;
  const job = { userId, email, subscription: found.subscription, at: new Date().toISOString() };
  await enqueueWithdrawal(job, 60);
  try {
    const { refund, open } = await finishWithdrawal(db, job);
    return { refund, open, finished: true };
  } catch (err) {
    log.warn({ event: 'billing.withdrawal.deferred', userId, err }, 'A withdrawal is left to its job');
    return { refund: null, open: false, finished: false };
  }
}

/** Refunds, cancels and closes the account. Safe to repeat. */
export async function finishWithdrawal(
  db: Database,
  { userId, subscription, at }: Pick<WithdrawalJob, 'userId' | 'subscription' | 'at'>,
): Promise<WithdrawalResult & { reported: boolean }> {
  const billing = requireWebBilling();
  // Refund first: if the server stops here, nobody is cancelled and unpaid. When
  // Stripe refuses the refund, it still has to stop charging.
  let refused: unknown = null;
  const giveBack = async (payment: Payment) => {
    if (!payment) return;
    await refundPayment(billing.stripeKey, payment.paymentIntent).catch((err: unknown) => {
      refused = err;
    });
  };
  const first = await newestInvoice(billing, subscription);
  await giveBack(first.payment);
  await cancelSubscription(billing.stripeKey, subscription);
  // A renewal may have been paid in between.
  const last = await newestInvoice(billing, subscription);
  if (last.payment?.paymentIntent !== first.payment?.paymentIntent) await giveBack(last.payment);

  const sub = userSubscriptions;
  await db
    .update(sub)
    .set({
      expiresAt: sql`least(${sub.expiresAt}, ${at}::timestamptz)`,
      graceUntil: null,
      willRenew: false,
      // A sync that read Stripe before the cancellation can't undo this.
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(sub.userId, userId),
        eq(sub.store, 'stripe'),
        eq(sub.sandbox, true),
        // Not one bought since.
        lte(sub.periodStartedAt, new Date(at)),
      ),
    );
  const reported = await tellRevenueCat(db, billing, userId, subscription);
  if (refused) {
    log.error({ event: 'billing.withdrawal.refund_failed', userId, err: refused }, 'Could not refund a withdrawal');
    throw refused;
  }
  const payment = last.payment ?? first.payment;
  return {
    refund: payment && { amount: payment.amount, currency: payment.currency },
    open: last.open,
    reported,
  };
}

/** Otherwise it lists the purchase as running until it hears from Stripe. */
async function tellRevenueCat(
  db: Database,
  billing: WebBilling,
  userId: string,
  subscription: string,
): Promise<boolean> {
  try {
    // RevenueCat has forgotten a deleted account, and has to go on doing so.
    const [account] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!account) return true;
    await reportStripePurchase(billing.revenueCatStripeKey, userId, subscription);
    // With anything bought since.
    await refreshAccount(db, userId);
    return true;
  } catch (err) {
    log.warn({ event: 'billing.withdrawal.not_reported', userId, err }, 'Could not tell RevenueCat of a withdrawal');
    return false;
  }
}

const LOOK_AGAIN_S = 12 * 60 * 60;
/** Two weeks: the slowest bank payment takes about that long. */
const LOOKS = 28;

/**
 * What the queue runs: finish, confirm by email, and look again while something
 * is open. A payment refunded by a later look gets an email of its own.
 */
export async function runWithdrawal(
  db: Database,
  job: WithdrawalJob,
  sendEmail: (mail: WithdrawalEmail) => Promise<void>,
): Promise<void> {
  const { refund, open, reported } = await finishWithdrawal(db, job);
  const { userId, email, subscription, at, looks = 0, refunded = false } = job;
  const late = looks > 0;
  if (!late) {
    log.info({ event: 'billing.withdrawn', userId, refunded: refund !== null }, 'Withdrew from a subscription');
  }
  if (email && (!late || (refund && !refunded))) {
    await sendEmail({ userId, email, subscription, at, refund, open, late });
  }
  if (!open && reported) return;
  if (looks < LOOKS) {
    await enqueueWithdrawal({ ...job, looks: looks + 1, refunded: refund !== null }, LOOK_AGAIN_S);
  } else log.warn({ event: 'billing.withdrawal.unsettled', userId }, 'Gave up looking at a withdrawal');
}
