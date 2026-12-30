import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionsOpen } from '../subscriptions-open';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('subscriptionsOpen', () => {
  it('waits for real payments and for sign-in to be open to anyone', () => {
    Object.assign(process.env, {
      BILLING_MODE: 'live',
      DATABASE_URL: 'postgresql://u:p@db:5432/showbook_prod',
      STRIPE_SECRET_KEY: 'rk_live_1',
      REVENUECAT_SECRET_KEY: 'sk_1',
      REVENUECAT_STRIPE_PUBLIC_KEY: 'strp_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
      REVENUECAT_WEBHOOK_AUTH: 'a',
      REVENUECAT_WEBHOOK_SIGNING_SECRET: 'b',
      AUTH_ALLOWED_EMAILS: '',
      AUTH_ALLOWED_DOMAINS: '',
    });
    assert.equal(subscriptionsOpen(), true);
    process.env.AUTH_ALLOWED_EMAILS = 'fan@example.com';
    assert.equal(subscriptionsOpen(), false);
    process.env.AUTH_ALLOWED_EMAILS = '';
    process.env.BILLING_MODE = 'off';
    assert.equal(subscriptionsOpen(), false);
  });
});
