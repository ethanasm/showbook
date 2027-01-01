import { db, sql } from '@showbook/db';

/** How long the record of a setlist prediction someone was shown is kept. */
export const PREDICTION_SNAPSHOT_DAYS = 30;

/**
 * Deletes `prediction_snapshots` rows written more than 30 days ago.
 *
 * The table gets a row for nearly every prediction a user opens, so without
 * this it grows with every active user, forever. Nothing in the app reads the
 * rows back: the prediction itself is served from `prediction_cache`, and the
 * accuracy pages use `prediction_eval_runs` / `prediction_eval_shows`. The only
 * reader is the check that keeps one prediction from being recorded twice, so
 * opening one again after its row is gone just records it again.
 */
export async function runPrunePredictionSnapshots(): Promise<number> {
  const result = await db.execute<{ deleted: number }>(sql`
    WITH gone AS (
      DELETE FROM prediction_snapshots
      WHERE created_at < now() - make_interval(days => ${PREDICTION_SNAPSHOT_DAYS})
      RETURNING 1
    )
    SELECT count(*)::int AS deleted FROM gone
  `);
  return result[0]?.deleted ?? 0;
}
