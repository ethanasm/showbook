import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  AppleMusicError,
  addSongToLibrary,
  appleMusicBaseUrl,
  appleMusicConfigProblem,
  browserDeveloperToken,
  addSongsToPlaylist,
  createLibraryPlaylist,
  getLibraryArtists,
  getUserStorefront,
  isAppleMusicConfigured,
  getLibraryPlaylist,
  libraryPlaylistUrl,
  publicPlaylistUrl,
  searchCatalogSongs,
  searchLibrarySongs,
} from '../apple-music';
import {
  __resetAppleMusicSongCacheForTests,
  lookupAppleMusicSong,
  lookupAppleMusicSongs,
} from '../apple-music-song-resolver';
import {
  APPLE_ENV,
  APPLE_PEM,
  appleSong,
  decodeDeveloperToken,
  installFakeAppleMusic,
  type AppleHandler,
} from './_fake-apple-music';

let restore: (() => void) | null = null;
function fake(handler: AppleHandler) {
  const installed = installFakeAppleMusic(handler);
  restore = installed.restore;
  return installed.calls;
}
afterEach(() => {
  restore?.();
  restore = null;
  __resetAppleMusicSongCacheForTests();
});

const status = (code: number) => (err: unknown) =>
  err instanceof AppleMusicError && err.status === code;

describe('Apple Music settings', () => {
  it('is off, without a problem, when nothing is set', () => {
    assert.equal(appleMusicConfigProblem({}), null);
  });

  it('accepts the key as one base64 line or as the file', () => {
    assert.equal(appleMusicConfigProblem(APPLE_ENV), null);
    for (const key of [APPLE_PEM, APPLE_PEM.replace(/\n/g, '\\n')]) {
      assert.equal(
        appleMusicConfigProblem({ ...APPLE_ENV, APPLE_MUSIC_PRIVATE_KEY: key }),
        null,
      );
    }
  });

  it('names what is missing or wrong, without the value', () => {
    assert.match(
      appleMusicConfigProblem({ ...APPLE_ENV, APPLE_MUSIC_KEY_ID: ' ' }) ?? '',
      /^APPLE_MUSIC_KEY_ID not set/,
    );
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).privateKey;
    for (const key of [
      'c2VjcmV0',
      p384.export({ type: 'pkcs8', format: 'pem' }).toString(),
    ]) {
      const problem = appleMusicConfigProblem({ ...APPLE_ENV, APPLE_MUSIC_PRIVATE_KEY: key });
      assert.match(problem ?? '', /APPLE_MUSIC_PRIVATE_KEY is not an Apple/);
      assert.ok(!problem!.includes(key));
    }
  });

  it('reports whether it can be offered', () => {
    fake(() => ({}));
    assert.equal(isAppleMusicConfigured(), true);
    process.env.APPLE_MUSIC_PRIVATE_KEY = 'c2VjcmV0';
    assert.equal(isAppleMusicConfigured(), false);
    delete process.env.APPLE_MUSIC_PRIVATE_KEY;
    assert.equal(isAppleMusicConfigured(), false);
    assert.throws(() => browserDeveloperToken('https://x.test'), AppleMusicError);
  });
});

describe('where requests go', () => {
  it('is Apple, unless a test server names a stand-in on this machine', () => {
    const standIn = 'http://127.0.0.1:4003';
    const at = (APPLE_MUSIC_API_URL: string, ENABLE_TEST_ROUTES?: string) =>
      appleMusicBaseUrl({ APPLE_MUSIC_API_URL, ENABLE_TEST_ROUTES });
    assert.equal(at(standIn, '1'), standIn);
    const apple = 'https://api.music.apple.com';
    assert.equal(appleMusicBaseUrl({}), apple);
    assert.equal(at(standIn), apple);
    for (const elsewhere of [
      'https://example.com',
      'http://127.0.0.1:4003@example.com',
      'http://127.0.0.1:4003.example.com',
      'http://127.0.0.1:4003\n',
    ]) {
      assert.equal(at(elsewhere, '1'), apple);
    }
  });
});

describe('developer tokens', () => {
  it('signs a short one for the browser that is bound to our origin', () => {
    fake(() => ({}));
    const token = decodeDeveloperToken(browserDeveloperToken('https://showbook.test'));
    assert.ok(token.valid);
    assert.deepEqual(token.header, { alg: 'ES256', kid: 'KEY1234567' });
    assert.equal(token.payload.iss, 'TEAM123456');
    assert.deepEqual(token.payload.origin, ['https://showbook.test']);
    assert.equal(Number(token.payload.exp) - Number(token.payload.iat), 1800);
  });

  it('sends a signed one, plus the user token where there is one', async () => {
    const calls = fake(() => ({ data: [{ id: 'us' }] }));
    assert.equal(await getUserStorefront('user-token'), 'us');
    const { headers } = calls[0]!;
    assert.equal(headers['Music-User-Token'], 'user-token');
    const token = decodeDeveloperToken(headers.Authorization!.replace('Bearer ', ''));
    assert.ok(token.valid);
    assert.equal(token.payload.origin, undefined);
    await searchCatalogSongs('us', 'x');
    assert.equal(calls[1]!.headers['Music-User-Token'], undefined);
  });
});

describe('requests', () => {
  it('turns a refusal into an error with its status', async () => {
    fake(() => 403);
    await assert.rejects(getUserStorefront('t'), status(403));
  });

  it('reads a 404 as nothing found, but not on a write', async () => {
    fake(() => 404);
    assert.deepEqual(await searchLibrarySongs('t', 'x'), []);
    await assert.rejects(addSongToLibrary('t', '1'), status(404));
  });

  it('retries a dropped read once and never a write', async () => {
    let failures = 1;
    const calls = fake(() => {
      if (failures-- > 0) throw new TypeError('fetch failed');
      return { data: [{ id: 'gb' }] };
    });
    assert.equal(await getUserStorefront('t'), 'gb');
    assert.equal(calls.length, 2);
    failures = 1;
    await assert.rejects(addSongToLibrary('t', '1'), status(0));
    assert.equal(calls.length, 3);
  });

  it('tries again when Apple refuses the developer token, then gives up', async () => {
    let refusals = 1;
    const calls = fake(() => (refusals-- > 0 ? 401 : { data: [{ id: 'gb' }] }));
    assert.equal(await getUserStorefront('t'), 'gb');
    assert.equal(calls.length, 2);
    refusals = 3;
    await assert.rejects(addSongToLibrary('t', '1'), status(401));
    assert.equal(calls.length, 5);
  });

  it('fails when Apple answers without an id', async () => {
    fake(() => ({ data: [] }));
    await assert.rejects(getUserStorefront('t'), status(502));
    await assert.rejects(
      createLibraryPlaylist('t', { name: 'n', description: 'd', songIds: ['1'] }),
      status(502),
    );
  });
});

describe('library', () => {
  it('follows pages on the same host only, keeping the page size', async () => {
    const calls = fake(({ query }) =>
      query.get('offset') === '100'
        ? {
            data: [{ id: 'b', attributes: { name: 'Beach House' } }, { id: 'c' }],
            next: 'https://elsewhere.test/v1/me/library/artists',
          }
        : {
            data: [{ id: 'a', attributes: { name: 'Alvvays' } }],
            next: '/v1/me/library/artists?offset=100',
          },
    );
    assert.deepEqual(await getLibraryArtists('t'), {
      artists: [
        { id: 'a', name: 'Alvvays' },
        { id: 'b', name: 'Beach House' },
      ],
      truncated: false,
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.query.get('limit'), '100');
  });

  it('says when it stopped before the end', async () => {
    const calls = fake(() => ({ data: [], next: '/v1/me/library/artists?offset=1' }));
    assert.equal((await getLibraryArtists('t')).truncated, true);
    assert.equal(calls.length, 20);
  });

  it('reads library search results', async () => {
    fake(() => ({
      results: { 'library-songs': { data: [appleSong('i.1', 'Archie', 'Alvvays'), { id: 'x' }] } },
    }));
    assert.deepEqual(await searchLibrarySongs('t', 'Alvvays'), [
      { title: 'Archie', artist: 'Alvvays' },
      { title: '', artist: '' },
    ]);
  });

  it('adds a song by catalog id', async () => {
    const calls = fake(() => 202);
    await addSongToLibrary('t', '42');
    assert.equal(calls[0]!.method, 'POST');
    assert.equal(calls[0]!.path, '/v1/me/library');
    assert.equal(calls[0]!.query.get('ids[songs]'), '42');
  });

  it('makes a playlist, and adds songs to it', async () => {
    const calls = fake(({ path }) =>
      path === '/v1/me/library/playlists' ? { data: [{ id: 'p.1' }] } : 202,
    );
    const input = { name: 'n', description: 'd', songIds: ['1', '2'] };
    assert.deepEqual(await createLibraryPlaylist('t', input), {
      id: 'p.1',
      isPublic: undefined,
      globalId: null,
    });
    assert.deepEqual(calls[0]!.body, {
      attributes: { name: 'n', description: 'd' },
      relationships: {
        tracks: {
          data: [
            { id: '1', type: 'songs' },
            { id: '2', type: 'songs' },
          ],
        },
      },
    });
    await addSongsToPlaylist('t', 'p.1', ['3']);
    assert.equal(calls[1]!.path, '/v1/me/library/playlists/p.1/tracks');
    assert.deepEqual(calls[1]!.body, { data: [{ id: '3', type: 'songs' }] });
    assert.equal(libraryPlaylistUrl('p.1'), 'https://music.apple.com/library/playlist/p.1');
  });

  it('knows whether a playlist is still there', async () => {
    fake(({ path }) => (path.endsWith('/p.1') ? { data: [{ id: 'p.1' }] } : 404));
    assert.equal((await getLibraryPlaylist('t', 'p.1'))?.id, 'p.1');
    assert.equal(await getLibraryPlaylist('t', 'p.2'), null);
  });

  it('asks for a public playlist only when told to, and reads its catalog id', async () => {
    let globalId = 'pl.u-Ab1';
    const calls = fake(() => ({
      data: [{ id: 'p.1', attributes: { isPublic: true, playParams: { globalId } } }],
    }));
    const input = { name: 'n', description: 'd', songIds: ['1'], isPublic: true };
    assert.deepEqual(await createLibraryPlaylist('t', input), {
      id: 'p.1',
      isPublic: true,
      globalId: 'pl.u-Ab1',
    });
    assert.deepEqual((calls[0]!.body as { attributes: object }).attributes, {
      name: 'n',
      description: 'd',
      isPublic: true,
    });
    assert.equal(
      publicPlaylistUrl('us', globalId),
      'https://music.apple.com/us/playlist/pl.u-Ab1',
    );
    // It goes into a link, so anything that isn't an id is dropped.
    globalId = 'pl.u/../../x';
    assert.equal((await getLibraryPlaylist('t', 'p.1'))?.globalId, null);
  });
});

describe('finding a song in the catalog', () => {
  it('takes the closest playable match by the artist', async () => {
    fake(() => ({
      results: {
        songs: {
          data: [
            appleSong('1', 'Archie, Marry Me', 'Cover Band'),
            appleSong('2', 'Archie, Marry Me (Live)', 'Alvvays'),
            appleSong('3', 'Archie, Marry Me', 'Alvvays', false),
            appleSong('4', 'Archie, Marry Me', 'Alvvays'),
          ],
        },
      },
    }));
    const song = await lookupAppleMusicSong('us', 'Alvvays', 'Archie, Marry Me');
    assert.equal(song?.id, '4');
  });

  it('remembers answers per country, including none', async () => {
    const calls = fake(() => ({}));
    assert.equal(await lookupAppleMusicSong('us', 'Alvvays', 'Nope'), null);
    assert.equal(await lookupAppleMusicSong('us', 'ALVVAYS', ' nope '), null);
    assert.equal(calls.length, 1);
    await lookupAppleMusicSong('gb', 'Alvvays', 'Nope');
    assert.equal(calls.length, 2);
  });

  it('keeps the order of a batch and gives up on the first failure', async () => {
    const calls = fake(({ query }) => {
      const title = query.get('term')!.replace('A ', '');
      if (title === 'T3') return 500;
      return { results: { songs: { data: [appleSong(title, title, 'A')] } } };
    });
    const found = await lookupAppleMusicSongs('us', 'A', ['T1', 'T2']);
    assert.deepEqual(
      found.map((s) => s?.id),
      ['T1', 'T2'],
    );
    const many = Array.from({ length: 60 }, (_, i) => `T${i + 3}`);
    await assert.rejects(lookupAppleMusicSongs('us', 'A', many), status(500));
    assert.ok(calls.length < 30, 'the rest were not asked for');
  });
});
