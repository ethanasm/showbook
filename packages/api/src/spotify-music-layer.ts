/**
 * Songs heard live on Spotify: the discovered-live rail and its save button
 * on the show-detail page.
 *
 * The user's saved library is never stored. Each view asks Spotify's
 * `/me/tracks/contains`, cached in memory for 60s per (userId, trackId).
 * Nothing Spotify returns is written to the database, and nothing is counted
 * or scored: its terms bar both (`docs/specs/spotify-policy.md`).
 */

import { eq } from 'drizzle-orm';
import { performers, songs, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { ensureFreshUserToken } from './spotify-tokens';
import { tracksContains, saveTracksToLibrary, SpotifyError } from './spotify';
import {
  isTrackByArtist,
  lookupSpotifyTrack,
  lookupSpotifyTracks,
} from './spotify-track-resolver';

import {
  hasHeardSong,
  loadActualSetlistSongs,
  loadAttendedShow,
  type SetlistSong,
} from './attended-setlist';

export type { SetlistSong } from './attended-setlist';

const log = child({ component: 'api.spotify-music-layer', provider: 'spotify' });

const SAVED_CACHE_TTL_MS = 60_000;

interface SavedCacheEntry {
  saved: boolean;
  expiresAt: number;
}

const savedCache = new Map<string, SavedCacheEntry>();

function cacheKey(userId: string, trackId: string): string {
  return `${userId}|${trackId}`;
}

/** Test-only — clears the in-memory cache between cases. */
export function __resetSavedCacheForTests(): void {
  savedCache.clear();
}

interface PartitionedIds {
  cached: Map<string, boolean>;
  toFetch: string[];
}

function partitionByCache(userId: string, trackIds: string[]): PartitionedIds {
  const now = Date.now();
  const cached = new Map<string, boolean>();
  const toFetch: string[] = [];
  for (const id of trackIds) {
    const entry = savedCache.get(cacheKey(userId, id));
    if (entry && entry.expiresAt > now) {
      cached.set(id, entry.saved);
    } else {
      toFetch.push(id);
    }
  }
  return { cached, toFetch };
}

function writeCache(userId: string, trackIds: string[], results: boolean[]): void {
  const expiresAt = Date.now() + SAVED_CACHE_TTL_MS;
  for (let i = 0; i < trackIds.length; i++) {
    savedCache.set(cacheKey(userId, trackIds[i]!), {
      saved: results[i] === true,
      expiresAt,
    });
  }
}

/**
 * Resolve the saved/not-saved status for a set of Spotify track ids,
 * using the 60s per-(user, track) cache to absorb repeat calls. Empty
 * input short-circuits without an HTTP hop.
 *
 * Returns a Map keyed by trackId. Track ids that Spotify drops on
 * the floor (rare — usually means the id is malformed) get a `false`
 * fallback so the caller treats them as "not saved" rather than
 * blowing up.
 */
export async function checkTracksSavedForUser(
  userId: string,
  accessToken: string,
  trackIds: string[],
): Promise<Map<string, boolean>> {
  if (trackIds.length === 0) return new Map();
  const { cached, toFetch } = partitionByCache(userId, trackIds);
  let fetchedResults: boolean[] = [];
  if (toFetch.length > 0) {
    fetchedResults = await tracksContains(accessToken, toFetch);
    writeCache(userId, toFetch, fetchedResults);
  }
  const out = new Map<string, boolean>(cached);
  for (let i = 0; i < toFetch.length; i++) {
    out.set(toFetch[i]!, fetchedResults[i] === true);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────
// Setlist resolution — load the songs we can answer about
// ─────────────────────────────────────────────────────────────────────

export interface ResolvedSetlistSong extends SetlistSong {
  spotifyTrackId: string;
}

/**
 * Keep the songs Spotify has a track for, with its id attached. Throws when
 * Spotify failed on some of them: a count or list built from the rest would
 * be wrong, and what was found stays cached for the retry.
 */
async function resolveOnSpotify(
  accessToken: string,
  artistName: string,
  setlistSongs: SetlistSong[],
): Promise<ResolvedSetlistSong[]> {
  const { found: tracks, incomplete } = await lookupSpotifyTracks(
    accessToken,
    artistName,
    setlistSongs.map((s) => s.title),
  );
  if (incomplete) throw new Error('Spotify track lookup incomplete');
  return setlistSongs.flatMap((song) => {
    const track = tracks.get(song.title.trim().toLowerCase());
    return track ? [{ ...song, spotifyTrackId: track.id }] : [];
  });
}

// ─────────────────────────────────────────────────────────────────────
// Public — discovered-live rail
// ─────────────────────────────────────────────────────────────────────

export interface DiscoveredTrack {
  songId: string;
  title: string;
  artistName: string;
  year: number | null;
  spotifyTrackId: string;
  saved: boolean;
}

export interface DiscoveredLiveResult {
  connected: boolean;
  /** True when no setlist songs resolved to Spotify ids. */
  noData: boolean;
  tracks: DiscoveredTrack[];
}

export async function discoveredLiveForShow(opts: {
  db: Database;
  userId: string;
  showId: string;
}): Promise<DiscoveredLiveResult> {
  const ctx = await loadAttendedShow(opts.db, opts.userId, opts.showId);
  if (!ctx) {
    return { connected: false, noData: true, tracks: [] };
  }
  const accessToken = await ensureFreshUserToken(opts.userId);
  if (!accessToken) {
    return { connected: false, noData: false, tracks: [] };
  }
  const setlistSongs = await loadActualSetlistSongs(opts.db, ctx.show, ctx.headlinerId);
  const resolved = await resolveOnSpotify(accessToken, ctx.headlinerName, setlistSongs);
  if (resolved.length === 0) {
    return { connected: true, noData: true, tracks: [] };
  }
  const saved = await checkTracksSavedForUser(
    opts.userId,
    accessToken,
    resolved.map((r) => r.spotifyTrackId),
  );

  const tracks: DiscoveredTrack[] = resolved.map((r) => ({
    ...r,
    artistName: ctx.headlinerName,
    saved: saved.get(r.spotifyTrackId) === true,
  }));

  return { connected: true, noData: false, tracks };
}

// ─────────────────────────────────────────────────────────────────────
// Public — save discovered song
// ─────────────────────────────────────────────────────────────────────

export interface SaveDiscoveredResult {
  ok: boolean;
  /** Why the save failed when `ok` is false. */
  reason?:
    | 'not_connected'
    | 'no_spotify_id'
    | 'spotify_error'
    | 'not_in_user_history';
}

/**
 * Save a single song (by Showbook songs.id) to the user's Spotify
 * library. The mutation invalidates the per-(user, trackId) cache so
 * the next discovered-live render reflects the new state.
 *
 * Ownership gate: the songId must appear in `setlist_song_appearances`
 * for at least one show the caller owns. The discovered-live rail only
 * surfaces songs the user has heard live; without this gate the
 * mutation accepts any global catalog `songs.id` and writes it to the
 * caller's Spotify library, bypassing the rail's authorization model.
 */
export async function saveDiscoveredSong(opts: {
  db: Database;
  userId: string;
  songId: string;
}): Promise<SaveDiscoveredResult> {
  // Verify the user has actually heard this song live in one of their
  // shows. Cheap indexed lookup on `appearances_song_date_idx` →
  // `shows.user_id`.
  if (!(await hasHeardSong(opts.db, opts.userId, opts.songId))) {
    log.warn(
      {
        event: 'setlistIntel.save_discovered.not_in_user_history',
        userId: opts.userId,
        songId: opts.songId,
      },
      'save_discovered rejected — song does not appear in any of the caller\'s attended setlists',
    );
    return { ok: false, reason: 'not_in_user_history' };
  }
  const accessToken = await ensureFreshUserToken(opts.userId);
  if (!accessToken) {
    return { ok: false, reason: 'not_connected' };
  }
  const [row] = await opts.db
    .select({ title: songs.title, artistName: performers.name })
    .from(songs)
    .innerJoin(performers, eq(performers.id, songs.performerId))
    .where(eq(songs.id, opts.songId))
    .limit(1);
  if (!row) return { ok: false, reason: 'no_spotify_id' };
  let trackId: string;
  try {
    const { track } = await lookupSpotifyTrack(accessToken, row.artistName, row.title);
    if (!track || !isTrackByArtist(track, row.artistName)) {
      return { ok: false, reason: 'no_spotify_id' };
    }
    trackId = track.id;
    await saveTracksToLibrary(accessToken, [trackId]);
  } catch (err) {
    log.error(
      {
        event: 'setlistIntel.save_discovered.failed',
        err,
        userId: opts.userId,
        songId: opts.songId,
      },
      'Save-discovered failed',
    );
    if (err instanceof SpotifyError) {
      return { ok: false, reason: 'spotify_error' };
    }
    throw err;
  }
  // Optimistic cache patch so the next render reflects the new state
  // without waiting for the 60s TTL.
  savedCache.set(cacheKey(opts.userId, trackId), {
    saved: true,
    expiresAt: Date.now() + SAVED_CACHE_TTL_MS,
  });
  log.info(
    {
      event: 'setlistIntel.save_discovered.ok',
      userId: opts.userId,
      songId: opts.songId,
    },
    'Save-discovered succeeded',
  );
  return { ok: true };
}
