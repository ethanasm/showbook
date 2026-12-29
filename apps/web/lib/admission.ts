/**
 * The admission gate: how many accounts this deployment will create.
 *
 * Each account can cost the operator at most the per-user daily cap
 * (`SHOWBOOK_USER_DAILY_BUDGET_USD`), so the worst day costs
 * `SHOWBOOK_MAX_USERS` times that. This gate is what makes the first factor
 * a real number once sign-in is open to anyone with a Google account.
 *
 * - An address that already has an account is always admitted. Lowering the
 *   limit never locks out an existing user. The one exception is an account
 *   the operator un-approved in the admin page (`users.approved = false`):
 *   it is refused at sign-in, and it no longer counts toward the limit.
 * - An address on `SHOWBOOK_COST_EXEMPT_EMAILS` is always admitted and does
 *   not count toward the limit (its spend is not capped, so it is outside
 *   the max_users x cap arithmetic anyway).
 * - Anyone else is admitted while fewer than `SHOWBOOK_MAX_USERS` accounts
 *   exist.
 *
 * `AUTH_ALLOWED_EMAILS` / `AUTH_ALLOWED_DOMAINS` still run first and still
 * mean what they meant; this gate only adds a ceiling behind them.
 *
 * The count and the insert are not one transaction (NextAuth's adapter
 * creates the row later), so two first-time sign-ins racing for the last
 * place can both get in. The dollar bound does not depend on this gate being
 * exact: the deployment-wide backstop in `packages/api/src/spend.ts` is
 * sized from the same `SHOWBOOK_MAX_USERS` and refuses paid calls past it.
 */

import { and, eq, sql } from 'drizzle-orm';
import { accounts, db as defaultDb, users, type Database } from '@showbook/db';
import { child } from '@showbook/observability';

const log = child({ component: 'web.auth.admission' });

/** Where the web sign-in flow sends a refused first-time sign-in. */
export const AT_CAPACITY_REDIRECT = '/signin?error=AtCapacity';

export type Admission =
  | { admitted: true; reason: 'existing' | 'exempt' | 'capacity' }
  | { admitted: false; reason: 'at_capacity'; users: number; max: number }
  | { admitted: false; reason: 'not_approved' };

/**
 * `SHOWBOOK_MAX_USERS`, default 25. Parsed the same way as `maxUsers()` in
 * `packages/api/src/spend.ts`, which sizes the spend backstop and the
 * Ticketmaster share from it. Restated here because this module is loaded by
 * the auth handler, which should not pull in the tRPC server.
 */
export function maxUsersFromEnv(): number {
  const parsed = Number.parseFloat(process.env.SHOWBOOK_MAX_USERS ?? '');
  return Math.max(1, Math.floor(Number.isFinite(parsed) && parsed > 0 ? parsed : 25));
}

function exemptEmails(): string[] {
  return (process.env.SHOWBOOK_COST_EXEMPT_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export async function admitSignIn(args: {
  email: string | null | undefined;
  /**
   * The provider account signing in. Someone who changed their address there
   * is still the same user here. Auth.js already passes the stored address.
   */
  account?: { provider: string; providerAccountId: string };
  db?: Database;
}): Promise<Admission> {
  const db = args.db ?? defaultDb;
  const email = args.email?.trim().toLowerCase() ?? '';
  const exempt = exemptEmails();

  const [linked] = args.account
    ? await db
        .select({ id: users.id, approved: users.approved })
        .from(accounts)
        .innerJoin(users, eq(users.id, accounts.userId))
        .where(
          and(
            eq(accounts.provider, args.account.provider),
            eq(accounts.providerAccountId, args.account.providerAccountId),
          ),
        )
        .limit(1)
    : [];

  if (email || linked) {
    const [existing] = linked
      ? [linked]
      : await db
          .select({ id: users.id, approved: users.approved })
          .from(users)
          .where(sql`lower(${users.email}) = ${email}`)
          .limit(1);
    if (existing) {
      if (existing.approved === false) {
        log.info(
          { event: 'auth.signin_not_approved', userId: existing.id },
          'Sign-in refused: account is not approved',
        );
        return { admitted: false, reason: 'not_approved' };
      }
      return { admitted: true, reason: 'existing' };
    }
    if (exempt.includes(email)) return { admitted: true, reason: 'exempt' };
  }

  const max = maxUsersFromEnv();
  // Exempt accounts are left out of the count. `coalesce` keeps rows with a
  // null email in it: `NULL NOT IN (...)` is not true in SQL.
  // Un-approved accounts are left out too: they cannot spend.
  const counted =
    exempt.length > 0
      ? sql`${users.approved} AND coalesce(lower(${users.email}), '') NOT IN (${sql.join(
          exempt.map((e) => sql`${e}`),
          sql`, `,
        )})`
      : sql`${users.approved}`;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(counted);
  const current = row?.n ?? 0;

  if (current < max) return { admitted: true, reason: 'capacity' };
  log.warn(
    { event: 'auth.signin_at_capacity', users: current, max },
    'First-time sign-in refused: the deployment is at SHOWBOOK_MAX_USERS',
  );
  return { admitted: false, reason: 'at_capacity', users: current, max };
}

/**
 * The web sign-in decision once the allowlist has answered: pass a refusal
 * through unchanged, otherwise apply the admission gate. Returns what a
 * NextAuth `signIn` callback returns (true, false, or a redirect path).
 */
export async function gateSignIn(
  allowlistResult: boolean | string,
  email: string | null | undefined,
  admit: typeof admitSignIn = admitSignIn,
): Promise<boolean | string> {
  if (allowlistResult !== true) return allowlistResult;
  const admission = await admit({ email });
  if (admission.admitted) return true;
  // An un-approved account gets NextAuth's plain AccessDenied, the same
  // answer as an address that is not on the allowlist.
  return admission.reason === 'not_approved' ? false : AT_CAPACITY_REDIRECT;
}
