import { billingMode } from '@showbook/api/src/billing/mode';
import { readAllowlistFromEnv } from './auth-allowlist';

/**
 * Whether anyone can subscribe: real payments are on, and sign-in isn't limited to a
 * list. The terms, privacy and account deletion pages say "not open yet" until then, so
 * until then everyone on the list has to have the app free.
 */
export function subscriptionsOpen(): boolean {
  const { emails, domains } = readAllowlistFromEnv();
  return billingMode() === 'live' && emails.length + domains.length === 0;
}
