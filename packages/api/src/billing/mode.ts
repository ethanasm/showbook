/**
 * Whether the Showbook subscription is on here, from the settings alone. Apart from
 * `../subscription.ts` so that the sign-in code can ask without loading the server.
 *
 * Off unless `BILLING_MODE` is `test` or `live` and everything that mode needs is
 * there. A mistake counts as off: nobody can then be locked out with no way to pay,
 * and nothing is charged.
 */

import { child } from '@showbook/observability';

const log = child({ component: 'api.subscription' });

export type BillingMode = 'off' | 'test' | 'live';

/** Without one of these, people could pay and not get in, or not pay at all. */
const NEEDED_LIVE = [
  'REVENUECAT_SECRET_KEY',
  'REVENUECAT_STRIPE_PUBLIC_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'REVENUECAT_WEBHOOK_AUTH',
  'REVENUECAT_WEBHOOK_SIGNING_SECRET',
];

let warned: string | null = null;

/** By name, as scripts/guard-not-prod-db.mjs does. */
function isLiveDatabase(): boolean {
  return /\/showbook_prod(_[^/?]*)?(\?|$)/.test(process.env.DATABASE_URL ?? '');
}

export function billingMode(): BillingMode {
  const mode = process.env.BILLING_MODE || 'off';
  if (mode === 'off') return mode;
  const reason = refusedBecause(mode);
  if (!reason) return mode as BillingMode;
  // Once a day, so that the morning health check goes on failing until it is put right.
  const today = `${reason} ${new Date().toISOString().slice(0, 10)}`;
  if (warned !== today) {
    warned = today;
    log[mode === 'live' ? 'error' : 'warn'](
      { event: 'subscription.mode_refused', mode, reason },
      'BILLING_MODE can not be used here; the subscription stays off',
    );
  }
  return 'off';
}

function refusedBecause(mode: string): string | null {
  if (mode !== 'test' && mode !== 'live') return 'unknown_mode';
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (mode === 'test') {
    if (isLiveDatabase()) return 'live_database';
    if (stripeKey && !/^(rk|sk)_test_/.test(stripeKey)) return 'not_a_test_key';
  } else {
    if (!isLiveDatabase()) return 'not_the_live_database';
    if (!/^(rk|sk)_live_/.test(stripeKey ?? '')) return 'not_a_live_key';
    const missing = NEEDED_LIVE.find((name) => !process.env[name]);
    if (missing) return `missing_${missing}`;
  }
  // Either would lock accounts that are meant to stay open.
  if (process.env.BILLING_FREE_BEFORE && !freeBefore()) return 'bad_free_before';
  return freeEmails().every((email) => /^[^\s@]+@[^\s@]+$/.test(email)) ? null : 'bad_free_emails';
}

/**
 * Whether Free, Pass and Pro apply (../access-policy.ts). Only with pretend
 * subscriptions, which refuse the live database, until it is decided for everyone.
 */
export function accessPolicyOn(): boolean {
  return process.env.ACCESS_POLICY === 'enforce' && billingMode() === 'test';
}

/** Accounts made before this have the app free for good. Unset: none do. */
export function freeBefore(): Date | null {
  const raw = process.env.BILLING_FREE_BEFORE;
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/** Whoever signs in with one of these has the app free. Never write one in the repository. */
export function freeEmails(): string[] {
  return emailList(process.env.BILLING_FREE_EMAILS);
}

/**
 * The operator's own test accounts. They get nothing from this and pay like anyone else;
 * only their sign-ins are left out of the numbers. Never write one in the repository.
 */
export function testEmails(): string[] {
  return emailList(process.env.BILLING_TEST_EMAILS);
}

function emailList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}
