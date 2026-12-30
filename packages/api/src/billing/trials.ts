/**
 * Who has had a free trial. Deleting the account and signing up again must not
 * earn another, so this outlives the account, as hashes that can't be turned
 * back into an email or a sign-in.
 */

import { eq, inArray } from 'drizzle-orm';
import { accounts, usedTrials, users, type Database } from '@showbook/db';
import { keyedHash } from '../crypto';

async function identityHashes(db: Pick<Database, 'select'>, userId: string): Promise<string[]> {
  const rows = await db
    .select({ email: users.email, provider: accounts.provider, id: accounts.providerAccountId })
    .from(users)
    .leftJoin(accounts, eq(accounts.userId, users.id))
    .where(eq(users.id, userId));
  const identities = rows.flatMap(({ email, provider, id }) => [
    ...(email ? [`email:${email.trim().toLowerCase()}`] : []),
    ...(provider && id ? [`${provider}:${id}`] : []),
  ]);
  return [...new Set(identities)].map((identity) => keyedHash('used-trial', identity));
}

export async function hasUsedTrial(db: Pick<Database, 'select'>, userId: string): Promise<boolean> {
  const hashes = await identityHashes(db, userId);
  if (hashes.length === 0) return false;
  const found = await db
    .select({ hash: usedTrials.identityHash })
    .from(usedTrials)
    .where(inArray(usedTrials.identityHash, hashes))
    .limit(1);
  return found.length > 0;
}

export async function recordTrial(db: Pick<Database, 'select' | 'insert'>, userId: string): Promise<void> {
  const hashes = await identityHashes(db, userId);
  if (hashes.length === 0) return;
  await db
    .insert(usedTrials)
    .values(hashes.map((identityHash) => ({ identityHash })))
    .onConflictDoNothing();
}
