/**
 * When a first Google sign-in may open an account that already exists under
 * the same address.
 *
 * Google verifies an address once. For a Gmail address, or one in an
 * organization Google hosts, it still answers for who owns it today. Any other
 * address (`you@yahoo.com` used as a Google login) can have changed hands
 * since, and linking on it could let its former owner into someone's account.
 * https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 *
 * Accounts that are already linked are found by the provider's own id and never
 * come through here.
 *
 * Sign in with Apple still links on any address Apple verified, which has the
 * same weakness for an address that changed hands. That is a choice, not an
 * oversight: Apple gives no way to tell those addresses apart.
 */

import { accounts, and, db as defaultDb, eq, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { findUserByEmail } from './user-by-email';

const log = child({ component: 'web.auth' });

/** Where the web sign-in flow sends a sign-in that may not link. */
export const EMAIL_TAKEN_REDIRECT = '/signin?error=EmailTaken';

/**
 * Whether somebody can already sign in to an account with this address. A row
 * nobody can open (a first sign-in that broke off before its account row was
 * written) isn't taken: the retry gets it.
 */
export async function isEmailTaken(
  db: Pick<Database, 'select'>,
  email: string,
): Promise<boolean> {
  const user = await findUserByEmail(db, email);
  if (!user) return false;
  const [account] = await db
    .select({ userId: accounts.userId })
    .from(accounts)
    .where(eq(accounts.userId, user.id))
    .limit(1);
  return Boolean(account);
}

/** An account has this address, and this sign-in doesn't prove it is theirs. */
export class EmailTakenError extends Error {
  constructor() {
    super('An account with this address already exists');
    this.name = 'EmailTakenError';
  }
}

/** Google's two cases for relying on an address; `hd` is the hosted organization. */
export function googleHostsEmail(claims: {
  email?: string | null;
  email_verified?: unknown;
  hd?: unknown;
}): boolean {
  if (!claims.email || String(claims.email_verified) !== 'true') return false;
  if (claims.email.toLowerCase().endsWith('@gmail.com')) return true;
  return typeof claims.hd === 'string' && claims.hd !== '';
}

export function logEmailTaken(provider: string): void {
  log.info(
    { event: 'auth.signin_email_taken', provider },
    'Sign-in refused: another account has this address',
  );
}

/**
 * The last word on a web sign-in the other gates let through. Auth.js links by
 * address for the whole provider or not at all, so the addresses that must not
 * link are stopped here, before it looks.
 */
export async function gateEmailLink(
  gateResult: boolean | string,
  params: {
    account?: { provider: string; providerAccountId: string } | null;
    profile?: { email?: string | null; email_verified?: unknown; hd?: unknown };
  },
  db: Pick<Database, 'select'> = defaultDb,
): Promise<boolean | string> {
  const { account, profile } = params;
  if (gateResult !== true || account?.provider !== 'google') return gateResult;
  if (!profile?.email || googleHostsEmail(profile)) return true;

  const [linked] = await db
    .select({ userId: accounts.userId })
    .from(accounts)
    .where(
      and(
        eq(accounts.provider, account.provider),
        eq(accounts.providerAccountId, account.providerAccountId),
      ),
    )
    .limit(1);
  if (linked || !(await isEmailTaken(db, profile.email))) return true;
  logEmailTaken(account.provider);
  return EMAIL_TAKEN_REDIRECT;
}
