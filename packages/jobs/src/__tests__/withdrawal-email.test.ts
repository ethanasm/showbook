import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sendWithdrawalEmail } from '../withdrawal-email';

const JOB = {
  userId: 'u',
  email: 'fan@test.local',
  subscription: 'sub_1',
  at: '2027-01-13T09:05:00.000Z',
  refund: { amount: 3.49, currency: 'eur' as const },
};

describe('sendWithdrawalEmail', () => {
  it('confirms the time and the money, once', async () => {
    process.env.LEGAL_CONTACT_EMAIL = 'help@test.local';
    const sent: { to: string | string[]; html: string; key?: string }[] = [];
    const resend = {
      emails: {
        send: async (
          mail: { to: string | string[]; html: string },
          options?: { idempotencyKey?: string },
        ) => {
          sent.push({ to: mail.to, html: mail.html, key: options?.idempotencyKey });
          return { error: null };
        },
      },
    };
    await sendWithdrawalEmail(JOB, resend);
    await sendWithdrawalEmail({ ...JOB, refund: null }, resend);
    assert.equal(sent[0]!.to, JOB.email);
    assert.equal(sent[0]!.key, 'withdrawal-sub_1');
    // Node separates the time and AM with a narrow space.
    assert.match(sent[0]!.html, /Jan 13, 2027 at 9:05\sAM UTC/);
    assert.match(sent[0]!.html, /€3\.49/);
    assert.match(sent[0]!.html, /help@test\.local/);
    assert.match(sent[1]!.html, /nothing to refund/);
  });

  it('fails when it was not sent, so the queue tries again', async () => {
    const resend = { emails: { send: async () => ({ error: { message: 'rate limited' } }) } };
    await assert.rejects(sendWithdrawalEmail(JOB, resend), /rate limited/);
    await sendWithdrawalEmail(JOB, null);
  });
});
