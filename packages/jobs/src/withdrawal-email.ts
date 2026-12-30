/** Confirms a withdrawal from the subscription (packages/api/src/billing/withdraw.ts). */

import { Resend } from 'resend';
import { recordEmailsSent, type WithdrawalEmail } from '@showbook/api';
import { renderWithdrawal } from '@showbook/emails';
import { child } from '@showbook/observability';
import { subscriptionMoney } from '@showbook/shared';
import type { ResendLike } from './health-check';
import { getFromAddress } from './notifications';

const log = child({ component: 'billing.withdrawal_email' });

export async function sendWithdrawalEmail(
  job: WithdrawalEmail,
  resend: Pick<ResendLike, 'emails'> | null = process.env.RESEND_API_KEY
    ? (new Resend(process.env.RESEND_API_KEY) as unknown as ResendLike)
    : null,
): Promise<void> {
  const { userId } = job;
  if (!resend) {
    // The page said it was coming, so the queue keeps trying.
    if (process.env.NODE_ENV === 'production') throw new Error('No RESEND_API_KEY');
    log.warn({ event: 'billing.withdrawal_email.dry_run', userId }, 'No RESEND_API_KEY; not sent');
    return;
  }
  const html = await renderWithdrawal({
    at: new Date(job.at),
    refund: job.refund && subscriptionMoney(job.refund.amount, job.refund.currency),
    open: job.open,
    late: job.late,
    refused: job.refused,
    accountEmail: job.email,
    contactEmail: process.env.LEGAL_CONTACT_EMAIL?.trim() || null,
  });
  const { error } = await resend.emails.send(
    {
      from: getFromAddress(),
      to: job.email,
      subject: job.late
        ? 'Your Showbook payment was refunded'
        : 'You withdrew from your Showbook subscription',
      html,
    },
    { idempotencyKey: `withdrawal-${job.subscription}${job.late ? '-late' : job.refused ? '-refused' : ''}` },
  );
  // Withdrawing twice before the first one finished: it has had its email.
  if (error?.name === 'invalid_idempotent_request') return;
  // Thrown so the queue tries again.
  if (error) throw new Error(error.message);
  await recordEmailsSent(1);
  log.info({ event: 'billing.withdrawal_email.sent', userId }, 'Withdrawal confirmed by email');
}
