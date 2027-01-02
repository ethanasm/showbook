/**
 * describePlaylistExportFailure contract (see the module docblock for the
 * 2026-08-10 incident that motivated it):
 *   - terminal application rejections (scopes, not-connected, cold
 *     prediction, empty setlist, expired session) get specific copy and
 *     keepQueued: false — replaying them can never succeed.
 *   - transport-shaped failures (offline, 5xx, no decodable response)
 *     keep the outbox row for the reconnect replay.
 *   - an UNAUTHORIZED rejection while ONLINE must NOT read as an offline
 *     queue — that's the exact misclassification from the incident.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  describePlaylistExportFailure,
  replayPlaylistExport,
} from '../setlist-intel/playlist-export-failure';

function trpcError(message: string, data?: { code?: string; httpStatus?: number }): Error {
  return Object.assign(new Error(message), data ? { data } : {});
}

describe('describePlaylistExportFailure', () => {
  it('maps the known terminal application codes with keepQueued: false', () => {
    const cases: Array<[Error, string]> = [
      [
        trpcError('spotify_scopes_missing:playlist-modify-private'),
        'Spotify needs an updated permission. Reconnect it under Me.',
      ],
      [trpcError('spotify_not_connected'), 'Connect Spotify to create this playlist.'],
      [
        trpcError('prediction_cold'),
        'Not enough setlist data yet — try again closer to the show.',
      ],
      [trpcError('prediction_cold:needs_pro'), 'Predicted setlists come with Pro.'],
      [
        trpcError('prediction_empty'),
        'Not enough setlist data yet — try again closer to the show.',
      ],
      [trpcError('setlist_empty'), 'No setlist on file yet — add songs from the Edit panel.'],
    ];
    for (const [err, expected] of cases) {
      const plan = describePlaylistExportFailure(err, true);
      assert.equal(plan.message, expected);
      assert.equal(plan.keepQueued, false);
    }
  });

  it('drops the row with the switch line when the Spotify switch is off', () => {
    const err = trpcError('Spotify is not enabled for this account.', {
      code: 'FORBIDDEN',
      httpStatus: 403,
    });
    for (const online of [true, false]) {
      const plan = describePlaylistExportFailure(err, online);
      assert.equal(plan.message, "This isn't available on this account.");
      assert.equal(plan.keepQueued, false);
    }
  });

  it('classifies UNAUTHORIZED while online as session-expired, not offline-queued', () => {
    const err = trpcError('UNAUTHORIZED', { code: 'UNAUTHORIZED', httpStatus: 401 });
    const plan = describePlaylistExportFailure(err, true);
    assert.equal(plan.message, 'Session expired — sign in again to sync.');
    assert.equal(plan.keepQueued, false);
  });

  it('classifies UNAUTHORIZED while offline as session-expired too', () => {
    // A dead token beats the offline heuristic: reconnecting won't fix it.
    const err = trpcError('UNAUTHORIZED', { code: 'UNAUTHORIZED', httpStatus: 401 });
    const plan = describePlaylistExportFailure(err, false);
    assert.equal(plan.message, 'Session expired — sign in again to sync.');
    assert.equal(plan.keepQueued, false);
  });

  it('keeps the row queued when offline with a transport failure', () => {
    const plan = describePlaylistExportFailure(new TypeError('fetch failed'), false);
    assert.equal(plan.message, "Queued — we'll create it on Spotify when you're back online.");
    assert.equal(plan.keepQueued, true);
  });

  it('keeps the row queued for an online transient failure (5xx / no response)', () => {
    for (const err of [
      trpcError('Internal error', { httpStatus: 503 }),
      new TypeError('fetch failed'), // no decodable tRPC response
    ]) {
      const plan = describePlaylistExportFailure(err, true);
      assert.equal(plan.message, 'Spotify export failed. Try again in a moment.');
      assert.equal(plan.keepQueued, true);
    }
  });

  it('drops the row for an online non-transient application rejection', () => {
    const err = trpcError('BAD_REQUEST', { code: 'BAD_REQUEST', httpStatus: 400 });
    const plan = describePlaylistExportFailure(err, true);
    assert.equal(plan.message, 'Spotify export failed. Try again in a moment.');
    assert.equal(plan.keepQueued, false);
  });

  it('tolerates non-Error throwables', () => {
    const plan = describePlaylistExportFailure('boom', false);
    assert.equal(plan.keepQueued, true); // offline, no terminal marker
  });

  it('names Apple Music in its own failures', () => {
    const plan = (message: string, online = true) =>
      describePlaylistExportFailure(trpcError(message), online, 'appleMusic');
    assert.deepEqual(plan('apple_music_not_connected'), {
      message: 'Connect Apple Music to create this playlist.',
      keepQueued: false,
    });
    assert.match(plan('apple_music_subscription_required').message, /active subscription/);
    assert.equal(plan('apple_music_unconfirmed').keepQueued, false);
    assert.match(plan('apple_music_unconfirmed').message, /Check your library/);
    assert.match(plan('no_tracks_resolved').message, /any of these songs on Apple Music/);
    assert.deepEqual(plan('fetch failed', false), {
      message: "Queued — we'll create it on Apple Music when you're back online.",
      keepQueued: true,
    });
  });
});

describe('replayPlaylistExport', () => {
  const replay = async (err: Error) => {
    const told: string[] = [];
    const fail = () => Promise.reject(err);
    const kept = await replayPlaylistExport(fail, 'appleMusic', (m) => told.push(m)).then(
      () => false,
      () => true,
    );
    return { kept, told };
  };

  it('drops a playlist Apple may already have made, and says so', async () => {
    const { kept, told } = await replay(
      trpcError('apple_music_unconfirmed', { code: 'CONFLICT', httpStatus: 409 }),
    );
    assert.equal(kept, false);
    assert.equal(told.length, 1);
    assert.match(told[0]!, /Check your library/);
  });

  it('keeps one the server could not take right now', async () => {
    const outage = trpcError('apple_music_unavailable', {
      code: 'BAD_GATEWAY',
      httpStatus: 502,
    });
    assert.deepEqual(await replay(outage), { kept: true, told: [] });
  });
});
