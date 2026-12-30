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
import { userSubscriptions, type Database } from '@showbook/db';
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
import { requireWebBilling, syncAccount } from './sync';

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

/**
 * Queued before anything is refunded, so a failure or a restart half-way
 * doesn't lose the withdrawal or its email. Null when none is possible.
 */
export async function withdraw(
  db: Database,
  billing: WebBilling,
  account: { userId: string; email: string | null; customer: string },
): Promise<{ refund: Refund | null; finished: boolean } | null> {
  const found = await findWithdrawal(billing, account.customer);
  if (!found) return null;
  const { userId, email } = account;
  const job = { userId, email, subscription: found.subscription, at: new Date().toISOString() };
  await enqueueWithdrawal(job, 60);
  try {
    return { ...(await finishWithdrawal(db, job)), finished: true };
  } catch (err) {
    log.warn({ event: 'billing.withdrawal.deferred', userId, err }, 'A withdrawal is left to its job');
    return { refund: null, finished: false };
  }
}

/**
 * Refunds, cancels and closes the account. Safe to repeat. `settled` is false
 * while a payment could still arrive or RevenueCat hasn't been told.
 */
export async function finishWithdrawal(
  db: Database,
  { userId, subscription, at }: Pick<WithdrawalJob, 'userId' | 'subscription' | 'at'>,
): Promise<{ refund: Refund | null; settled: boolean }> {
  const billing = requireWebBilling();
  // Refund first: if the next step fails, nobody is cancelled and unpaid.
  const first = await newestInvoice(billing, subscription);
  if (first.payment) await refundPayment(billing.stripeKey, first.payment.paymentIntent);
  await cancelSubscription(billing.stripeKey, subscription);
  // A renewal may have been paid in between.
  const last = await newestInvoice(billing, subscription);
  if (last.payment && last.payment.paymentIntent !== first.payment?.paymentIntent) {
    await refundPayment(billing.stripeKey, last.payment.paymentIntent);
  }
  const sub = userSubscriptions;
  const ended = await db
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
    )
    .returning({ userId: sub.userId });
  const payment = last.payment ?? first.payment;
  log.info({ event: 'billing.withdrawn', userId, refunded: payment !== null }, 'Withdrew from a subscription');
  return {
    refund: payment && { amount: payment.amount, currency: payment.currency },
    // No row: the account was deleted, and RevenueCat has forgotten it.
    settled: !last.open && (ended.length === 0 || (await tellRevenueCat(db, billing, userId, subscription))),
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
    await reportStripePurchase(billing.revenueCatStripeKey, userId, subscription);
    await syncAccount(db, userId);
    return true;
  } catch (err) {
    log.warn({ event: 'billing.withdrawal.not_reported', userId, err }, 'Could not tell RevenueCat of a withdrawal');
    return false;
  }
}

const LOOK_AGAIN_S = 12 * 60 * 60;
/** Two weeks: the slowest bank payment takes about that long. */
const LOOKS = 28;

/** What the queue runs: finish, confirm by email, and look again while something is open. */
export async function runWithdrawal(
  db: Database,
  job: WithdrawalJob,
  sendEmail: (mail: WithdrawalEmail) => Promise<void>,
): Promise<void> {
  const { refund, settled } = await finishWithdrawal(db, job);
  const { userId, email, subscription, at, looks = 0 } = job;
  if (email) await sendEmail({ userId, email, subscription, at, refund });
  if (settled) return;
  if (looks < LOOKS) await enqueueWithdrawal({ ...job, email: null, looks: looks + 1 }, LOOK_AGAIN_S);
  else log.warn({ event: 'billing.withdrawal.unsettled', userId }, 'Gave up looking at a withdrawal');
}
