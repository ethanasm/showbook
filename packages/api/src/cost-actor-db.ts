/**
 * Set the cost actor from a user id, for entry points outside tRPC (REST
 * routes, pg-boss jobs a user triggered). tRPC procedures get the same thing
 * from the auth middleware in `trpc.ts`.
 */

import { eq } from 'drizzle-orm';
import { db, users } from '@showbook/db';

import { isCostExemptEmail, runAsSystem, runAsUser } from './cost-actor';

/**
 * Run `fn` with paid calls charged to `userId`'s daily meter. The exemption
 * is re-derived from the user's stored email on every call.
 *
 * A user id that no longer resolves to a row (deleted between enqueue and
 * run) falls back to the system allowance rather than to an unmetered path.
 */
export async function runAsUserId<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const [user] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return runAsSystem(fn);
  return runAsUser({ userId: user.id, exempt: isCostExemptEmail(user.email) }, fn);
}
