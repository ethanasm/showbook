/**
 * Nightly cleanup for Spotify connections the user removed on Spotify's
 * side. We learn of those when a token refresh is refused, which marks the
 * row revoked. Disconnecting inside Showbook deletes everything at once and
 * never reaches this job.
 *
 * Spotify's Developer Terms require a user's personal data gone within five
 * days of a disconnect. `purgeRevokedSpotifyUsers` deletes after two, so the
 * job has to run daily; the morning health check reports a missed run. It
 * also clears accounts whose Spotify switch is off.
 *
 * Schedule: daily, 02:00 ET.
 */

import './load-env-local';

import { purgeRevokedSpotifyUsers } from '@showbook/api';
import { child } from '@showbook/observability';

const log = child({ component: 'jobs.spotify-purge-revoked-tokens' });

export interface PurgeRevokedSummary {
  /** Users whose Spotify data was deleted. */
  rowsDeleted: number;
}

export async function runSpotifyPurgeRevokedTokens(): Promise<PurgeRevokedSummary> {
  const rowsDeleted = await purgeRevokedSpotifyUsers();
  log.info(
    { event: 'spotify.purge_revoked.summary', rowsDeleted },
    'Revoked-connection purge complete',
  );
  return { rowsDeleted };
}
