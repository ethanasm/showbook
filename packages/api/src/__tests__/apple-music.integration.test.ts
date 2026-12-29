/**
 * Integration test: the `appleMusic` router and the user's own service
 * switches against the real e2e database, with Apple's API stubbed.
 */

import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, sql } from 'drizzle-orm';
import {
  db,
  performers,
  showAppleMusicPlaylists,
  showPerformers,
  shows,
  songs,
  setlistSongAppearances,
  tourSetlists,
  userAppleMusicSkippedArtists,
  userAppleMusicTokens,
  userPerformerFollows,
  users,
  venues,
} from '@showbook/db';
import { __resetAppleMusicLibraryCacheForTests } from '../apple-music-library';
import { __resetAppleMusicPlaylistsForTests } from '../apple-music-playlist';
import { __resetAppleMusicSongCacheForTests } from '../apple-music-song-resolver';
import { persistAppleMusicToken } from '../apple-music-tokens';
import { mintConnectClaim, readConnectTicket } from '../connect-ticket';
import { __resetKeyCacheForTests } from '../crypto';
import { __resetRateLimitsForTests } from '../rate-limit';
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
let attractions: (keyword: string) => string[];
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

beforeEach(async () => {
  // Today's Ticketmaster counts outlive a run. Nothing to clear on a new database.
  await db.execute(sql`DELETE FROM mcpbg_counters WHERE key LIKE ${`%${PREFIX}%`}`).catch(() => {});
  origKey = process.env.TOKEN_KEY;
  process.env.TOKEN_KEY = 'a'.repeat(64);
  __resetKeyCacheForTests();
  __resetAppleMusicLibraryCacheForTests();
  __resetAppleMusicSongCacheForTests();
  __resetAppleMusicPlaylistsForTests();
  __resetRateLimitsForTests();
  handler = working;
  attractions = () => {
    throw new Error('unexpected Ticketmaster search');
  };
  apple = installFakeAppleMusic(
    (call) => handler(call),
    (keyword) => attractions(keyword),
  );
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

const connect = () => persistAppleMusicToken(USER, 'user-token');

const connectFromApp = () =>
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
    await connectFromApp();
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
    await assert.rejects(connectFromApp(), /apple_music_unavailable/);
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, false);
  });

  it('deletes everything on disconnect', async () => {
    const caller = callerFor(USER);
    await connectFromApp();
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

describe('public playlists', () => {
  const input = { showId: SHOW, kind: 'heard' as const };
  const PUBLIC_URL = 'https://music.apple.com/us/playlist/pl.u-Ab1';
  const LIBRARY_URL = 'https://music.apple.com/library/playlist/p.1';
  const resource = (isPublic: boolean) => ({
    data: [
      { id: 'p.1', attributes: { isPublic, playParams: isPublic ? { globalId: 'pl.u-Ab1' } : {} } },
    ],
  });
  const posts = () =>
    apple.calls
      .filter((c) => c.method === 'POST' && c.path === '/v1/me/library/playlists')
      .map((c) => (c.body as { attributes: { isPublic?: boolean } }).attributes.isPublic);
  const answerCreate = (answer: AppleHandler): void => {
    handler = (call) =>
      call.method === 'POST' && call.path === '/v1/me/library/playlists'
        ? answer(call)
        : working(call);
  };
  const turnOn = () => callerFor(USER).account.setAppleMusicPlaylistsPublic({ on: true });
  /** Past the hour in which a new playlist isn't looked up. */
  const age = async () => {
    __resetAppleMusicPlaylistsForTests();
    await db
      .update(showAppleMusicPlaylists)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60_000) })
      .where(eq(showAppleMusicPlaylists.userId, USER));
  };

  afterEach(async () => {
    await db.update(users).set({ appleMusicPlaylistsPublic: false }).where(eq(users.id, USER));
  });

  it('is off until the user turns it on, for that user alone', async () => {
    await connect();
    assert.equal((await callerFor(USER).account.access()).appleMusicPlaylistsPublic, false);
    assert.equal((await callerFor(USER).appleMusic.createPlaylist(input)).url, LIBRARY_URL);
    assert.deepEqual(posts(), [undefined]);
    await turnOn();
    assert.equal((await callerFor(USER).account.access()).appleMusicPlaylistsPublic, true);
    assert.equal((await callerFor(OTHER).account.access()).appleMusicPlaylistsPublic, false);
  });

  it('makes a public playlist and gives its direct link from then on', async () => {
    await connect();
    await turnOn();
    answerCreate(() => resource(true));
    const caller = callerFor(USER);
    assert.equal((await caller.appleMusic.createPlaylist(input)).url, PUBLIC_URL);
    assert.deepEqual(posts(), [true]);
    assert.equal((await caller.appleMusic.existingPlaylist(input))?.url, PUBLIC_URL);
  });

  it('leaves playlists already made alone when switched, and stops at once', async () => {
    await connect();
    await turnOn();
    answerCreate(() => resource(true));
    const caller = callerFor(USER);
    await caller.appleMusic.createPlaylist(input);
    await caller.account.setAppleMusicPlaylistsPublic({ on: false });
    assert.equal((await caller.appleMusic.existingPlaylist(input))?.url, PUBLIC_URL);

    // Switched off while the songs are being looked up.
    await db.delete(showAppleMusicPlaylists).where(eq(showAppleMusicPlaylists.userId, USER));
    __resetAppleMusicSongCacheForTests();
    await turnOn();
    answerCreate(() => resource(false));
    const create = handler;
    handler = async (call) => {
      if (call.path === '/v1/catalog/us/search') {
        await caller.account.setAppleMusicPlaylistsPublic({ on: false });
      }
      return create(call);
    };
    assert.equal((await caller.appleMusic.createPlaylist(input)).url, LIBRARY_URL);
    assert.deepEqual(posts(), [true, undefined]);
  });

  it('goes back to private when the account is disconnected', async () => {
    await connect();
    await turnOn();
    await callerFor(USER).appleMusic.disconnect();
    assert.equal((await callerFor(USER).account.access()).appleMusicPlaylistsPublic, false);
  });

  it('falls back to the library when Apple gives no public link', async () => {
    await connect();
    await turnOn();
    const answers = [
      { data: [{ id: 'p.1' }] },
      // Made, but not public after all.
      { data: [{ id: 'p.1', attributes: { isPublic: false, playParams: { globalId: 'pl.u-Ab1' } } }] },
    ];
    for (const answer of answers) {
      answerCreate(() => answer);
      assert.equal((await callerFor(USER).appleMusic.createPlaylist(input)).url, LIBRARY_URL);
      await db.delete(showAppleMusicPlaylists).where(eq(showAppleMusicPlaylists.userId, USER));
    }
  });

  it('makes a private one when Apple refuses the attribute', async () => {
    await connect();
    await turnOn();
    answerCreate((call) =>
      (call.body as { attributes: { isPublic?: boolean } }).attributes.isPublic
        ? 400
        : resource(false),
    );
    assert.equal((await callerFor(USER).appleMusic.createPlaylist(input)).url, LIBRARY_URL);
    assert.deepEqual(posts(), [true, undefined]);
  });

  it('follows a change made in Apple Music, and keeps the link through an outage', async () => {
    await connect();
    const caller = callerFor(USER);
    await caller.appleMusic.createPlaylist(input);
    const urlWhen = async (answer: unknown) => {
      handler = (call) =>
        call.path === '/v1/me/library/playlists/p.1' ? answer : working(call);
      await age();
      return (await caller.appleMusic.existingPlaylist(input))?.url;
    };
    assert.equal(await urlWhen(resource(true)), PUBLIC_URL);
    assert.equal(await urlWhen(500), PUBLIC_URL);
    assert.equal(await urlWhen(resource(false)), LIBRARY_URL);
    // Private, told only by what is missing.
    assert.equal(await urlWhen(resource(true)), PUBLIC_URL);
    assert.equal(await urlWhen({ data: [{ id: 'p.1', attributes: { name: 'n' } }] }), LIBRARY_URL);
  });
});

describe('playlists for other shows', () => {
  const songRows = (titles: string[]) => ({
    sections: [{ kind: 'set' as const, songs: titles.map((title) => ({ title })) }],
  });
  const addShow = async (name: string, values: Partial<typeof shows.$inferInsert>) => {
    const id = fakeUuid(PREFIX, name);
    await db.insert(shows).values({
      id,
      userId: USER,
      venueId: VENUE,
      kind: 'concert',
      state: 'past',
      date: '2024-11-01',
      ...values,
    });
    await db
      .insert(showPerformers)
      .values({ showId: id, performerId: ARTIST, role: 'headliner', sortOrder: 0 });
    return id;
  };
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  it('makes a hype playlist from the predicted setlist, in order', async () => {
    const titles = ['First', 'Second', 'Third', 'Fourth', 'Fifth'];
    await db.insert(tourSetlists).values(
      Array.from({ length: 8 }, (_, i) => ({
        performerId: ARTIST,
        tourId: 'applem-tour',
        tourName: 'Applem Tour',
        performanceDate: day(-3 - i),
        setlistfmId: `${PREFIX}${i}`,
        setlist: songRows(titles),
        songCount: titles.length,
      })),
    );
    const showId = await addShow('hype-show', { state: 'ticketed', date: day(5) });
    await connect();
    const made = await callerFor(USER).appleMusic.createPlaylist({ showId, kind: 'hype' });
    assert.deepEqual([made.trackCount, made.missing], [5, []]);
    const { body } = apple.calls.find((c) => c.path === '/v1/me/library/playlists')!;
    const sent = body as {
      attributes: { name: string };
      relationships: { tracks: { data: { id: string }[] } };
    };
    assert.match(sent.attributes.name, /^Hype: Applem Test Band @ Applem Hall/);
    assert.deepEqual(
      sent.relationships.tracks.data.map((t) => t.id),
      titles.map((t) => `c-${t}`),
    );
  });

  it('sends more than 100 songs in parts, and keeps what fit when a part fails', async () => {
    const titles = Array.from({ length: 130 }, (_, i) => `Long ${i}`);
    const long = { setlists: { [ARTIST]: songRows(titles) } };
    const parts: number[] = [];
    let status = 202;
    handler = (call) => {
      if (call.path !== '/v1/me/library/playlists/p.1/tracks') return working(call);
      parts.push((call.body as { data: unknown[] }).data.length);
      return status;
    };
    await connect();
    const create = async (name: string) =>
      callerFor(USER).appleMusic.createPlaylist({
        showId: await addShow(name, long),
        kind: 'heard',
      });
    const whole = await create('long-show-1');
    assert.deepEqual([whole.trackCount, whole.missing.length, parts], [130, 0, [30]]);

    await db.delete(showAppleMusicPlaylists).where(eq(showAppleMusicPlaylists.userId, USER));
    status = 500;
    const cut = await create('long-show-2');
    assert.deepEqual([cut.trackCount, cut.missing.length], [100, 30]);
  });
});

describe('a playlist that goes wrong', () => {
  const input = { showId: SHOW, kind: 'heard' as const };
  const posts = () =>
    apple.calls.filter((c) => c.method === 'POST' && c.path === '/v1/me/library/playlists');

  it('makes one when asked twice at once', async () => {
    await connect();
    const caller = callerFor(USER);
    const both = await Promise.all([
      caller.appleMusic.createPlaylist(input),
      caller.appleMusic.createPlaylist(input),
    ]);
    assert.equal(posts().length, 1);
    assert.equal(both[0].playlistId, both[1].playlistId);
  });

  it('reports one Apple may have made in a way no client retries', async () => {
    await connect();
    const answers: AppleHandler[] = [
      () => 502,
      () => ({ data: [] }),
      () => {
        throw new TypeError('fetch failed');
      },
    ];
    for (const answer of answers) {
      handler = (call) =>
        call.method === 'POST' && call.path === '/v1/me/library/playlists'
          ? answer(call)
          : working(call);
      await assert.rejects(callerFor(USER).appleMusic.createPlaylist(input), {
        code: 'CONFLICT',
        message: 'apple_music_unconfirmed',
      });
    }
    assert.equal(posts().length, answers.length);
  });

  it("doesn't make another when the phone sends an unsettled one again", async () => {
    await connect();
    const caller = callerFor(USER);
    handler = (call) =>
      call.method === 'POST' && call.path === '/v1/me/library/playlists' ? 502 : working(call);
    // Never tried before, so a queued request goes out like any other.
    await assert.rejects(
      caller.appleMusic.createPlaylist({ ...input, replay: true }),
      /apple_music_unconfirmed/,
    );
    handler = working;
    await assert.rejects(
      caller.appleMusic.createPlaylist({ ...input, replay: true }),
      /apple_music_unconfirmed/,
    );
    assert.equal(posts().length, 1);
    // The user asking again is a new request, and settles it.
    await caller.appleMusic.createPlaylist(input);
    assert.equal(posts().length, 2);
    assert.equal(
      (await caller.appleMusic.createPlaylist({ ...input, replay: true })).reused,
      true,
    );
  });

  it('forgets one that is no longer in the library, but not a new one', async () => {
    await connect();
    const caller = callerFor(USER);
    await caller.appleMusic.createPlaylist(input);
    handler = (call) =>
      call.path === '/v1/me/library/playlists/p.1' ? 404 : working(call);
    assert.equal((await caller.appleMusic.existingPlaylist(input))?.playlistId, 'p.1');
    const age = () =>
      db
        .update(showAppleMusicPlaylists)
        .set({ createdAt: new Date(Date.now() - 2 * 60 * 60_000) })
        .where(eq(showAppleMusicPlaylists.userId, USER));
    await age();
    assert.equal(await caller.appleMusic.existingPlaylist(input), null);
    assert.equal((await caller.appleMusic.createPlaylist(input)).reused, false);
    // Apple being down says nothing about the playlist.
    handler = () => 500;
    await age();
    assert.equal((await caller.appleMusic.existingPlaylist(input))?.playlistId, 'p.1');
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

  it('keeps a connection made while the old token was being refused', async () => {
    await connect();
    let reconnected = false;
    handler = async (call) => {
      if (!call.path.startsWith('/v1/me/')) return working(call);
      if (!reconnected) {
        reconnected = true;
        await db
          .update(userAppleMusicTokens)
          .set({ userTokenEnc: 'newer' })
          .where(eq(userAppleMusicTokens.userId, USER));
      }
      return 403;
    };
    await assert.rejects(
      callerFor(USER).appleMusic.artistsToFollow(),
      /apple_music_retry/,
    );
    assert.equal((await callerFor(USER).appleMusic.connectionStatus()).connected, true);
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

  it('reads the new library after connecting another Apple account', async () => {
    const caller = callerFor(USER);
    const saved = async () =>
      (await caller.appleMusic.setlistInLibrary({ showId: SHOW })).tracks.filter((t) => t.saved)
        .length;
    await connect();
    assert.equal(await saved(), 1);
    await caller.appleMusic.disconnect();
    handler = (call) =>
      call.path === '/v1/me/library/search' ? { results: {} } : working(call);
    await persistAppleMusicToken(USER, 'other-user-token');
    assert.equal(await saved(), 0);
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

describe('artists only Ticketmaster knows', () => {
  it("says an artist isn't there only when Ticketmaster answered", async () => {
    const follow = () =>
      callerFor(USER).appleMusic.followArtist({ name: 'Applem Unknown' });
    attractions = () => {
      throw new Error('down');
    };
    await assert.rejects(follow(), /ticketmaster_unavailable/);
    attractions = () => ['Applem Unknown Tribute'];
    assert.deepEqual(await follow(), { followed: false });
  });

  it("says so when today's Ticketmaster share is used up", async () => {
    process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '1';
    try {
      attractions = () => [];
      const follow = (name: string) => callerFor(OTHER).appleMusic.followArtist({ name });
      await follow('Applem One');
      await assert.rejects(follow('Applem Two'), { name: 'DailyLimitError' });
    } finally {
      delete process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY;
    }
  });

  it('looks up at most 40 artists an opening and 60 a day', async () => {
    await connect();
    const names = Array.from({ length: 90 }, (_, i) => `Applem Many ${i}`);
    handler = (call) =>
      call.path === '/v1/me/library/artists'
        ? { data: names.map((name, i) => ({ id: `r.${i}`, attributes: { name } })) }
        : working(call);
    let asked = 0;
    attractions = (keyword) => {
      asked += 1;
      return [keyword];
    };
    const shown: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      shown.push((await callerFor(USER).appleMusic.listArtists()).artists.length);
    }
    assert.deepEqual(shown, [40, 60, 60]);
    assert.equal(asked, 60);
  });

  it('leaves out the ones it could not check, and asks once for the rest', async () => {
    await connect();
    const asked: string[] = [];
    let down = true;
    attractions = (keyword) => {
      asked.push(keyword);
      if (keyword === 'Applem Hidden' && down) throw new Error('down');
      return [keyword];
    };
    const list = () => callerFor(USER).appleMusic.listArtists();
    const first = await list();
    assert.deepEqual(
      first.artists.map((a) => [a.name, a.tmMatch !== null]),
      [
        [FOLLOWED_NAME, true],
        [ARTIST_NAME, true],
        ['Applem Unknown', true],
      ],
    );
    assert.equal(first.truncated, true);
    down = false;
    asked.length = 0;
    const second = await list();
    assert.deepEqual(asked, ['Applem Hidden']);
    assert.equal(second.artists.length, 4);
    assert.equal(second.truncated, false);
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
