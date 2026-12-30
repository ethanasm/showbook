import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sendRenewalEmail } from '../renewal-email';

const REMINDER = {
  userId: 'u',
  email: 'fan@test.local',
  isTrial: true,
  chargedAt: new Date('2027-01-13T09:05:00.000Z'),
  nextAt: new Date('2028-01-13T09:05:00.000Z'),
  currency: 'gbp' as const,
  amount: 24.99,
  before: null,
  late: false,
  manageUrl: 'https://showbook.test/preferences/subscription',
};

describe('sendRenewalEmail', () => {
  it('says what is charged, when, how that changed and how to stop it', async () => {
    const sent: { subject: string; html: string; key?: string }[] = [];
    const resend = {
      emails: {
        send: async (mail: { subject: string; html: string }, options?: { idempotencyKey?: string }) => {
          sent.push({ subject: mail.subject, html: mail.html, key: options?.idempotencyKey });
          return { error: null };
        },
      },
    };
    await sendRenewalEmail(REMINDER, resend);
    await sendRenewalEmail({ ...REMINDER, isTrial: false, before: 19.99 }, resend);
    await sendRenewalEmail({ ...REMINDER, isTrial: false, before: 24.99 }, resend);
    await sendRenewalEmail({ ...REMINDER, isTrial: false, currency: 'usd', before: 26.5 }, resend);
    const [trial, dearer, same, dollars] = sent;
    assert.equal(trial!.subject, 'Your Showbook trial ends: you pay £24.99 on Jan 13, 2027 unless you cancel');
    assert.equal(trial!.key, `renewal-u-${REMINDER.chargedAt.getTime()}`);
    assert.match(trial!.html, /£24\.99 in all for the next 12 months.*paid nothing so far.*after that is on Jan 13, 2028/s);
    assert.match(trial!.html, /cancel before Jan 13, 2027/);
    assert.match(trial!.html, /href="https:\/\/showbook\.test\/preferences\/subscription"/);
    assert.match(dearer!.html, /last payment was £19\.99, so this is £5\.00 more/);
    assert.match(same!.html, /price has not changed/);
    // Tax makes the last payment differ from the price.
    assert.match(dollars!.subject, /\$24\.99 plus tax/);
    assert.match(dollars!.html, /last payment was \$26\.50, tax included/);
    assert.doesNotMatch(dollars!.html, /in all|has not changed/);
    assert.match(trial!.html, /you pay nothing\./);
  });

  it('fails when it was not sent, so it is tried again', async () => {
    const resend = { emails: { send: async () => ({ error: { message: 'rate limited' } }) } };
    await assert.rejects(sendRenewalEmail(REMINDER, resend), /rate limited/);
  });
});
