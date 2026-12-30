/**
 * Deleting an account and signing up again doesn't give fresh daily limits.
 *
 * Every per-user limit in `budget.ts` and `spend.ts` is a counter keyed by
 * user id, and a new account has a new id. So deleting an account copies its
 * open counters under a hash of the email and of each sign-in, and an account
 * made with one of those starts from them. A copy ends with its counter, at
 * midnight UTC at the latest, and `prune/nightly` deletes it a few hours later.
 * The morning health check does so again (`pruneOldSpendCounters`).
 *
 * It copies whatever is keyed by the user, so a new limit is covered without
 * a change here. Neither function throws: a broken counter store must not stop
 * someone from deleting their account or signing in.
 */

import { sql } from 'drizzle-orm';
import { db as defaultDb, type Database } from '@showbook/db';

import { budgetLog as log, ensureReady } from './budget';
import { identityHashes } from './identity-hashes';

/** Doesn't start like a real counter, so no limit or report reads these rows. */
const PREFIX = 'deleted:';

type Executor = Pick<Database, 'select' | 'execute'>;

async function usable(): Promise<boolean> {
  return Boolean(process.env.DATABASE_URL) && (await ensureReady());
}

/** Delete the copies whose counter has ended. Returns how many; throws when it can't. */
export async function pruneCarriedLimits(): Promise<number> {
  if (!process.env.DATABASE_URL) return 0;
  if (!(await ensureReady())) throw new Error('budget counter schema is not ready');
  const gone = await defaultDb.execute(sql`
    DELETE FROM mcpbg_counters
     WHERE starts_with(key, ${PREFIX}) AND expires_at <= now()
    RETURNING 1
  `);
  return (gone as unknown as unknown[]).length;
}

/**
 * Call inside the transaction that deletes the account, before the delete: the
 * hashes come from rows it removes. In a savepoint, so a failure here leaves
 * the rest of the transaction alone.
 */
export async function keepLimitsOfDeletedUser(
  tx: Pick<Database, 'transaction'>,
  userId: string,
): Promise<void> {
  try {
    if (!(await usable())) return;
    await tx.transaction(async (sp) => {
      const mark = `:user=${userId}:`;
      for (const hash of await identityHashes(sp, userId, 'daily-limits')) {
        await sp.execute(sql`
          INSERT INTO mcpbg_counters (key, value, expires_at)
          SELECT ${`${PREFIX}${hash}:`} || replace(key, ${mark}, ':user=*:'), value, expires_at
            FROM mcpbg_counters
           WHERE expires_at > now() AND starts_with(key, 'mcpbg:') AND position(${mark} IN key) > 0
          ON CONFLICT (key) DO UPDATE
            SET value = GREATEST(mcpbg_counters.value, excluded.value)
        `);
      }
    });
  } catch (err) {
    log.warn({ err, event: 'limits.carry_failed', userId, step: 'delete' }, 'Daily limits not kept');
  }
}

/** Call once an account has been made and its sign-in linked. */
export async function restoreLimitsOfNewUser(db: Executor, userId: string): Promise<void> {
  try {
    if (!(await usable())) return;
    const hashes = await identityHashes(db, userId, 'daily-limits');
    if (hashes.length === 0) return;
    const prefixes = sql.join(hashes.map((hash) => sql`${`${PREFIX}${hash}:`}`), sql`, `);
    // The email and the sign-in usually carry the same counters, so the highest
    // one counts, not the sum.
    const restored = await db.execute(sql`
      INSERT INTO mcpbg_counters (key, value, expires_at)
      SELECT replace(substr(c.key, length(p.prefix) + 1), ':user=*:', ${`:user=${userId}:`}::text),
             max(c.value), max(c.expires_at)
        FROM mcpbg_counters c
        JOIN unnest(ARRAY[${prefixes}]::text[]) AS p(prefix) ON starts_with(c.key, p.prefix)
       WHERE c.expires_at > now()
       GROUP BY 1
      ON CONFLICT (key) DO UPDATE
        SET value = GREATEST(mcpbg_counters.value, excluded.value)
      RETURNING 1
    `);
    const counters = (restored as unknown as unknown[]).length;
    if (counters > 0) {
      log.info({ event: 'limits.carried', userId, counters }, 'New account starts from earlier usage');
    }
  } catch (err) {
    log.warn({ err, event: 'limits.carry_failed', userId, step: 'signup' }, 'Daily limits not restored');
  }
}
