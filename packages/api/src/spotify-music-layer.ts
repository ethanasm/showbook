/**
 * Phase 7 of setlist-intelligence — music-layer v2 helpers. Powers the
 * fan-loyalty ring, discovered-live rail, and save-discovered button on
 * the show-detail page.
 *
 * SI-12 decision: we do NOT cache the user's saved library in a local
 * table. Each show view calls Spotify's `/me/tracks/contains` on demand
 * — typical setlist size (15-25 songs) fits comfortably under the
 * 50-IDs-per-call ceiling. To avoid pounding Spotify on tab-flips, the
 * answers are cached in-process for 60s per (userId, trackId) tuple.
 *
 * The two public surfaces (`fanLoyaltyForShow`, `discoveredLiveForShow`)
 * walk the same path:
 *   1. Load the setlist's songs and look their titles up on Spotify
 *      (`spotify-track-resolver.ts`, cached in memory for 24 hours).
 *   2. Call `tracksContains` once for the set of resolved IDs.
 *   3. Return the rolled-up answer (ring + rail).
 *
 * Songs Spotify has no match for aren't counted in the totals. Nothing
 * Spotify returns is written to the database: its terms bar a lasting store.
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  performers,
  setlistSongAppearances,
  shows,
  songs,
  type Database,
} from '@showbook/db';
import {
  getHeadlinerId,
  normalizePerformerSetlistsMap,
  type ShowLike,
} from '@showbook/shared';
import { child } from '@showbook/observability';
import { ensureFreshUserToken } from './spotify-tokens';
import { tracksContains, saveTracksToLibrary, SpotifyError } from './spotify';
import {
  isTrackByArtist,
  lookupSpotifyTrack,
  lookupSpotifyTracks,
} from './spotify-track-resolver';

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

export interface SetlistSong {
  /** songs.id */
  songId: string;
  title: string;
  /** Release year, when known (from songs.firstKnownPerformance) for the rail. */
  year: number | null;
}

export interface ResolvedSetlistSong extends SetlistSong {
  spotifyTrackId: string;
}

interface ShowContext {
  show: typeof shows.$inferSelect;
  headlinerId: string;
  headlinerName: string;
}

async function loadShowContext(
  db: Database,
  userId: string,
  showId: string,
): Promise<ShowContext | null> {
  const show = await db.query.shows.findFirst({
    where: and(eq(shows.id, showId), eq(shows.userId, userId)),
    with: {
      showPerformers: { with: { performer: true } },
    },
  });
  if (!show) return null;
  const headlinerId = getHeadlinerId(show as ShowLike);
  if (!headlinerId) return null;
  const headliner = show.showPerformers.find(
    (sp) => sp.performer.id === headlinerId,
  );
  if (!headliner) return null;
  return {
    show: show as typeof shows.$inferSelect,
    headlinerId,
    headlinerName: headliner.performer.name,
  };
}

/**
 * Walk the show's actual setlist (per-performer map; falls back to the
 * legacy text[] when the new map is empty) and return the matching
 * `songs` rows.
 *
 * Two sources of titles:
 *   - `shows.setlists[headlinerId]` (new shape; populated by Phase 1+)
 *   - `shows.setlist` text[] (legacy; older imports)
 *
 * Title→song resolution is case-insensitive against the `songs` table
 * scoped to the show's headliner.
 */
async function loadActualSetlistSongs(
  db: Database,
  show: typeof shows.$inferSelect,
  headlinerId: string,
): Promise<SetlistSong[]> {
  const titles = new Set<string>();
  const setlistsMap = normalizePerformerSetlistsMap(show.setlists);
  const headlinerSetlist = setlistsMap[headlinerId];
  if (headlinerSetlist) {
    for (const section of headlinerSetlist.sections) {
      for (const song of section.songs) titles.add(song.title.toLowerCase());
    }
  }
  if (titles.size === 0 && Array.isArray(show.setlist)) {
    for (const title of show.setlist) {
      if (typeof title === 'string') titles.add(title.toLowerCase());
    }
  }
  if (titles.size === 0) return [];

  const lowered = Array.from(titles);
  const rows = await db
    .select({
      id: songs.id,
      title: songs.title,
      firstKnownPerformance: songs.firstKnownPerformance,
    })
    .from(songs)
    .where(
      and(
        eq(songs.performerId, headlinerId),
        // Match via the same case-folding rule that backs the
        // songs_performer_title_idx unique index. `inArray` against a
        // sql expression keeps the round-trip parameterised.
        inArray(sql`LOWER(${songs.title})`, lowered),
      ),
    );
  return rows.map((row) => ({
    songId: row.id,
    title: row.title,
    year: row.firstKnownPerformance
      ? new Date(row.firstKnownPerformance).getFullYear()
      : null,
  }));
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
// Public — fan loyalty
// ─────────────────────────────────────────────────────────────────────

export interface FanLoyaltyResult {
  /** True when the user has a connected, non-revoked Spotify token. */
  connected: boolean;
  /** True when we can't pin the setlist to Spotify (no resolved ids yet). */
  noData: boolean;
  /**
   * Resolved songs we could ask Spotify about. Equal to the denominator
   * on the ring. May be less than the played-track count when songs
   * lack a Spotify track id.
   */
  totalCount: number;
  /** Songs in the resolved set that were already in the user's library. */
  savedCount: number;
  /** Headliner name — display in the ring's label block. */
  artistName: string;
  /** Total played songs (denominator the user *sees* in the spec copy). */
  playedCount: number;
}

export async function fanLoyaltyForShow(opts: {
  db: Database;
  userId: string;
  showId: string;
}): Promise<FanLoyaltyResult> {
  const ctx = await loadShowContext(opts.db, opts.userId, opts.showId);
  if (!ctx) {
    return emptyLoyalty();
  }
  const setlistSongs = await loadActualSetlistSongs(opts.db, ctx.show, ctx.headlinerId);
  const playedCount = await countActualPlayed(opts.db, ctx.show, ctx.headlinerId);
  const accessToken = await ensureFreshUserToken(opts.userId);
  if (!accessToken) {
    return {
      connected: false,
      noData: false,
      totalCount: 0,
      savedCount: 0,
      artistName: ctx.headlinerName,
      playedCount,
    };
  }
  const resolved = await resolveOnSpotify(accessToken, ctx.headlinerName, setlistSongs);
  if (resolved.length === 0) {
    return {
      connected: true,
      noData: true,
      totalCount: 0,
      savedCount: 0,
      artistName: ctx.headlinerName,
      playedCount,
    };
  }
  const ids = resolved.map((r) => r.spotifyTrackId);
  const saved = await checkTracksSavedForUser(opts.userId, accessToken, ids);
  let savedCount = 0;
  for (const id of ids) if (saved.get(id)) savedCount += 1;
  log.info(
    {
      event: 'setlistIntel.fan_loyalty.computed',
      userId: opts.userId,
      showId: opts.showId,
      played: playedCount,
      resolved: resolved.length,
      saved: savedCount,
    },
    'Fan loyalty computed',
  );
  return {
    connected: true,
    noData: false,
    totalCount: resolved.length,
    savedCount,
    artistName: ctx.headlinerName,
    playedCount,
  };
}

function emptyLoyalty(): FanLoyaltyResult {
  return {
    connected: false,
    noData: true,
    totalCount: 0,
    savedCount: 0,
    artistName: '',
    playedCount: 0,
  };
}

async function countActualPlayed(
  _db: Database,
  show: typeof shows.$inferSelect,
  headlinerId: string,
): Promise<number> {
  const setlistsMap = normalizePerformerSetlistsMap(show.setlists);
  const headlinerSetlist = setlistsMap[headlinerId];
  if (headlinerSetlist) {
    let n = 0;
    for (const section of headlinerSetlist.sections) n += section.songs.length;
    return n;
  }
  return Array.isArray(show.setlist) ? show.setlist.length : 0;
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
  const ctx = await loadShowContext(opts.db, opts.userId, opts.showId);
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
 * the next fan-loyalty/discovered-live render reflects the new state.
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
  const [appearance] = await opts.db
    .select({ id: setlistSongAppearances.id })
    .from(setlistSongAppearances)
    .innerJoin(shows, eq(shows.id, setlistSongAppearances.showId))
    .where(
      and(
        eq(setlistSongAppearances.songId, opts.songId),
        eq(shows.userId, opts.userId),
      ),
    )
    .limit(1);
  if (!appearance) {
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

// ─────────────────────────────────────────────────────────────────────
// Public — priming stat
// ─────────────────────────────────────────────────────────────────────

export interface PrimingStatResult {
  /** Number of (user, performer) plays within 24h before the show. */
  prepCount: number | null;
  /** Number of (user, performer) plays within 24h after the show. */
  postCount: number | null;
}

/**
 * Read the priming counts populated by the nightly
 * `spotify/recently-played` job. Returns nulls when the job hasn't yet
 * filled the show (typical: <6h post-show).
 */
export async function primingStatForShow(opts: {
  db: Database;
  userId: string;
  showId: string;
}): Promise<PrimingStatResult> {
  const [row] = await opts.db
    .select({
      spotifyPrepTrackCount: shows.spotifyPrepTrackCount,
      spotifyPostTrackCount: shows.spotifyPostTrackCount,
    })
    .from(shows)
    .where(and(eq(shows.id, opts.showId), eq(shows.userId, opts.userId)))
    .limit(1);
  return {
    prepCount: row?.spotifyPrepTrackCount ?? null,
    postCount: row?.spotifyPostTrackCount ?? null,
  };
}
