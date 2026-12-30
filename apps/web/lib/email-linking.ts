/**
 * When a first Google sign-in may open an account that already exists under
 * the same address.
 *
 * Google verifies an address once. For a Gmail or a Google Workspace address
 * Google also runs the mailbox, so the person signing in owns it today. Any
 * other address (`you@yahoo.com` used as a Google login) can have changed hands
 * since, and linking on it could let its former owner into someone's account.
 * https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 *
 * Accounts that are already linked are found by the provider's own id and never
 * come through here.
 */

import { accounts, and, db as defaultDb, eq, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { findUserByEmail } from './user-by-email';

const log = child({ component: 'web.auth' });

/** Where the web sign-in flow sends a sign-in that may not link. */
export const EMAIL_TAKEN_REDIRECT = '/signin?error=EmailTaken';

/** An account has this address, and this sign-in doesn't prove it is theirs. */
export class EmailTakenError extends Error {
  constructor() {
    super('An account with this address already exists');
    this.name = 'EmailTakenError';
  }
}

/** Google runs the mailbox behind this address. `hd` is set only for Workspace. */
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
  if (linked || !(await findUserByEmail(db, profile.email))) return true;
  logEmailTaken(account.provider);
  return EMAIL_TAKEN_REDIRECT;
}
