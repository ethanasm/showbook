/**
 * Failure classification for the playlist export cards
 * (`HypePlaylistCard`, both `hype` and `heard` kinds).
 *
 * Background (2026-08-10 incident): the card's catch block only split
 * failures by `network.online`, so an expired mobile session — every
 * tRPC call rejecting UNAUTHORIZED while the device was online — showed
 * the generic "Spotify export failed. Try again in a moment." while the
 * queued sentinel claimed "we'll create it when you're back online".
 * Neither was true: the user was online and no amount of retrying or
 * reconnecting could fix a dead bearer token.
 *
 * This module gives the card one pure, unit-tested decision:
 *   - `message` — what to show under the card.
 *   - `keepQueued` — whether the pending outbox row is worth keeping for
 *     the reconnect replay. Only transport-shaped failures (offline,
 *     5xx, connection blips) are replayable; terminal application
 *     rejections (missing scopes, not connected, cold prediction, empty
 *     setlist, expired session) would fail identically on every replay
 *     and must not leave a zombie row in the pending-writes drawer.
 */

import {
  FEATURE_OFF_COPY,
  isFeatureOffError,
  MUSIC_SERVICE_NAME,
  type MusicService,
} from '../account-access';
import { PLAN_WORDS } from '@showbook/shared';
import { isUnauthorizedError } from '../refresh-failure';
import { isTransientTrpcError } from '../trpc-retry';

export interface PlaylistExportFailurePlan {
  message: string;
  /** Keep the pending outbox row so the reconnect replay retries it. */
  keepQueued: boolean;
}

export function describePlaylistExportFailure(
  err: unknown,
  online: boolean,
  service: MusicService = 'spotify',
): PlaylistExportFailurePlan {
  const name = MUSIC_SERVICE_NAME[service];
  const msg = err instanceof Error ? err.message : String(err ?? 'Failed');

  if (msg.includes('spotify_scopes_missing:')) {
    return {
      message: 'Spotify needs an updated permission. Reconnect it under Me.',
      keepQueued: false,
    };
  }
  if (msg.includes('_not_connected')) {
    return {
      message: `Connect ${name} to create this playlist.`,
      keepQueued: false,
    };
  }
  if (msg.includes('subscription_required')) {
    return {
      message: 'Apple Music needs an active subscription to make playlists.',
      keepQueued: false,
    };
  }
  if (msg.includes('unconfirmed')) {
    // Apple may have made it, so a replay could make a second one.
    return {
      message:
        "Apple Music didn't confirm the playlist. Check your library before trying again.",
      keepQueued: false,
    };
  }
  if (msg.includes('no_tracks_resolved')) {
    return {
      message: `We couldn't find any of these songs on ${name}.`,
      keepQueued: false,
    };
  }
  if (msg.includes('needs_pro')) {
    return { message: `${PLAN_WORDS.predictionTitle}.`, keepQueued: false };
  }
  if (msg.includes('prediction_cold') || msg.includes('prediction_empty')) {
    return {
      message: 'Not enough setlist data yet — try again closer to the show.',
      keepQueued: false,
    };
  }
  if (msg.includes('setlist_empty')) {
    return {
      message: 'No setlist on file yet — add songs from the Edit panel.',
      keepQueued: false,
    };
  }
  if (isFeatureOffError(err, service)) {
    // The account's switch for this service is off. The card is hidden for these
    // accounts, so this is a tap that raced the switch being turned off,
    // or a queued export replayed after it. Replaying cannot succeed.
    return { message: FEATURE_OFF_COPY[service], keepQueued: false };
  }
  if (isUnauthorizedError(err)) {
    // Same copy as the global session-expired banner / pull-to-refresh
    // toast so the states read as one condition. Dropping the row does
    // not lose anything the offline contract would have kept: the only
    // recovery from an expired session is sign-out → sign-in, and
    // sign-out's cache cleanup deletes the outbox database anyway.
    return {
      message: 'Session expired — sign in again to sync.',
      keepQueued: false,
    };
  }
  if (!online) {
    return {
      message: `Queued — we'll create it on ${name} when you're back online.`,
      keepQueued: true,
    };
  }
  if (isTransientTrpcError(err)) {
    // Transport blip / 5xx while online: the replay sweep can clear it,
    // and the user can also just tap again.
    return {
      message: `${name} export failed. Try again in a moment.`,
      keepQueued: true,
    };
  }
  // Terminal application rejection we don't have specific copy for —
  // replaying the identical call would fail the same way.
  return {
    message: `${name} export failed. Try again in a moment.`,
    keepQueued: false,
  };
}

/**
 * Send a queued create from the outbox. A refusal that would come back the
 * same every time is told to the user and counts as done, so the row goes;
 * the others are thrown, which keeps it for the next replay.
 */
export async function replayPlaylistExport<T>(
  call: () => Promise<T>,
  service: MusicService,
  onDropped: (message: string) => void,
): Promise<T | null> {
  try {
    return await call();
  } catch (err) {
    const { keepQueued, message } = describePlaylistExportFailure(err, true, service);
    if (keepQueued) throw err;
    onDropped(message);
    return null;
  }
}
