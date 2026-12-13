/**
 * Set the cost actor from a user id, for entry points outside tRPC (REST
 * routes, pg-boss jobs a user triggered). tRPC procedures get the same thing
 * from the auth middleware in `trpc.ts`.
 */

import { eq } from 'drizzle-orm';
import { db, users } from '@showbook/db';

import { isCostExemptEmail, runAsSystem, runAsUser } from './cost-actor';

/** `runAsUserId` was given an id with no account behind it. */
export class UnknownCostActorError extends Error {
  constructor() {
    super('No account for this request; refusing to spend on its behalf.');
    this.name = 'UnknownCostActorError';
  }
}

export interface RunAsUserIdOptions {
  /**
   * What to do when `userId` has no row.
   *
   * - `refuse` (default): throw `UnknownCostActorError`. A request path has
   *   no business spending for an account that does not exist, and falling
   *   back to the system would let a stale session draw on the allowance
   *   the crons depend on.
   * - `system`: run on the system allowance. Only for a queued job whose
   *   triggering user was deleted between enqueue and run.
   */
  onMissing?: 'refuse' | 'system';
}

/**
 * Run `fn` with paid calls charged to `userId`'s daily meter. The exemption
 * is re-derived from the user's stored email on every call.
 */
export async function runAsUserId<T>(
  userId: string,
  fn: () => Promise<T>,
  opts: RunAsUserIdOptions = {},
): Promise<T> {
  const [user] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) {
    if (opts.onMissing === 'system') return runAsSystem(fn);
    throw new UnknownCostActorError();
  }
  return runAsUser({ userId: user.id, exempt: isCostExemptEmail(user.email) }, fn);
}
