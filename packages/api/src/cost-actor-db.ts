/**
 * Set the cost actor from a user id, for entry points outside tRPC (REST
 * routes, pg-boss jobs a user triggered). tRPC procedures get the same thing
 * from the auth middleware in `trpc.ts`.
 */

import { eq } from 'drizzle-orm';
import { db, users } from '@showbook/db';

import { isCostExemptEmail, runAsUser } from './cost-actor';

/** `runAsUserId` was given an id with no account behind it. */
export class UnknownCostActorError extends Error {
  constructor() {
    super('No account for this request; refusing to spend on its behalf.');
    this.name = 'UnknownCostActorError';
  }
}

/**
 * Run `fn` with paid calls charged to `userId`'s daily meter. The exemption
 * is re-derived from the user's stored email on every call. Throws
 * `UnknownCostActorError` when the account is gone: falling back to the system
 * would let a deleted account draw on what the crons depend on.
 */
export async function runAsUserId<T>(
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const [user] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new UnknownCostActorError();
  return runAsUser({ userId: user.id, exempt: isCostExemptEmail(user.email) }, fn);
}
