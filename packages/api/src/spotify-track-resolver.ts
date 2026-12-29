/**
 * Title → Spotify track lookup, shared by every feature that needs a track
 * id: playlist export, the save button, the library surfaces and the
 * year-end playlist.
 *
 * Results live in process memory for 24 hours and are never written to the
 * database. Spotify's Developer Terms allow temporary caching but not a
 * lasting store of Spotify Content, so `songs` carries no Spotify data that
 * these features depend on.
 */

import { child } from '@showbook/observability';
import { searchTrack, SpotifyError, type SpotifyTrack } from './spotify';

const log = child({ component: 'api.spotify-track-resolver', provider: 'spotify' });

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;
const CONCURRENCY = 5;

interface CacheEntry {
  track: SpotifyTrack | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
/** Searches under way, so surfaces that load together share one request. */
const inFlight = new Map<string, Promise<SpotifyTrack | null>>();

function cacheKey(artist: string, title: string): string {
  return `${artist.trim().toLowerCase()}|${title.trim().toLowerCase()}`;
}

/** Test-only: clears the in-memory cache between cases. */
export function __resetTrackResolveCacheForTests(): void {
  cache.clear();
  inFlight.clear();
}

export interface TrackLookup {
  track: SpotifyTrack | null;
  /** True when the answer came from memory. */
  cached: boolean;
}

/**
 * Resolve one title. A miss is cached like a hit. A thrown Spotify error
 * propagates and is not cached, so the next caller retries.
 */
export async function lookupSpotifyTrack(
  accessToken: string,
  artist: string,
  title: string,
): Promise<TrackLookup> {
  const key = cacheKey(artist, title);
  const entry = cache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return { track: entry.track, cached: true };
  }
  const shared = inFlight.get(key);
  if (shared) {
    try {
      return { track: await shared, cached: false };
    } catch (err) {
      // The search ran on another user's token. If that token was refused,
      // this caller's may still be good.
      if (!(err instanceof SpotifyError && err.status === 401)) throw err;
    }
  }
  let pending = inFlight.get(key);
  if (!pending) {
    pending = searchTrack(accessToken, artist, title)
      .then((track) => {
        cache.delete(key);
        cache.set(key, { track, expiresAt: Date.now() + TTL_MS });
        if (cache.size > MAX_ENTRIES) {
          // A Map iterates in insertion order, so the first key is the oldest.
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        return track;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return { track: await pending, cached: false };
}

function normalizeArtist(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Spotify's search is fuzzy and can rank a cover by someone else first.
 * Saving or counting that track would be wrong, so callers that act on a
 * single song check the artist.
 */
export function isTrackByArtist(track: SpotifyTrack, artist: string): boolean {
  const wanted = normalizeArtist(artist);
  return wanted.length > 0 && track.artists.some((a) => normalizeArtist(a) === wanted);
}

/**
 * Resolve many titles by one artist, a few at a time. `found` is keyed by
 * lower-cased title and leaves out titles that miss or match another
 * artist's track. `incomplete` means Spotify failed on some of them, so a
 * missing title may still exist. A 401 or 429 stops the batch.
 */
export async function lookupSpotifyTracks(
  accessToken: string,
  artist: string,
  titles: readonly string[],
): Promise<{ found: Map<string, SpotifyTrack>; incomplete: boolean }> {
  const queue = [...new Set(titles.map((t) => t.trim().toLowerCase()))].filter(Boolean);
  const found = new Map<string, SpotifyTrack>();
  let failures = 0;
  let firstError: unknown;
  let stopped = false;

  const worker = async (): Promise<void> => {
    while (!stopped) {
      const title = queue.shift();
      if (title === undefined) return;
      try {
        const { track } = await lookupSpotifyTrack(accessToken, artist, title);
        if (track && isTrackByArtist(track, artist)) found.set(title, track);
      } catch (err) {
        failures += 1;
        firstError ??= err;
        if (err instanceof SpotifyError && (err.status === 429 || err.status === 401)) {
          stopped = true;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  if (failures > 0) {
    log.warn(
      {
        event: 'spotify.track_resolve.batch_incomplete',
        err: firstError,
        failures,
        requested: titles.length,
        found: found.size,
      },
      'Some Spotify track lookups failed',
    );
  }
  return { found, incomplete: failures > 0 };
}
