import { db, sql } from '@showbook/db';

/** How long the full text of a setlist prediction someone was shown is kept. */
export const PREDICTION_SNAPSHOT_DAYS = 30;

/**
 * Empties `prediction_json` on `prediction_snapshots` rows written more than 30
 * days ago. That column is over 80% of the table, which gets a row for nearly
 * every prediction a user opens, so it would otherwise grow with every active
 * user, forever.
 *
 * The rows stay, because "Download your data" lists which predictions someone
 * was shown and when (`build-account-export.ts`), and the check that stops one
 * prediction being recorded twice needs them too. No code reads the emptied
 * column: predictions are served from `prediction_cache`, and the accuracy
 * pages use `prediction_eval_runs` / `prediction_eval_shows`.
 */
export async function runTrimPredictionSnapshots(): Promise<number> {
  const result = await db.execute<{ trimmed: number }>(sql`
    WITH trimmed AS (
      UPDATE prediction_snapshots
      SET prediction_json = '{}'::jsonb
      WHERE created_at < now() - make_interval(days => ${PREDICTION_SNAPSHOT_DAYS})
        AND prediction_json <> '{}'::jsonb
      RETURNING 1
    )
    SELECT count(*)::int AS trimmed FROM trimmed
  `);
  return result[0]?.trimmed ?? 0;
}
