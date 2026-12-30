/**
 * `users.stats` and `feature.usage`: counts only, no ids or names.
 *
 * `_1d`, `_7d` and `_30d` are UTC calendar days including today, because
 * `user_activity_days` holds dates. The shared demo account is not a person, so
 * it is left out of every count. `trialing` and `paying` leave out test
 * subscriptions, so both are 0 until real ones are sold.
 */

import { DEMO_USER_ID } from '@showbook/shared';
import { METRICS_MARK, guarded, metricsLog, query } from './reading';

/** Things people made, each as `user_id` and when (`at`). */
const FEATURES: Record<string, string> = {
  shows_added: 'SELECT user_id, created_at AS at FROM shows',
  media_added: "SELECT user_id, created_at AS at FROM media_assets WHERE status = 'ready'",
  artists_followed: 'SELECT user_id, followed_at AS at FROM user_performer_follows',
  venues_followed: 'SELECT user_id, followed_at AS at FROM user_venue_follows',
  playlists_created: `SELECT user_id, created_at AS at FROM show_spotify_playlists
    UNION ALL SELECT user_id, created_at AS at FROM show_apple_music_playlists`,
  email_imports:
    "SELECT user_id, resolved_at::timestamp AS at FROM email_imports WHERE status = 'imported'",
};

export async function logUserStats(): Promise<void> {
  const stats = await guarded('users', async () => {
    const [row] = await query<Record<string, number>>(
      `SELECT /* ${METRICS_MARK} */ u.*, a.*, s.* FROM
        (SELECT count(*)::int AS total,
                count(*) FILTER (WHERE created_at >= current_date)::int AS new_1d,
                count(*) FILTER (WHERE created_at >= current_date - 6)::int AS new_7d
         FROM users WHERE id <> $1) u,
        (SELECT count(DISTINCT user_id) FILTER (WHERE day = current_date)::int AS active_1d,
                count(DISTINCT user_id) FILTER (WHERE day >= current_date - 6)::int AS active_7d,
                count(DISTINCT user_id)::int AS active_30d
         FROM user_activity_days WHERE day >= current_date - 29 AND user_id <> $1) a,
        (SELECT count(*) FILTER (WHERE NOT paid)::int AS trialing,
                count(*) FILTER (WHERE paid)::int AS paying
         FROM (SELECT bool_or(NOT is_trial) AS paid FROM user_subscriptions
               WHERE NOT sandbox AND greatest(expires_at, grace_until) > now()
               GROUP BY user_id) subscribers) s`,
      [DEMO_USER_ID],
    );
    return row!;
  });
  if (stats) metricsLog.info({ event: 'users.stats', ...stats }, 'User counts');
}

export async function logFeatureUsage(): Promise<void> {
  for (const [feature, source] of Object.entries(FEATURES)) {
    const usage = await guarded(`feature:${feature}`, async () => {
      const [row] = await query<{ count_1d: number; users_1d: number; total: number }>(
        `SELECT /* ${METRICS_MARK} */
                count(*) FILTER (WHERE at >= current_date)::int AS count_1d,
                count(DISTINCT user_id) FILTER (WHERE at >= current_date)::int AS users_1d,
                count(*)::int AS total
         FROM (${source}) made WHERE user_id <> $1`,
        [DEMO_USER_ID],
      );
      return row!;
    });
    if (usage) metricsLog.info({ event: 'feature.usage', feature, ...usage }, 'Feature usage');
  }
}
