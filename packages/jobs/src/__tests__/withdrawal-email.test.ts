import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sendWithdrawalEmail } from '../withdrawal-email';

const JOB = {
  userId: 'u',
  email: 'fan@test.local',
  subscription: 'sub_1',
  at: '2027-01-13T09:05:00.000Z',
  refund: { amount: 3.49, currency: 'eur' as const },
  open: false,
  late: false,
  refused: null,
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
    await sendWithdrawalEmail({ ...JOB, refund: null, open: true }, resend);
    await sendWithdrawalEmail({ ...JOB, late: true }, resend);
    await sendWithdrawalEmail({ ...JOB, refused: 'refused' }, resend);
    await sendWithdrawalEmail({ ...JOB, refused: 'refused', late: true }, resend);
    await sendWithdrawalEmail({ ...JOB, refused: 'disputed' }, resend);
    assert.match(sent[6]!.html, /your bank decides/);
    // Its own key, so that a retry whose refund works can still say so.
    assert.equal(sent[4]!.key, 'withdrawal-sub_1-refused');
    assert.match(sent[4]!.html, /We owe you a refund of €3\.49.*did not go through yet/);
    assert.match(sent[5]!.html, /We have now refunded your last payment of €3\.49/);
    assert.match(sent[2]!.html, /If it still does, we will refund it/);
    assert.match(sent[3]!.html, /went through after you withdrew/);
    assert.equal(sent[3]!.key, 'withdrawal-sub_1-late');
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
    const env = process.env as Record<string, string | undefined>;
    const was = env.NODE_ENV;
    env.NODE_ENV = 'production';
    await assert.rejects(sendWithdrawalEmail(JOB, null), /RESEND_API_KEY/);
    if (was === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = was;
    // It was sent already, for an earlier press of the button.
    const repeated = { name: 'invalid_idempotent_request', message: 'key used' };
    await sendWithdrawalEmail(JOB, { emails: { send: async () => ({ error: repeated }) } });
  });
});
