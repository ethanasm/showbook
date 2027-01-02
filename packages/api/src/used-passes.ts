/**
 * One free pass a person, not one an account. Nothing is kept while the account
 * exists, because its own row says the pass is used. Deleting the account leaves
 * hashes of its email and sign-ins, in the table that does the same for trials
 * (`billing/trials.ts`). Theirs are made with another key, so neither answers for
 * the other.
 */

import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { showPasses, usedTrials, users, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { accessPolicyOn } from './billing/mode';
import { identityHashes } from './identity-hashes';

const log = child({ component: 'api.show-pass' });

/** Whether this person used the pass on an account they have deleted since. */
export async function usedPassBefore(db: Pick<Database, 'select'>, userId: string): Promise<boolean> {
  const hashes = await identityHashes(db, userId, 'used-pass');
  if (hashes.length === 0) return false;
  const found = await db
    .select({ hash: usedTrials.identityHash })
    .from(usedTrials)
    .where(inArray(usedTrials.identityHash, hashes))
    .limit(1);
  return found.length > 0;
}

/**
 * Call inside the transaction that deletes the account, before the delete. A
 * pass that was given back isn't used. In a savepoint and without throwing:
 * this must not stop someone from deleting their account.
 */
export async function keepUsedPass(tx: Pick<Database, 'transaction'>, userId: string): Promise<void> {
  if (!accessPolicyOn()) return;
  try {
    await tx.transaction(async (sp) => {
      // A pass being used right now is either seen here or refused.
      await sp.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      const [used] = await sp
        .select({ userId: showPasses.userId })
        .from(showPasses)
        .where(and(eq(showPasses.userId, userId), isNotNull(showPasses.claimedAt)));
      // Someone who signed up again and was refused a second one stays refused.
      if (!used && !(await usedPassBefore(sp, userId))) return;
      const hashes = await identityHashes(sp, userId, 'used-pass');
      if (hashes.length === 0) return;
      await sp.insert(usedTrials).values(hashes.map((identityHash) => ({ identityHash }))).onConflictDoNothing();
    });
  } catch (err) {
    log.warn({ event: 'show_pass.keep_failed', err, userId }, 'A used pass was not kept');
  }
}
