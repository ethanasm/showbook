/** Reminds a yearly subscriber of a payment (packages/api/src/billing/reminders.ts). */

import { Resend } from 'resend';
import { recordEmailsSent, type RenewalReminder } from '@showbook/api';
import { renderRenewal } from '@showbook/emails';
import { child } from '@showbook/observability';
import { subscriptionDay, subscriptionMoney } from '@showbook/shared';
import type { ResendLike } from './health-check';
import { getFromAddress } from './notifications';

const log = child({ component: 'billing.renewal_email' });

export async function sendRenewalEmail(
  reminder: RenewalReminder,
  resend: Pick<ResendLike, 'emails'> | null = process.env.RESEND_API_KEY
    ? (new Resend(process.env.RESEND_API_KEY) as unknown as ResendLike)
    : null,
): Promise<void> {
  const { userId, isTrial, currency, amount, before } = reminder;
  if (!resend) {
    // Thrown so it is tried again at the next run.
    if (process.env.NODE_ENV === 'production') throw new Error('No RESEND_API_KEY');
    log.warn({ event: 'billing.renewal_email.dry_run', userId }, 'No RESEND_API_KEY; not sent');
    return;
  }
  const money = (value: number) => subscriptionMoney(value, currency);
  // Dollars are charged with tax on top, which Stripe works out on the day.
  const plusTax = currency === 'usd';
  const price = `${money(amount)}${plusTax ? ' plus tax' : ''}`;
  const chargedOn = subscriptionDay(reminder.chargedAt.toISOString());
  const change =
    before === null || plusTax
      ? null
      : before === amount
        ? 'none'
        : { before: money(before), by: money(Math.abs(amount - before)), up: amount > before };
  const { error } = await resend.emails.send(
    {
      from: getFromAddress(),
      to: reminder.email,
      subject: isTrial
        ? `Your Showbook trial ends: you pay ${price} on ${chargedOn} unless you cancel`
        : `Showbook renews: you pay ${price} on ${chargedOn} unless you cancel`,
      html: await renderRenewal({
        isTrial,
        chargedOn,
        nextOn: subscriptionDay(reminder.nextAt.toISOString()),
        price,
        plusTax,
        lastPaid: before === null ? null : money(before),
        change,
        manageUrl: reminder.manageUrl,
        accountEmail: reminder.email,
        contactEmail: process.env.LEGAL_CONTACT_EMAIL?.trim() || null,
      }),
    },
    { idempotencyKey: `renewal-${userId}-${reminder.chargedAt.getTime()}` },
  );
  // Sent already, and only the words differ now.
  if (error?.name === 'invalid_idempotent_request') return;
  if (error) throw new Error(error.message);
  await recordEmailsSent(1);
  log.info({ event: 'billing.renewal_email.sent', userId, isTrial, late: reminder.late }, 'Reminded of a renewal by email');
}
