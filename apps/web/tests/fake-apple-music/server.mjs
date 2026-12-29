/**
 * A stand-in for api.music.apple.com with made-up Apple accounts, for the
 * Playwright suite. The web server talks to it over HTTP exactly as it does to
 * Apple (`APPLE_MUSIC_API_URL`, see packages/api/src/apple-music.ts).
 *
 * It is strict where Apple is: developer tokens must be signed with our key,
 * `/v1/me` needs a user token, page sizes have limits, and statuses are the
 * ones in Apple's docs. Tests make and inspect accounts under `/fake`.
 *
 *   node server.mjs <port>     APPLE_MUSIC_{TEAM_ID,KEY_ID,PRIVATE_KEY} as the app has them
 */

import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.argv[2]);
const { APPLE_MUSIC_TEAM_ID, APPLE_MUSIC_KEY_ID, APPLE_MUSIC_PRIVATE_KEY } = process.env;
const publicKey = createPublicKey(
  Buffer.from(APPLE_MUSIC_PRIVATE_KEY, 'base64').toString('utf8'),
);

/** A song added to a library shows up there a moment later, as on Apple. */
const LIBRARY_DELAY_MS = 1_500;
const DEFAULT_PAGE = 25;

const song = (id, name, artistName, playable = true) => ({
  id,
  type: 'songs',
  attributes: {
    name,
    artistName,
    durationInMillis: 240_000,
    ...(playable ? { playParams: { id, kind: 'song' } } : {}),
  },
});

/**
 * The catalog, in the order a search returns matches. For the seeded
 * Radiohead show (`/api/test/seed`): 'Faust Arp' is missing, 'Videotape' can't
 * be played, and the wrong recordings come first, as they can on Apple.
 */
const CATALOG = [
  song('900', 'Nude (Karaoke Version)', 'Radiohead Tribute'),
  song('901', 'Reckoner', 'Gnarls Barkley'),
  song('100', '15 Step', 'Radiohead'),
  song('101', 'Bodysnatchers', 'Radiohead'),
  song('102', 'Nude', 'Radiohead'),
  song('103', 'Weird Fishes / Arpeggi', 'Radiohead'),
  song('104', 'All I Need', 'Radiohead'),
  song('105', 'Reckoner', 'Radiohead'),
  song('106', 'House of Cards', 'Radiohead'),
  song('107', 'Jigsaw Falling Into Place', 'Radiohead'),
  song('108', 'Videotape', 'Radiohead', false),
];

/** token -> account */
const accounts = new Map();

const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Every word of `term` is in the song's title or artist. */
const matches = (term, name, artist) => {
  const have = new Set([...words(name), ...words(artist)]);
  return words(term).every((word) => have.has(word));
};

class Refused extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
  }
}

/** Throws unless `token` is one our key signed. Returns its payload. */
function readDeveloperToken(token) {
  const parts = (token ?? '').split('.');
  if (parts.length !== 3) throw new Refused(401, 'no developer token');
  const [header, payload] = parts.slice(0, 2).map((p) => JSON.parse(Buffer.from(p, 'base64url')));
  const signed = verify(
    'sha256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(parts[2], 'base64url'),
  );
  if (!signed || header.alg !== 'ES256' || header.kid !== APPLE_MUSIC_KEY_ID) {
    throw new Refused(401, 'bad developer token signature');
  }
  const now = Date.now() / 1000;
  const sixMonths = 15_777_000;
  if (payload.iss !== APPLE_MUSIC_TEAM_ID || payload.exp < now || payload.exp - payload.iat > sixMonths) {
    throw new Refused(401, 'bad developer token claims');
  }
  return payload;
}

/** One page of `items`. Like Apple's, `next` leaves out the page size. */
function page(url, items, max) {
  const limit = Number(url.searchParams.get('limit') ?? DEFAULT_PAGE);
  if (!(limit >= 1 && limit <= max)) throw new Refused(400, `limit must be 1 to ${max}`);
  const offset = Number(url.searchParams.get('offset') ?? 0);
  const rest = new URLSearchParams(url.searchParams);
  rest.delete('limit');
  rest.set('offset', String(offset + limit));
  return {
    data: items.slice(offset, offset + limit),
    ...(offset + limit < items.length ? { next: `${url.pathname}?${rest}` } : {}),
  };
}

function trackIds(refs) {
  if (!Array.isArray(refs) || refs.length === 0) throw new Refused(400, 'no tracks');
  return refs.map(({ id, type }) => {
    if (type !== 'songs' || !CATALOG.some((s) => s.id === id)) throw new Refused(400, 'bad track');
    return id;
  });
}

const playlistResource = ({ id, name, globalId }) => ({
  id,
  type: 'library-playlists',
  attributes: {
    name,
    isPublic: globalId !== null,
    playParams: { id, kind: 'playlist', isLibrary: true, ...(globalId ? { globalId } : {}) },
  },
});

function requireSubscription(account) {
  if (!account.subscribed) throw new Refused(403, 'no subscription');
}

/** Answers `/v1`. Returns [status, body]. */
function api(method, url, headers, body) {
  if (readDeveloperToken(headers.authorization?.replace(/^Bearer /, '')).origin) {
    throw new Refused(401, "a browser's developer token was used from the server");
  }
  const { pathname: path, searchParams: query } = url;
  const at = `${method} ${path}`;

  if (at === 'GET /v1/catalog/us/search') {
    if (query.get('types') !== 'songs') throw new Refused(400, 'types');
    const term = query.get('term') ?? '';
    const found = CATALOG.filter((s) => matches(term, s.attributes.name, s.attributes.artistName));
    return [200, { results: found.length ? { songs: page(url, found, 25) } : {} }];
  }

  const account = accounts.get(headers['music-user-token']);
  if (!account || account.revoked) throw new Refused(403, 'bad user token');
  account.requests.push(at);
  if (account.failNext?.at === at) {
    const { status } = account.failNext;
    account.failNext = null;
    throw new Refused(status, 'made to fail');
  }

  if (at === 'GET /v1/me/storefront') return [200, { data: [{ id: 'us', type: 'storefronts' }] }];
  if (at === 'GET /v1/me/library/artists') {
    const artists = account.artists.map((name, i) => ({
      id: `r.${i}`,
      type: 'library-artists',
      attributes: { name },
    }));
    return [200, page(url, artists, 100)];
  }
  if (at === 'GET /v1/me/library/search') {
    if (query.get('types') !== 'library-songs') throw new Refused(400, 'types');
    const found = account.songs
      .filter((s) => s.from <= Date.now() && matches(query.get('term') ?? '', s.name, s.artist))
      .map((s, i) => ({
        id: `i.${i}`,
        type: 'library-songs',
        attributes: { name: s.name, artistName: s.artist },
      }));
    return [200, { results: found.length ? { 'library-songs': page(url, found, 25) } : {} }];
  }
  if (at === 'POST /v1/me/library') {
    requireSubscription(account);
    const added = CATALOG.find((s) => s.id === query.get('ids[songs]'));
    if (!added) throw new Refused(400, 'no such song');
    account.songs.push({
      name: added.attributes.name,
      artist: added.attributes.artistName,
      from: Date.now() + LIBRARY_DELAY_MS,
    });
    return [202, null];
  }
  if (at === 'POST /v1/me/library/playlists') {
    requireSubscription(account);
    if (!body?.attributes?.name) throw new Refused(400, 'no name');
    const playlist = {
      id: `p.${randomUUID().slice(0, 8)}`,
      name: body.attributes.name,
      description: body.attributes.description ?? null,
      tracks: trackIds(body.relationships?.tracks?.data),
      globalId: body.attributes.isPublic === true ? `pl.u-${randomUUID().slice(0, 8)}` : null,
    };
    account.playlists.push(playlist);
    return [201, { data: [playlistResource(playlist)] }];
  }
  const [, id, tracks] = path.match(/^\/v1\/me\/library\/playlists\/([^/]+)(\/tracks)?$/) ?? [];
  const playlist = account.playlists.find((p) => p.id === id);
  if (id && !playlist) throw new Refused(404, 'no such playlist');
  if (method === 'GET' && playlist && !tracks) {
    return [200, { data: [playlistResource(playlist)] }];
  }
  if (method === 'POST' && playlist && tracks) {
    requireSubscription(account);
    playlist.tracks.push(...trackIds(body?.data));
    return [204, null];
  }
  // Nothing the app should be calling.
  throw new Refused(404, `no stand-in for ${at}`);
}

/** Answers `/fake`, which only the tests call. */
function control(method, path, body) {
  if (path === '/fake/health') return [200, {}];
  if (method === 'POST' && path === '/fake/accounts') {
    const token = `fake-user-token-${randomUUID()}`;
    accounts.set(token, {
      subscribed: body?.subscribed ?? true,
      revoked: false,
      artists: body?.artists ?? [],
      songs: (body?.songs ?? []).map((s) => ({ ...s, from: 0 })),
      playlists: [],
      requests: [],
      failNext: null,
    });
    return [201, { token }];
  }
  // What Apple's sign-in window does: check the page's token, give the user's.
  if (method === 'POST' && path === '/fake/authorize') {
    const { origin } = readDeveloperToken(body.developerToken);
    if (!origin?.includes(body.origin)) throw new Refused(401, 'token is for another site');
    if (!accounts.has(body.token)) throw new Refused(403, 'no such account');
    return [200, {}];
  }
  const account = accounts.get(path.replace('/fake/accounts/', ''));
  if (!account) throw new Refused(404, 'no such account');
  if (method === 'PATCH') Object.assign(account, body);
  return [200, account];
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  let status;
  let answer;
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    const body = text ? JSON.parse(text) : null;
    [status, answer] = url.pathname.startsWith('/fake/')
      ? control(req.method, url.pathname, body)
      : api(req.method, url, req.headers, body);
  } catch (err) {
    status = err instanceof Refused ? err.status : 500;
    answer = { errors: [{ status: String(status), detail: err.message }] };
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(answer === null ? undefined : JSON.stringify(answer));
}).listen(port, '127.0.0.1');
