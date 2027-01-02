/**
 * The year-end playlist against a real database, with Spotify stubbed. The
 * job runs once a year, so a query Postgres refuses would otherwise only
 * show on Dec 31, as it did in 2026.
 *
 * Run with:
 *   pnpm --filter @showbook/jobs test:integration
 */

import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  db,
  performers,
  setlistSongAppearances,
  shows,
  songs,
  userPerformerFollows,
  userSpotifyTokens,
  userVenueFollows,
  users,
  venues,
} from '@showbook/db';
import { __resetTrackResolveCacheForTests, encrypt } from '@showbook/api';
import { runYearEndSoundtrack } from '../year-end-soundtrack';

const USER = 'yearend1-1111-4111-8111-111111111111';
const VENUE = 'eeee0001-0000-4000-8000-000000000001';
const PERFORMER = 'eeee0002-0000-4000-8000-000000000001';
const YEAR = 2025;
const SHOWS = 101;

const id = (group: number, n: number) =>
  `eeee${String(group).padStart(4, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function cleanup(): Promise<void> {
  await db.delete(shows).where(eq(shows.userId, USER));
  await db.delete(users).where(eq(users.id, USER));
  await db.delete(performers).where(eq(performers.id, PERFORMER));
  await db.delete(venues).where(eq(venues.id, VENUE));
}

/** `count` past shows, each with one song of its own. */
async function seedShows(count: number): Promise<void> {
  const each = Array.from({ length: count }, (_, i) => i + 1);
  await db.insert(shows).values(
    each.map((n) => ({
      id: id(3, n),
      userId: USER,
      venueId: VENUE,
      kind: 'concert' as const,
      state: 'past' as const,
      date: `${YEAR}-06-15`,
    })),
  );
  await db
    .insert(songs)
    .values(each.map((n) => ({ id: id(4, n), performerId: PERFORMER, title: `Song ${n}` })));
  await db.insert(setlistSongAppearances).values(
    each.map((n) => ({
      songId: id(4, n),
      performerId: PERFORMER,
      performanceDate: `${YEAR}-06-15`,
      showId: id(3, n),
      sectionIndex: 0,
      songIndex: 0,
    })),
  );
}

async function savedPlaylists() {
  const [row] = await db
    .select({ map: users.spotifyYearPlaylists })
    .from(users)
    .where(eq(users.id, USER));
  return row?.map;
}

describe('runYearEndSoundtrack', () => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.TOKEN_KEY;
  let created: number;
  let writes: { method: string; playlist: string; count: number }[];
  let addStatus: number;

  before(cleanup);
  after(async () => {
    await cleanup();
    if (realKey === undefined) delete process.env.TOKEN_KEY;
    else process.env.TOKEN_KEY = realKey;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  beforeEach(async () => {
    process.env.TOKEN_KEY = 'b'.repeat(64);
    __resetTrackResolveCacheForTests();
    created = 0;
    writes = [];
    addStatus = 200;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/me/top/tracks')) return Response.json({ items: [] });
      if (url.pathname.endsWith('/search')) {
        const title = /track:(.+)$/.exec(url.searchParams.get('q') ?? '')?.[1] ?? '';
        const track = {
          id: title.replace(/\W/g, ''),
          uri: `spotify:track:${title}`,
          name: title,
          artists: [{ name: 'Year End Artist' }],
          duration_ms: 1000,
        };
        return Response.json({ tracks: { items: [track] } });
      }
      if (url.pathname.endsWith('/me/playlists')) {
        created += 1;
        return Response.json({ id: `playlist-${created}`, name: 'x' });
      }
      const playlist = /\/playlists\/([^/]+)\/items$/.exec(url.pathname)?.[1];
      assert.ok(playlist, `unexpected request to ${url.pathname}`);
      if (addStatus !== 200) return new Response('no', { status: addStatus });
      const { uris } = JSON.parse(String(init?.body)) as { uris: string[] };
      writes.push({ method: init?.method ?? 'GET', playlist, count: uris.length });
      return Response.json({ snapshot_id: 's' });
    }) as typeof globalThis.fetch;

    await cleanup();
    await db.insert(users).values({ id: USER, email: 'yearend1@test.local', spotifyEnabled: true });
    await db.insert(userSpotifyTokens).values({
      userId: USER,
      accessTokenEnc: encrypt('access'),
      refreshTokenEnc: encrypt('refresh'),
      scope: 'playlist-modify-private',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      spotifyUserId: 'spotify_yearend1',
    });
    // Followed from the start, or the orphan sweep that another test file runs
    // on the same database could delete them.
    await db.transaction(async (tx) => {
      await tx.insert(venues).values({ id: VENUE, name: 'Year End Hall', city: 'NYC', country: 'US' });
      await tx.insert(performers).values({ id: PERFORMER, name: 'Year End Artist' });
      await tx.insert(userVenueFollows).values({ userId: USER, venueId: VENUE });
      await tx.insert(userPerformerFollows).values({ userId: USER, performerId: PERFORMER });
    });
  });

  it('remembers the playlist, keeps other years, and reuses it on a second run', async () => {
    await seedShows(SHOWS);
    await db
      .update(users)
      .set({ spotifyYearPlaylists: { '2024': 'older' } })
      .where(eq(users.id, USER));

    const first = await runYearEndSoundtrack({ year: YEAR, userId: USER });
    assert.equal(first.built, 1);
    assert.deepEqual(await savedPlaylists(), { '2024': 'older', '2025': 'playlist-1' });

    const second = await runYearEndSoundtrack({ year: YEAR, userId: USER });
    assert.equal(second.reused, 1);
    assert.equal(created, 1);
    // Spotify takes 100 songs a request, on the first run and on a rerun.
    assert.deepEqual(writes, [
      { method: 'POST', playlist: 'playlist-1', count: 100 },
      { method: 'POST', playlist: 'playlist-1', count: 1 },
      { method: 'PUT', playlist: 'playlist-1', count: 100 },
      { method: 'POST', playlist: 'playlist-1', count: 1 },
    ]);
  });

  it('leaves out a show that was cancelled', async () => {
    await seedShows(3);
    await db.update(shows).set({ ticketStatus: 'cancelled' }).where(eq(shows.id, id(3, 2)));
    await runYearEndSoundtrack({ year: YEAR, userId: USER });
    assert.deepEqual(writes, [{ method: 'POST', playlist: 'playlist-1', count: 2 }]);
  });

  it('fails the job when a user fails, and the retry fills the same playlist', async () => {
    await seedShows(2);
    addStatus = 500;
    await assert.rejects(runYearEndSoundtrack({ year: YEAR, userId: USER }), /1 user\(s\) failed/);
    assert.deepEqual(await savedPlaylists(), { '2025': 'playlist-1' });

    addStatus = 200;
    const retry = await runYearEndSoundtrack({ year: YEAR, userId: USER });
    assert.equal(retry.reused, 1);
    assert.equal(created, 1);
    assert.deepEqual(writes, [{ method: 'PUT', playlist: 'playlist-1', count: 2 }]);
  });
});
