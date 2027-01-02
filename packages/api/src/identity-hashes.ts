/**
 * Recognising a person after their account is gone: keyed hashes of the email
 * and of each sign-in, never the values themselves. Each use has its own
 * `purpose`, so what one keeps can't be matched with what another keeps.
 */

import { eq } from 'drizzle-orm';
import { accounts, users, type Database } from '@showbook/db';
import { keyedHash } from './crypto';

export async function identityHashes(
  db: Pick<Database, 'select'>,
  userId: string,
  purpose: 'used-trial' | 'used-pass' | 'daily-limits',
): Promise<string[]> {
  const rows = await db
    .select({ email: users.email, provider: accounts.provider, id: accounts.providerAccountId })
    .from(users)
    .leftJoin(accounts, eq(accounts.userId, users.id))
    .where(eq(users.id, userId));
  const identities = rows.flatMap(({ email, provider, id }) => [
    ...(email ? [`email:${email.trim().toLowerCase()}`] : []),
    ...(provider && id ? [`${provider}:${id}`] : []),
  ]);
  return [...new Set(identities)].map((identity) => keyedHash(purpose, identity));
}
