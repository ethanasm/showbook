/**
 * Who has had a free trial. Deleting the account and signing up again must not
 * earn another, so this outlives the account, as hashes that can't be turned
 * back into an email or a sign-in.
 */

import { inArray } from 'drizzle-orm';
import { usedTrials, type Database } from '@showbook/db';
import { identityHashes } from '../identity-hashes';

export async function hasUsedTrial(db: Pick<Database, 'select'>, userId: string): Promise<boolean> {
  const hashes = await identityHashes(db, userId, 'used-trial');
  if (hashes.length === 0) return false;
  const found = await db
    .select({ hash: usedTrials.identityHash })
    .from(usedTrials)
    .where(inArray(usedTrials.identityHash, hashes))
    .limit(1);
  return found.length > 0;
}

export async function recordTrial(db: Pick<Database, 'select' | 'insert'>, userId: string): Promise<void> {
  const hashes = await identityHashes(db, userId, 'used-trial');
  if (hashes.length === 0) return;
  await db
    .insert(usedTrials)
    .values(hashes.map((identityHash) => ({ identityHash })))
    .onConflictDoNothing();
}
