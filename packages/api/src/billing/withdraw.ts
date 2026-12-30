/**
 * The EU and UK right to withdraw: within 14 days the buyer can end the contract
 * at once and get the money back. Cancelling is something else: it stops the
 * next payment. Only for purchases on the website; Apple handles its own.
 *
 * The windows are the UK's for both, which are the wider ones: 14 days from
 * subscribing, from the first payment, and from each yearly renewal. The whole
 * payment is refunded. The free trial stays used.
 */

import { and, eq } from 'drizzle-orm';
import { userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { WITHDRAWAL_DAYS, type SubscriptionCurrency } from '@showbook/shared';
import { enqueueWithdrawalEmail } from '../job-queue';
import type { WebBilling } from '../subscription';
import { canWithdraw } from './regions';
import {
  billingCountry,
  cancelSubscription,
  latestInvoice,
  listSubscriptions,
  refundPayment,
  type StripeSubscription,
} from './stripe';

const log = child({ component: 'api.billing' });

const DAY_MS = 86_400_000;

export interface Refund {
  amount: number;
  currency: SubscriptionCurrency;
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
    return { subscription: sub.id, until, refund: await lastPayment(billing, sub.id) };
  }
  return null;
}

async function lastPayment(billing: WebBilling, id: string): Promise<Withdrawal['refund']> {
  const invoice = await latestInvoice(billing.stripeKey, id);
  if (invoice?.status !== 'paid' || invoice.amount_paid === 0) return null;
  const paid = invoice.payments?.data.find((p) => p.status === 'paid')?.payment.payment_intent;
  // Never tell someone they get nothing back when they did pay.
  if (!paid) throw new Error('Stripe has a paid invoice with no payment to refund');
  return {
    amount: invoice.amount_paid / 100,
    currency: invoice.currency as SubscriptionCurrency,
    paymentIntent: paid,
  };
}

/**
 * Refund first: if a later step fails, the subscription is still there to try
 * again, and Stripe refunds a payment only once.
 */
export async function withdraw(
  db: Database,
  billing: WebBilling,
  account: { userId: string; email: string | null },
  found: Withdrawal,
  now: Date = new Date(),
): Promise<{ refund: Refund | null; emailed: boolean }> {
  const { userId, email } = account;
  if (found.refund) await refundPayment(billing.stripeKey, found.refund.paymentIntent);
  await cancelSubscription(billing.stripeKey, found.subscription);
  // RevenueCat reports the same a little later.
  await db
    .update(userSubscriptions)
    .set({ expiresAt: now, graceUntil: null, willRenew: false, updatedAt: now })
    .where(
      and(
        eq(userSubscriptions.userId, userId),
        eq(userSubscriptions.store, 'stripe'),
        eq(userSubscriptions.sandbox, true),
      ),
    );
  const refund = found.refund && { amount: found.refund.amount, currency: found.refund.currency };
  log.info({ event: 'billing.withdrawn', userId, refunded: refund !== null }, 'Withdrew from a subscription');
  // The law asks for a confirmation by email straight away.
  const emailed =
    email !== null &&
    (await enqueueWithdrawalEmail({
      userId,
      email,
      subscription: found.subscription,
      at: now.toISOString(),
      refund,
    }).then(
      () => true,
      (err: unknown) => {
        log.error({ event: 'billing.withdrawal_email.not_queued', userId, err }, 'Could not queue a withdrawal email');
        return false;
      },
    ));
  return { refund, emailed };
}
