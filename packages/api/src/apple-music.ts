/**
 * Apple Music API client.
 *
 * Every call carries a developer token, a JWT we sign with the key from the
 * Apple developer account. Calls about a person's library also carry their
 * Music User Token, which MusicKit hands out when they connect.
 *
 * Env, all three or none (Apple Music is hidden when they are unset):
 *   APPLE_MUSIC_TEAM_ID      ten-character team id
 *   APPLE_MUSIC_KEY_ID       ten-character id of the key
 *   APPLE_MUSIC_PRIVATE_KEY  the .p8 file, base64 on one line (or as is)
 */

import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { child } from '@showbook/observability';
import { isTransientFetchError, transientErrorCode } from './transient-fetch';

const log = child({ component: 'api.apple-music', provider: 'apple_music' });

const APPLE_URL = 'https://api.music.apple.com';
const TIMEOUT_MS = 15_000;
/** For a check the page can do without. */
const QUICK_TIMEOUT_MS = 3_000;
const REFUSED_RETRY_MS = [250, 1000];
const SERVER_TOKEN_TTL_S = 12 * 60 * 60;
/** The browser's token only has to last one connect. */
const BROWSER_TOKEN_TTL_S = 30 * 60;
export const TRACKS_PER_REQUEST = 100;

/**
 * Apple, or the Playwright suite's stand-in for it. Users' tokens go to this
 * address, so the override needs the test server's own flag and can only name
 * this machine: a mistake in production's settings can't send them elsewhere.
 */
export function appleMusicBaseUrl(env: Env = process.env): string {
  const override = env.APPLE_MUSIC_API_URL;
  return env.ENABLE_TEST_ROUTES === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(override ?? '')
    ? override!
    : APPLE_URL;
}

/** Status 0 means no answer: Apple Music was unreachable. */
export class AppleMusicError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'AppleMusicError';
  }
}

// ─────────────────────────────────────────────────────────────────────
// Developer token
// ─────────────────────────────────────────────────────────────────────

interface KeyConfig {
  teamId: string;
  keyId: string;
  privateKey: string;
}

type Env = Record<string, string | undefined>;

function readConfig(env: Env): KeyConfig | null {
  const teamId = env.APPLE_MUSIC_TEAM_ID?.trim();
  const keyId = env.APPLE_MUSIC_KEY_ID?.trim();
  const privateKey = env.APPLE_MUSIC_PRIVATE_KEY?.trim();
  return teamId && keyId && privateKey ? { teamId, keyId, privateKey } : null;
}

function parseKey(raw: string): KeyObject {
  const pem = raw.includes('-----BEGIN')
    ? raw.replace(/\\n/g, '\n')
    : Buffer.from(raw, 'base64').toString('utf8');
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('not a P-256 key');
  }
  return key;
}

/** What is wrong with the Apple Music settings; null when set or all unset. */
export function appleMusicConfigProblem(env: Env = process.env): string | null {
  const names = ['APPLE_MUSIC_TEAM_ID', 'APPLE_MUSIC_KEY_ID', 'APPLE_MUSIC_PRIVATE_KEY'];
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length === names.length) return null;
  if (missing.length > 0) return `${missing.join(', ')} not set, so Apple Music is off`;
  try {
    parseKey(env.APPLE_MUSIC_PRIVATE_KEY!.trim());
  } catch {
    return 'APPLE_MUSIC_PRIVATE_KEY is not an Apple .p8 key (set it to the file, base64 on one line)';
  }
  return null;
}

let checked: { config: string; ok: boolean } | null = null;

/** Whether this deployment can offer Apple Music at all. */
export function isAppleMusicConfigured(): boolean {
  const config = readConfig(process.env);
  if (!config) return false;
  if (checked?.config !== config.privateKey) {
    checked = { config: config.privateKey, ok: appleMusicConfigProblem() === null };
  }
  return checked.ok;
}

function signDeveloperToken(ttlSeconds: number, origin?: string): string {
  const config = readConfig(process.env);
  if (!config) throw new AppleMusicError('Apple Music is not configured', 0);
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: 'ES256', kid: config.keyId })}.${encode({
    iss: config.teamId,
    iat: now,
    exp: now + ttlSeconds,
    ...(origin ? { origin: [origin] } : {}),
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: parseKey(config.privateKey),
    dsaEncoding: 'ieee-p1363',
  });
  return `${unsigned}.${signature.toString('base64url')}`;
}

let serverToken: { token: string; expiresAt: number } | null = null;

function developerToken(): string {
  if (!serverToken || serverToken.expiresAt < Date.now()) {
    serverToken = {
      token: signDeveloperToken(SERVER_TOKEN_TTL_S),
      // Renewed at half its life, so none is ever used near its expiry.
      expiresAt: Date.now() + (SERVER_TOKEN_TTL_S * 1000) / 2,
    };
  }
  return serverToken.token;
}

/** A short-lived developer token that only works on pages from `origin`. */
export function browserDeveloperToken(origin: string): string {
  return signDeveloperToken(BROWSER_TOKEN_TTL_S, origin);
}

export function __resetAppleMusicForTests(): void {
  serverToken = null;
  checked = null;
}

// ─────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────

interface RequestOptions {
  method?: 'GET' | 'POST';
  userToken?: string;
  body?: unknown;
  /** One short try. */
  quick?: boolean;
}

/** Null for an empty body and for a 404 on a GET (Apple's "none found"). */
async function request<T>(path: string, opts: RequestOptions = {}): Promise<T | null> {
  const method = opts.method ?? 'GET';
  const send = () =>
    fetch(`${appleMusicBaseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${developerToken()}`,
        ...(opts.userToken ? { 'Music-User-Token': opts.userToken } : {}),
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.quick ? QUICK_TIMEOUT_MS : TIMEOUT_MS),
    });
  // Without the query: it holds search text.
  const endpoint = path.split('?')[0];

  let response: Response;
  try {
    try {
      response = await send();
    } catch (err) {
      // A write that died part-way may have been applied, so only reads retry.
      if (method !== 'GET' || opts.quick || !isTransientFetchError(err)) throw err;
      log.warn(
        { event: 'apple_music.request.retry', endpoint, code: transientErrorCode(err) },
        'Apple Music request retried',
      );
      response = await send();
    }
    // Apple answers some requests with 401 for a valid key, most of all a new
    // one. A refused request did nothing, so sending it again is safe.
    for (const delay of opts.quick ? [] : REFUSED_RETRY_MS) {
      if (response.status !== 401) break;
      log.warn(
        { event: 'apple_music.request.retry', endpoint, status: 401 },
        'Apple Music request retried',
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
      response = await send();
    }
    if (response.ok) {
      const text = await response.text();
      return text ? (JSON.parse(text) as T) : null;
    }
  } catch (err) {
    log.warn({ err, event: 'apple_music.request.failed', endpoint }, 'Apple Music unreachable');
    throw new AppleMusicError('Apple Music unreachable', 0);
  }
  if (response.status === 404 && method === 'GET') return null;
  log.warn(
    { event: 'apple_music.request.error', endpoint, status: response.status },
    'Apple Music refused a request',
  );
  throw new AppleMusicError(`Apple Music answered ${response.status}`, response.status);
}

// ─────────────────────────────────────────────────────────────────────
// Catalog
// ─────────────────────────────────────────────────────────────────────

export interface AppleMusicSong {
  id: string;
  title: string;
  artist: string;
  durationMs: number;
}

interface SongResource {
  id: string;
  attributes?: {
    name?: string;
    artistName?: string;
    durationInMillis?: number;
    playParams?: unknown;
  };
}

interface Page<T> {
  data?: T[];
  next?: string;
}

/** Songs in a country's catalog, best match first. Playable ones only. */
export async function searchCatalogSongs(
  storefront: string,
  term: string,
): Promise<AppleMusicSong[]> {
  const query = new URLSearchParams({ types: 'songs', limit: '25', term });
  const body = await request<{ results?: { songs?: Page<SongResource> } }>(
    `/v1/catalog/${encodeURIComponent(storefront)}/search?${query}`,
  );
  return (body?.results?.songs?.data ?? []).flatMap((song) =>
    song.attributes?.playParams
      ? [
          {
            id: song.id,
            title: song.attributes.name ?? '',
            artist: song.attributes.artistName ?? '',
            durationMs: song.attributes.durationInMillis ?? 0,
          },
        ]
      : [],
  );
}

// ─────────────────────────────────────────────────────────────────────
// The user's account and library
// ─────────────────────────────────────────────────────────────────────

/** The account's storefront id. Doubles as the check that a token works. */
export async function getUserStorefront(userToken: string): Promise<string> {
  const body = await request<Page<{ id: string }>>('/v1/me/storefront', { userToken });
  const id = body?.data?.[0]?.id;
  if (!id) throw new AppleMusicError('Apple Music sent no storefront', 502);
  return id;
}

/** Follow `next` links for up to `maxPages` pages. */
async function allPages<T>(
  first: string,
  userToken: string,
  maxPages: number,
  pick: (body: unknown) => Page<T> | undefined,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  const limit = new URL(first, APPLE_URL).searchParams.get('limit')!;
  let path: string | undefined = first;
  for (let page = 0; path && page < maxPages; page += 1) {
    const result: Page<T> | undefined = pick(await request(path, { userToken }));
    items.push(...(result?.data ?? []));
    // `next` is a path on the same host. Never follow anything else.
    if (!result?.next?.startsWith('/v1/me/')) return { items, truncated: false };
    // It leaves out our page size, which would drop to Apple's default.
    const next = new URL(result.next, APPLE_URL);
    next.searchParams.set('limit', limit);
    path = `${next.pathname}${next.search}`;
  }
  return { items, truncated: path !== undefined };
}

export interface LibraryArtist {
  id: string;
  name: string;
}

/** Artists with music in the user's library, by name. */
export async function getLibraryArtists(
  userToken: string,
): Promise<{ artists: LibraryArtist[]; truncated: boolean }> {
  const { items, truncated } = await allPages<{
    id: string;
    attributes?: { name?: string };
  }>('/v1/me/library/artists?limit=100', userToken, 20, (body) =>
    body as Page<{ id: string }>,
  );
  return {
    artists: items.flatMap((a) =>
      a.attributes?.name ? [{ id: a.id, name: a.attributes.name }] : [],
    ),
    truncated,
  };
}

/** Songs in the user's library that match a search. */
export async function searchLibrarySongs(
  userToken: string,
  term: string,
): Promise<{ title: string; artist: string }[]> {
  const query = new URLSearchParams({ types: 'library-songs', limit: '25', term });
  const { items } = await allPages<SongResource>(
    `/v1/me/library/search?${query}`,
    userToken,
    10,
    (body) =>
      (body as { results?: Record<string, Page<SongResource>> } | null)?.results?.[
        'library-songs'
      ],
  );
  return items.map((song) => ({
    title: song.attributes?.name ?? '',
    artist: song.attributes?.artistName ?? '',
  }));
}

export async function addSongToLibrary(userToken: string, songId: string): Promise<void> {
  const query = new URLSearchParams({ 'ids[songs]': songId });
  await request(`/v1/me/library?${query}`, { method: 'POST', userToken });
}

/**
 * A playlist request without a clear answer. Apple may have made the playlist,
 * so nothing may try again by itself.
 */
export class AppleMusicUnconfirmedError extends AppleMusicError {}

const trackRefs = (songIds: string[]) => songIds.map((id) => ({ id, type: 'songs' }));

export interface LibraryPlaylist {
  id: string;
  /** Undefined when Apple's answer doesn't settle it. */
  isPublic?: boolean;
  /** Its id in Apple's catalog, which a public playlist's link needs. */
  globalId: string | null;
}

interface PlaylistResource {
  id: string;
  attributes?: { isPublic?: boolean; playParams?: { globalId?: string } };
}

function toLibraryPlaylist({ id, attributes }: PlaylistResource): LibraryPlaylist {
  const raw = attributes?.playParams?.globalId;
  const globalId = raw && /^pl\.[\w-]+$/.test(raw) ? raw : null;
  // Without either sign of a public one, a described playlist is private.
  const isPublic = attributes?.isPublic ?? (attributes && !globalId ? false : undefined);
  return { id, isPublic, globalId };
}

/**
 * Create a playlist in the user's library, with up to 100 songs.
 *
 * `isPublic` is in the example request of Apple's docs but not in its list of
 * attributes. It worked with a real account on 2026-12-29. Apple may stop
 * honoring it, so callers must cope with a playlist that has no `globalId`.
 */
export async function createLibraryPlaylist(
  userToken: string,
  input: { name: string; description: string; songIds: string[]; isPublic?: boolean },
): Promise<LibraryPlaylist> {
  let body: Page<PlaylistResource> | null;
  try {
    body = await request('/v1/me/library/playlists', {
      method: 'POST',
      userToken,
      body: {
        attributes: {
          name: input.name,
          description: input.description,
          ...(input.isPublic ? { isPublic: true } : {}),
        },
        relationships: { tracks: { data: trackRefs(input.songIds) } },
      },
    });
  } catch (err) {
    if (err instanceof AppleMusicError && (err.status === 0 || err.status >= 500)) {
      throw new AppleMusicUnconfirmedError(err.message, err.status);
    }
    throw err;
  }
  const made = body?.data?.[0];
  if (!made?.id) throw new AppleMusicUnconfirmedError('Apple Music sent no playlist id', 502);
  return toLibraryPlaylist(made);
}

/** Add up to 100 songs to the end of a playlist we made. */
export async function addSongsToPlaylist(
  userToken: string,
  playlistId: string,
  songIds: string[],
): Promise<void> {
  await request(`/v1/me/library/playlists/${encodeURIComponent(playlistId)}/tracks`, {
    method: 'POST',
    userToken,
    body: { data: trackRefs(songIds) },
  });
}

/** A playlist in the user's library, or null when it isn't there any more. */
export async function getLibraryPlaylist(
  userToken: string,
  playlistId: string,
): Promise<LibraryPlaylist | null> {
  const path = `/v1/me/library/playlists/${encodeURIComponent(playlistId)}`;
  const body = await request<Page<PlaylistResource>>(path, { userToken, quick: true });
  return body && toLibraryPlaylist(body.data?.[0] ?? { id: playlistId });
}

/** The link to a public playlist. It opens anywhere, the iPhone Music app included. */
export function publicPlaylistUrl(storefront: string, globalId: string): string {
  return `https://music.apple.com/${encodeURIComponent(storefront)}/playlist/${encodeURIComponent(globalId)}`;
}

/**
 * Opens a library playlist on the web. The iPhone Music app can't open one, so
 * the clients send people there to their library instead.
 */
export function libraryPlaylistUrl(playlistId: string): string {
  return `https://music.apple.com/library/playlist/${encodeURIComponent(playlistId)}`;
}
