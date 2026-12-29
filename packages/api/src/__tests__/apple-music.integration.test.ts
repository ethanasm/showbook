/**
 * Integration test: the `appleMusic` router and the user's own service
 * switches against the real e2e database, with Apple's API stubbed.
 */

import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import {
  db,
  performers,
  showAppleMusicPlaylists,
  showPerformers,
  shows,
  songs,
  setlistSongAppearances,
  userAppleMusicSkippedArtists,
  userAppleMusicTokens,
  userPerformerFollows,
  venues,
} from '@showbook/db';
import { __resetAppleMusicLibraryCacheForTests } from '../apple-music-library';
import { __resetAppleMusicSongCacheForTests } from '../apple-music-song-resolver';
import { mintConnectClaim, readConnectTicket } from '../connect-ticket';
import { __resetKeyCacheForTests } from '../crypto';
import {
  appleSong,
  installFakeAppleMusic,
  type AppleCall,
  type AppleHandler,
} from './_fake-apple-music';
import {
  callerFor,
  cleanupByPrefix,
  createTestUser,
  fakeUuid,
  withTimeout,
} from './_test-helpers';

const PREFIX = 'applem-';
const USER = `${PREFIX}user-1`;
const OTHER = `${PREFIX}user-2`;
const VENUE = fakeUuid(PREFIX, 'venue');
const ARTIST = fakeUuid(PREFIX, 'artist');
const FOLLOWED = fakeUuid(PREFIX, 'followed');
const SHOW = fakeUuid(PREFIX, 'show');
const SONG_A = fakeUuid(PREFIX, 'song-a');
const SONG_B = fakeUuid(PREFIX, 'song-b');
const ARTIST_NAME = 'Applem Test Band';
const FOLLOWED_NAME = 'Applem Followed Band';

let apple: { calls: AppleCall[]; restore: () => void };
let handler: AppleHandler;
let origKey: string | undefined;

/** An account that works, with a library that has the first song. */
const working: AppleHandler = ({ method, path, query }) => {
  if (path === '/v1/me/storefront') return { data: [{ id: 'us' }] };
  if (path === '/v1/catalog/us/search') {
    const title = query.get('term')!.replace(`${ARTIST_NAME} `, '');
    if (title === 'Not There') return { results: {} };
    return { results: { songs: { data: [appleSong(`c-${title}`, title, ARTIST_NAME)] } } };
  }
  if (path === '/v1/me/library/search') {
    return {
      results: { 'library-songs': { data: [appleSong('i.1', 'First (Live)', ARTIST_NAME)] } },
    };
  }
  if (path === '/v1/me/library/artists') {
    return {
      data: ['Various Artists', FOLLOWED_NAME, 'Applem Unknown', ARTIST_NAME, 'Applem Hidden'].map(
        (name, i) => ({ id: `r.${i}`, attributes: { name } }),
      ),
    };
  }
  if (method === 'POST' && path === '/v1/me/library/playlists') return { data: [{ id: 'p.1' }] };
  if (method === 'POST' && path === '/v1/me/library') return 202;
  return 500;
};

before(async () => {
  await withTimeout(45_000, async () => {
    await createTestUser(USER);
    await createTestUser(OTHER);
    await db
      .insert(venues)
      .values({ id: VENUE, name: 'Applem Hall', city: 'New York', country: 'US' });
    await db.insert(performers).values([
      { id: ARTIST, name: ARTIST_NAME, ticketmasterAttractionId: `${PREFIX}tm-1` },
      { id: FOLLOWED, name: FOLLOWED_NAME, ticketmasterAttractionId: `${PREFIX}tm-2` },
    ]);
    await db.insert(userPerformerFollows).values({ userId: USER, performerId: FOLLOWED });
    await db.insert(shows).values({
      id: SHOW,
      userId: USER,
      venueId: VENUE,
      kind: 'concert',
      state: 'past',
      date: '2024-12-05',
      setlists: {
        [ARTIST]: {
          sections: [
            {
              kind: 'set',
              songs: ['First', 'Second', 'Not There'].map((title) => ({ title })),
            },
          ],
        },
      },
    });
    await db
      .insert(showPerformers)
      .values({ showId: SHOW, performerId: ARTIST, role: 'headliner', sortOrder: 0 });
    await db.insert(songs).values([
      { id: SONG_A, performerId: ARTIST, title: 'First' },
      { id: SONG_B, performerId: ARTIST, title: 'Second' },
    ]);
    await db.insert(setlistSongAppearances).values(
      [SONG_A, SONG_B].map((songId, songIndex) => ({
        songId,
        showId: SHOW,
        performerId: ARTIST,
        performanceDate: '2024-12-05',
        sectionIndex: 0,
        songIndex,
        isEncore: false,
      })),
    );
  });
});

beforeEach(() => {
  origKey = process.env.TOKEN_KEY;
  process.env.TOKEN_KEY = 'a'.repeat(64);
  __resetKeyCacheForTests();
  __resetAppleMusicLibraryCacheForTests();
  __resetAppleMusicSongCacheForTests();
  handler = working;
  apple = installFakeAppleMusic((call) => handler(call));
});

afterEach(async () => {
  apple.restore();
  if (origKey === undefined) delete process.env.TOKEN_KEY;
  else process.env.TOKEN_KEY = origKey;
  __resetKeyCacheForTests();
  await db.delete(userAppleMusicTokens).where(eq(userAppleMusicTokens.userId, USER));
  await db.delete(showAppleMusicPlaylists).where(eq(showAppleMusicPlaylists.userId, USER));
  await db
    .delete(userAppleMusicSkippedArtists)
    .where(eq(userAppleMusicSkippedArtists.userId, USER));
});

after(async () => {
  await withTimeout(45_000, () => cleanupByPrefix(PREFIX));
  // Following queued an ingest. That client keeps the process alive.
  const holder = globalThis as { __showbookSender?: { stop: (o: object) => Promise<void> } };
  await holder.__showbookSender?.stop({ graceful: false });
});

const connect = () =>
  callerFor(USER).appleMusic.finishMobileConnect({
    claim: mintConnectClaim('apple_music', USER, 'user-token'),
  });

describe('connecting', () => {
  it('stores the token sealed, for the account on the claim', async () => {
    const caller = callerFor(USER);
    const { ticket } = await caller.appleMusic.startMobileConnect();
    assert.equal(readConnectTicket('apple_music', ticket), USER);
    assert.deepEqual(await caller.appleMusic.connectionStatus(), {
      enabled: true,
      connected: false,
    });
    await connect();
    assert.equal((await caller.appleMusic.connectionStatus()).connected, true);
    const [row] = await db
      .select()
      .from(userAppleMusicTokens)
      .where(eq(userAppleMusicTokens.userId, USER));
    assert.equal(row!.storefront, 'us');
    assert.ok(!row!.userTokenEnc.includes('user-token'));
  });

  it("refuses another account's claim, and one Apple won't take", async () => {
    const claim = mintConnectClaim('apple_music', USER, 'user-token');
    await assert.rejects(
      callerFor(OTHER).appleMusic.finishMobileConnect({ claim }),
      /connect_expired/,
    );
    handler = () => 403;
    await assert.rejects(connect(), /apple_music_unavailable/);
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, false);
  });

  it('deletes everything on disconnect', async () => {
    const caller = callerFor(USER);
    await connect();
    await caller.appleMusic.createPlaylist({ showId: SHOW, kind: 'heard' });
    await caller.appleMusic.skipArtist({ name: 'Applem Hidden' });
    await caller.appleMusic.disconnect();
    for (const table of [
      userAppleMusicTokens,
      showAppleMusicPlaylists,
      userAppleMusicSkippedArtists,
    ]) {
      assert.equal((await db.select().from(table).where(eq(table.userId, USER))).length, 0);
    }
  });
});

describe('playlists', () => {
  it('makes one from the songs Apple has, once', async () => {
    const caller = callerFor(USER);
    await connect();
    const input = { showId: SHOW, kind: 'heard' as const };
    assert.equal(await caller.appleMusic.existingPlaylist(input), null);
    const made = await caller.appleMusic.createPlaylist(input);
    assert.equal(made.url, 'https://music.apple.com/library/playlist/p.1');
    assert.deepEqual(made.missing, ['Not There']);
    assert.equal(made.trackCount, 2);
    const post = apple.calls.find((c) => c.path === '/v1/me/library/playlists')!;
    assert.deepEqual(
      (post.body as { relationships: { tracks: { data: { id: string }[] } } }).relationships.tracks.data.map(
        (t) => t.id,
      ),
      ['c-First', 'c-Second'],
    );
    assert.equal((await caller.appleMusic.existingPlaylist(input))?.playlistId, 'p.1');
    const again = await caller.appleMusic.createPlaylist(input);
    assert.equal(again.reused, true);
    assert.equal(apple.calls.filter((c) => c.path === '/v1/me/library/playlists').length, 1);
  });

  it("does not make one for someone else's show", async () => {
    await assert.rejects(
      callerFor(OTHER).appleMusic.createPlaylist({ showId: SHOW, kind: 'heard' }),
    );
    assert.equal(
      await callerFor(OTHER).appleMusic.existingPlaylist({ showId: SHOW, kind: 'heard' }),
      null,
    );
  });
});

describe('when Apple refuses', () => {
  const input = { showId: SHOW, kind: 'heard' as const };

  it('asks to connect first', async () => {
    await assert.rejects(
      callerFor(USER).appleMusic.createPlaylist(input),
      /apple_music_not_connected/,
    );
  });

  it('forgets a token that no longer works', async () => {
    await connect();
    handler = (call) => (call.path.startsWith('/v1/me/') ? 403 : working(call));
    await assert.rejects(
      callerFor(USER).appleMusic.createPlaylist(input),
      /apple_music_not_connected/,
    );
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, false);
  });

  it('keeps the connection when the account has no subscription', async () => {
    await connect();
    handler = (call) => (call.method === 'POST' ? 403 : working(call));
    await assert.rejects(
      callerFor(USER).appleMusic.createPlaylist(input),
      /apple_music_subscription_required/,
    );
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, true);
  });

  it('keeps it through an outage too', async () => {
    await connect();
    for (const code of [401, 429, 500]) {
      handler = () => code;
      await assert.rejects(
        callerFor(USER).appleMusic.artistsToFollow(),
        /apple_music_unavailable/,
      );
    }
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, true);
  });
});

describe('the library on a past show', () => {
  it('marks the songs already there, and one just saved', async () => {
    const caller = callerFor(USER);
    await connect();
    const saved = async () =>
      (await caller.appleMusic.setlistInLibrary({ showId: SHOW })).tracks.map((t) => [
        t.title,
        t.saved,
      ]);
    assert.deepEqual(await saved(), [
      ['First', true],
      ['Second', false],
    ]);
    await caller.appleMusic.saveSong({ songId: SONG_B });
    assert.ok(apple.calls.some((c) => c.query.get('ids[songs]') === 'c-Second'));
    assert.deepEqual(await saved(), [
      ['First', true],
      ['Second', true],
    ]);
  });

  it("only saves songs from the user's own shows", async () => {
    await assert.rejects(
      callerFor(OTHER).appleMusic.saveSong({ songId: SONG_A }),
      /not_in_user_history/,
    );
  });
});

describe('artists', () => {
  it('offers library artists not followed or hidden, known ones first', async () => {
    const caller = callerFor(USER);
    await connect();
    await caller.appleMusic.skipArtist({ name: 'Applem Hidden' });
    assert.deepEqual(
      (await caller.appleMusic.artistsToFollow()).map((a) => a.name),
      [ARTIST_NAME, 'Applem Unknown'],
    );
  });

  it('follows one it already knows without asking Ticketmaster', async () => {
    const caller = callerFor(USER);
    assert.deepEqual(await caller.appleMusic.followArtist({ name: ARTIST_NAME.toUpperCase() }), {
      followed: true,
    });
    const mine = and(
      eq(userPerformerFollows.userId, USER),
      eq(userPerformerFollows.performerId, ARTIST),
    );
    assert.equal((await db.select().from(userPerformerFollows).where(mine)).length, 1);
    await db.delete(userPerformerFollows).where(mine);
  });
});

describe('the switch in settings', () => {
  it('hides and refuses the service but keeps the connection', async () => {
    const caller = callerFor(USER);
    await connect();
    const before = await caller.account.access();
    assert.deepEqual(before.music.appleMusic, { available: true, on: true });
    // The operator hasn't given this account Spotify.
    assert.deepEqual(before.music.spotify, { available: false, on: true });

    await caller.account.setMusicService({ service: 'appleMusic', on: false });
    const off = await callerFor(USER).account.access();
    assert.equal(off.appleMusic, false);
    assert.deepEqual(off.music.appleMusic, { available: true, on: false });
    assert.deepEqual(await callerFor(USER).appleMusic.connectionStatus(), {
      enabled: false,
      connected: false,
    });
    await assert.rejects(
      callerFor(USER).appleMusic.artistsToFollow(),
      /Apple Music is not enabled/,
    );

    await callerFor(USER).account.setMusicService({ service: 'appleMusic', on: true });
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, true);
  });

  it('is unavailable without a server key', async () => {
    delete process.env.APPLE_MUSIC_KEY_ID;
    const access = await callerFor(USER).account.access();
    assert.equal(access.appleMusic, false);
    assert.equal(access.music.appleMusic.available, false);
  });
});
