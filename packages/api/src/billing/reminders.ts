/**
 * The early reminder UK law asks for before a yearly payment, on top of the one
 * Stripe sends: 10 days before the free trial turns into a paid year, and 35 days
 * before each renewal. The subscribe page promises both. Only for purchases on the
 * website; Apple writes to its own customers.
 */

import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { users, userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { YEARLY_REMINDER_DAYS, type SubscriptionCurrency } from '@showbook/shared';
import { productFor, stripeIsSandbox, webBilling, type WebBilling } from '../subscription';
import { isUkPurchase } from './regions';
import {
  billingCountry,
  chargedIn,
  getPrice,
  isRunning,
  latestInvoice,
  listSubscriptions,
  markedFor,
  siteUrl,
} from './stripe';

const log = child({ component: 'api.billing' });

const DAY_MS = 86_400_000;

export interface RenewalReminder {
  userId: string;
  email: string;
  /** Whether it is the first payment, after the free trial. */
  isTrial: boolean;
  /** When the money is taken, and when it would be after that. */
  chargedAt: Date;
  nextAt: Date;
  currency: SubscriptionCurrency;
  amount: number;
  /** What the last year cost, in the same money. Null after a trial. */
  before: number | null;
  /** Where to cancel. */
  manageUrl: string;
  /** Fewer days ahead than the page promised, as when someone resumed a cancelled one. */
  late: boolean;
}

function yearAfter(at: Date): Date {
  const next = new Date(at);
  next.setUTCFullYear(at.getUTCFullYear() + 1);
  // From Feb 29, Stripe charges on the 28th.
  if (next.getUTCMonth() !== at.getUTCMonth()) next.setUTCDate(0);
  return next;
}

/** `none`: this one gets no reminder. `later`: it isn't going to renew as things stand. */
async function reminderFor(
  billing: WebBilling,
  row: { userId: string; email: string | null; customer: string; isTrial: boolean; chargedAt: Date; late: boolean },
): Promise<RenewalReminder | 'none' | 'later'> {
  const { userId, email, customer, isTrial, chargedAt } = row;
  const sub = (await listSubscriptions(billing.stripeKey, customer)).find(
    (each) =>
      isRunning(each) &&
      !each.cancel_at &&
      !each.cancel_at_period_end &&
      markedFor(each.metadata) === userId &&
      each.items.data[0]?.price.recurring?.interval === 'year',
  );
  if (!sub) return 'later';
  if (!isUkPurchase(await billingCountry(billing.stripeKey, customer), sub.currency, { test: stripeIsSandbox() })) return 'none';
  if (!email) throw new Error('No email address to remind');
  const currency = sub.currency as SubscriptionCurrency;
  const cents = chargedIn(await getPrice(billing.stripeKey, sub.items.data[0]!.price.id), currency);
  if (cents === null) throw new Error('Stripe has no price for a renewal');
  const { invoice } = isTrial ? { invoice: null } : await latestInvoice(billing.stripeKey, sub.id);
  return {
    userId,
    email,
    isTrial,
    chargedAt,
    nextAt: yearAfter(chargedAt),
    currency,
    amount: cents / 100,
    before: invoice?.status === 'paid' && invoice.currency === currency ? invoice.amount_paid / 100 : null,
    manageUrl: `${siteUrl()}/preferences/subscription`,
    late: row.late,
  };
}

/** Starts a day early, which leaves several runs to keep the promised number of days. */
export async function sendRenewalReminders(
  db: Database,
  send: (reminder: RenewalReminder) => Promise<void>,
  now: Date = new Date(),
): Promise<{ sent: number; failed: number }> {
  const billing = webBilling();
  if (!billing) return { sent: 0, failed: 0 };
  const sub = userSubscriptions;
  const within = (days: number) => lt(sub.expiresAt, new Date(now.getTime() + (days + 1) * DAY_MS));
  const due = await db
    .select({
      userId: sub.userId,
      email: users.email,
      customer: users.stripeCustomerId,
      isTrial: sub.isTrial,
      chargedAt: sub.expiresAt,
    })
    .from(sub)
    .innerJoin(users, eq(users.id, sub.userId))
    .where(
      and(
        eq(sub.store, 'stripe'),
        eq(sub.sandbox, stripeIsSandbox()),
        eq(sub.productId, productFor('yearly')),
        eq(sub.willRenew, true),
        isNull(sub.paymentFailedAt),
        gt(sub.expiresAt, now),
        or(
          and(eq(sub.isTrial, true), within(YEARLY_REMINDER_DAYS.trial)),
          and(eq(sub.isTrial, false), within(YEARLY_REMINDER_DAYS.renewal)),
        ),
        sql`${sub.remindedFor} is distinct from ${sub.expiresAt}`,
      ),
    );

  let sent = 0;
  let failed = 0;
  for (const { customer, ...row } of due) {
    if (!customer) continue;
    const promised = YEARLY_REMINDER_DAYS[row.isTrial ? 'trial' : 'renewal'];
    const late = row.chargedAt.getTime() < now.getTime() + promised * DAY_MS;
    try {
      const reminder = await reminderFor(billing, { ...row, customer, late });
      if (reminder === 'later') continue;
      if (reminder !== 'none') {
        await send(reminder);
        sent += 1;
      }
      await db
        .update(sub)
        .set({ remindedFor: row.chargedAt })
        .where(and(eq(sub.userId, row.userId), eq(sub.store, 'stripe'), eq(sub.expiresAt, row.chargedAt)));
    } catch (err) {
      failed += 1;
      // Tried again at the next run.
      log[late ? 'error' : 'warn'](
        { event: late ? 'billing.reminder.overdue' : 'billing.reminder.failed', userId: row.userId, err },
        'Could not send a renewal reminder',
      );
    }
  }
  return { sent, failed };
}
