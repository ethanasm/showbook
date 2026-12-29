/**
 * Phase 3 of setlist-intelligence — Spotify hype/heard playlist
 * orchestration: turns a (predicted or actual) setlist into a real,
 * idempotent Spotify playlist row. The setlist side is shared with Apple
 * Music and lives in `playlist-source.ts`.
 *
 * Public surface:
 *   - `createHypePlaylist({ userId, showId })` — pre-show, uses
 *     predicted setlist
 *   - `createHeardPlaylist({ userId, showId })` — post-show, uses
 *     actual setlist
 *   - `getExistingPlaylist({ userId, showId, kind })` — idempotency
 *     check (also used by the UI when the row already exists)
 *   - `resolveTrackUris` — exported for unit tests
 *
 * Caching: the per-(artist, title) lookup is 24h in-memory, in
 * `spotify-track-resolver.ts`. It is never persisted: Spotify's terms bar
 * a lasting store of its catalog data.
 *
 * Ordering: tracks are appended to the playlist in the same order as
 * the source setlist (openers → core → closers → encore). Spotify
 * supports a `position` param on the add-tracks endpoint, used for
 * multi-batch (>100 tracks).
 */

import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child, withTrace } from '@showbook/observability';
import { db, showSpotifyPlaylists, userSpotifyTokens } from '@showbook/db';
import { ensureFreshUserToken } from './spotify-tokens';
import {
  addTracksToPlaylist,
  createPlaylist,
  diffScopes,
  HYPE_PLAYLIST_SCOPES,
  SpotifyError,
  type SpotifyTrack,
} from './spotify';
import { lookupSpotifyTrack } from './spotify-track-resolver';
import {
  buildPlaylistDescription,
  buildPlaylistName,
  loadHeardSource,
  loadHypeSource,
  loadPlaylistShow,
  resolveDefaultPerformerId,
  type PlaylistKind,
  type PlaylistMetadata,
  type SetlistTrack,
} from './playlist-source';

export {
  buildPlaylistDescription,
  buildPlaylistName,
  type PlaylistKind,
  type PlaylistMetadata,
  type SetlistTrack,
} from './playlist-source';

const log = child({ component: 'api.spotify-playlist', provider: 'spotify' });

export interface PlaylistResolution {
  uris: string[];
  durationMs: number;
  resolved: number;
  requested: number;
  missing: string[];
  hits: number;
  misses: number;
}

export interface CreatePlaylistResult {
  playlistId: string;
  spotifyUrl: string;
  trackCount: number;
  durationMs: number;
  requested: number;
  missing: string[];
  reused: boolean;
  /** Track-resolution cache telemetry — only present on a fresh create.
   *  Carried back so the router's `spotify.playlist.*_created` event (the
   *  single catalogued success log) can include them. */
  cacheHits?: number;
  cacheMisses?: number;
}

// ─────────────────────────────────────────────────────────────────────
// Track URI resolution (with 24h in-memory cache)
// ─────────────────────────────────────────────────────────────────────

/**
 * Turn `tracks` (in setlist order) into a parallel array of Spotify
 * URIs, dropping nulls but recording missing titles. Resolves in
 * source order so the cache hit-rate is high for batches of similar
 * setlists and so the eventual playlist mirrors the source ordering
 * exactly (openers first, encore last).
 */
export async function resolveTrackUris(
  accessToken: string,
  artist: string,
  tracks: SetlistTrack[],
): Promise<PlaylistResolution> {
  const uris: string[] = [];
  const missing: string[] = [];
  let durationMs = 0;
  let hits = 0;
  let misses = 0;

  for (const track of tracks) {
    let match: SpotifyTrack | null;
    let cached: boolean;
    try {
      ({ track: match, cached } = await lookupSpotifyTrack(
        accessToken,
        artist,
        track.title,
      ));
    } catch (err) {
      log.error(
        { err, event: 'spotify.track_resolve.failed', title: track.title },
        'Spotify track search failed',
      );
      missing.push(track.title);
      continue;
    }
    if (match) {
      uris.push(match.uri);
      durationMs += match.durationMs;
    } else {
      missing.push(track.title);
    }
    // Cache telemetry: a hit is a track served from memory; anything that
    // needed Spotify, and a remembered "not on Spotify", is a miss.
    if (cached && match) hits += 1;
    else misses += 1;
    log.debug(
      {
        event: cached ? 'spotify.track_resolve.hit' : 'spotify.track_resolve.miss',
        source: cached ? 'memory_cache' : 'spotify_search',
        title: track.title,
        found: !!match,
      },
      'Track resolved',
    );
  }

  return {
    uris,
    durationMs,
    resolved: uris.length,
    requested: tracks.length,
    missing,
    hits,
    misses,
  };
}

// ─────────────────────────────────────────────────────────────────────
// Existing-playlist lookup (idempotency)
// ─────────────────────────────────────────────────────────────────────

export async function getExistingPlaylist(opts: {
  userId: string;
  showId: string;
  kind: PlaylistKind;
  /**
   * Festival shows hold one playlist per (user, performer); concerts
   * resolve to the headliner. When omitted the lookup falls back to
   * the show's headliner so legacy callers that pre-date the festival
   * per-performer split keep their behavior.
   */
  performerId?: string;
}): Promise<{
  playlistId: string;
  spotifyUrl: string;
  trackCount: number;
  durationMs: number;
} | null> {
  const performerId =
    opts.performerId ?? (await resolveDefaultPerformerId(opts.userId, opts.showId));
  if (!performerId) return null;
  const [row] = await db
    .select({
      playlistId: showSpotifyPlaylists.playlistId,
      spotifyUrl: showSpotifyPlaylists.spotifyUrl,
      trackCount: showSpotifyPlaylists.trackCount,
      durationMs: showSpotifyPlaylists.durationMs,
    })
    .from(showSpotifyPlaylists)
    .where(
      and(
        eq(showSpotifyPlaylists.userId, opts.userId),
        eq(showSpotifyPlaylists.showId, opts.showId),
        eq(showSpotifyPlaylists.kind, opts.kind),
        eq(showSpotifyPlaylists.performerId, performerId),
      ),
    )
    .limit(1);
  return row ?? null;
}

// ─────────────────────────────────────────────────────────────────────
// Scope verification
// ─────────────────────────────────────────────────────────────────────

async function getStoredScope(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ scope: userSpotifyTokens.scope })
    .from(userSpotifyTokens)
    .where(eq(userSpotifyTokens.userId, userId))
    .limit(1);
  return row?.scope ?? null;
}

/**
 * Confirm the persisted token grants the scopes the playlist mutations
 * require. Returns the missing scope set when probing fails. Callers
 * surface this as a re-connect prompt and emit
 * `spotify.scopes.missing`.
 */
export async function probePlaylistScopes(
  userId: string,
): Promise<{ missing: string[]; granted: string[] }> {
  const scope = await getStoredScope(userId);
  return diffScopes(scope, HYPE_PLAYLIST_SCOPES);
}

// ─────────────────────────────────────────────────────────────────────
// Public — create playlists
// ─────────────────────────────────────────────────────────────────────

export interface CreateHypeInput {
  userId: string;
  showId: string;
  /** Festival lineup picker — when set, the prediction + playlist are
   *  scoped to this performer instead of the show's headliner. Must
   *  match a `show_performers` row for the show. */
  performerId?: string;
}

/**
 * Pre-show hype playlist. Loads the predicted setlist, resolves each
 * song to a Spotify URI, creates a private playlist with the
 * Showbook-branded name, and adds tracks in 100-URI batches in the
 * predicted set order.
 *
 * Idempotent: a second call with the same `(showId, userId, performerId)`
 * returns the previously created playlist without re-mutating Spotify
 * state.
 */
export async function createHypePlaylist(
  input: CreateHypeInput,
): Promise<CreatePlaylistResult> {
  return withTrace(
    'spotify.createHypePlaylist',
    () => createHypePlaylistInner(input),
    {
      userId: input.userId,
      metadata: { showId: input.showId, performerId: input.performerId ?? null },
    },
  );
}

async function createHypePlaylistInner(
  input: CreateHypeInput,
): Promise<CreatePlaylistResult> {
  const ctx = await loadPlaylistShow(
    db,
    input.userId,
    input.showId,
    'hype',
    input.performerId,
  );

  // Idempotency short-circuit. Scoped to the resolved performer so the
  // festival chip rail can hold one playlist per lineup artist.
  const existing = await getExistingPlaylist({
    userId: input.userId,
    showId: input.showId,
    kind: 'hype',
    performerId: ctx.performerId,
  });
  if (existing) {
    // The router logs the catalogued `spotify.playlist.hype_reused` event
    // for this short-circuit — no duplicate success log here.
    return { ...existing, requested: existing.trackCount, missing: [], reused: true };
  }

  const { tracks, meta } = await loadHypeSource(ctx);
  return executePlaylistCreate({
    userId: input.userId,
    showId: input.showId,
    performerId: ctx.performerId,
    kind: 'hype',
    tracks,
    meta,
  });
}

export interface CreateHeardInput {
  userId: string;
  showId: string;
  /** Festival lineup picker — when set, the playlist is built from
   *  this performer's slot in `shows.setlists`. Must match a
   *  `show_performers` row for the show. */
  performerId?: string;
}

/**
 * Post-show "I Heard" playlist. Same shape as `createHypePlaylist`
 * but sourced from the actual recorded setlist (per-performer
 * `shows.setlists` map; falls back to the legacy `shows.setlist`
 * array — that fallback only applies to the headliner because the
 * column itself is a single setlist).
 */
export async function createHeardPlaylist(
  input: CreateHeardInput,
): Promise<CreatePlaylistResult> {
  return withTrace(
    'spotify.createHeardPlaylist',
    () => createHeardPlaylistInner(input),
    {
      userId: input.userId,
      metadata: { showId: input.showId, performerId: input.performerId ?? null },
    },
  );
}

async function createHeardPlaylistInner(
  input: CreateHeardInput,
): Promise<CreatePlaylistResult> {
  const ctx = await loadPlaylistShow(
    db,
    input.userId,
    input.showId,
    'heard',
    input.performerId,
  );

  const existing = await getExistingPlaylist({
    userId: input.userId,
    showId: input.showId,
    kind: 'heard',
    performerId: ctx.performerId,
  });
  if (existing) {
    // The router logs the catalogued `spotify.playlist.heard_reused` event
    // for this short-circuit — no duplicate success log here.
    return { ...existing, requested: existing.trackCount, missing: [], reused: true };
  }

  const { tracks, meta } = loadHeardSource(ctx);
  return executePlaylistCreate({
    userId: input.userId,
    showId: input.showId,
    performerId: ctx.performerId,
    kind: 'heard',
    tracks,
    meta,
  });
}

// ─────────────────────────────────────────────────────────────────────
// Shared executor — used by both create paths after the source-of-truth
// setlist has been resolved.
// ─────────────────────────────────────────────────────────────────────

interface ExecuteInput {
  userId: string;
  showId: string;
  performerId: string;
  kind: PlaylistKind;
  tracks: SetlistTrack[];
  meta: PlaylistMetadata;
}

async function executePlaylistCreate(
  input: ExecuteInput,
): Promise<CreatePlaylistResult> {
  const accessToken = await ensureFreshUserToken(input.userId);
  if (!accessToken) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'spotify_not_connected',
    });
  }

  const scopeCheck = await probePlaylistScopes(input.userId);
  if (scopeCheck.missing.length > 0) {
    log.warn(
      {
        event: 'spotify.scopes.missing',
        userId: input.userId,
        missing: scopeCheck.missing,
      },
      'Spotify connection missing required scopes',
    );
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: `spotify_scopes_missing:${scopeCheck.missing.join(',')}`,
    });
  }

  // Resolve titles → URIs.
  let resolution: PlaylistResolution;
  try {
    resolution = await resolveTrackUris(
      accessToken,
      input.meta.artistName,
      input.tracks,
    );
  } catch (err) {
    log.error(
      {
        err,
        event: `spotify.${input.kind}_playlist.failed`,
        stage: 'resolve',
        userId: input.userId,
        showId: input.showId,
      },
      'Track resolution failed',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'track_resolve_failed',
    });
  }

  if (resolution.uris.length === 0) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'no_tracks_resolved',
    });
  }

  const name = buildPlaylistName(input.kind, input.meta);
  const description = buildPlaylistDescription(input.kind, input.meta);

  let playlist;
  try {
    playlist = await createPlaylist(accessToken, {
      name,
      description,
      isPublic: false,
    });
  } catch (err) {
    log.error(
      {
        err,
        event: `spotify.${input.kind}_playlist.failed`,
        stage: 'create',
        userId: input.userId,
        showId: input.showId,
      },
      'Spotify playlist create failed',
    );
    if (err instanceof SpotifyError) {
      throw new TRPCError({
        code: err.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_SERVER_ERROR',
        message: `spotify_create_failed:${err.status}`,
      });
    }
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'spotify_create_failed',
    });
  }

  // Add tracks in 100-URI batches.
  try {
    for (let offset = 0; offset < resolution.uris.length; offset += 100) {
      const batch = resolution.uris.slice(offset, offset + 100);
      await addTracksToPlaylist(
        accessToken,
        playlist.id,
        batch,
        // First batch has no position so Spotify appends; subsequent
        // batches pin to the end via the running offset.
        offset === 0 ? undefined : offset,
      );
    }
  } catch (err) {
    log.error(
      {
        err,
        event: `spotify.${input.kind}_playlist.failed`,
        stage: 'add_tracks',
        userId: input.userId,
        showId: input.showId,
        playlistId: playlist.id,
      },
      'Spotify add-tracks failed',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'spotify_add_tracks_failed',
    });
  }

  // Persist the show_spotify_playlists row. ON CONFLICT keeps the
  // first-write authoritative if two requests race; the loser returns
  // the winner's record on the next idempotency check.
  await db
    .insert(showSpotifyPlaylists)
    .values({
      showId: input.showId,
      userId: input.userId,
      performerId: input.performerId,
      kind: input.kind,
      playlistId: playlist.id,
      spotifyUrl: playlist.spotifyUrl,
      trackCount: resolution.uris.length,
      durationMs: resolution.durationMs,
    })
    .onConflictDoNothing();

  // Success is logged once, by the router's catalogued
  // `spotify.playlist.{hype,heard}_created` event — the cache telemetry is
  // returned on the result so that event can carry it.
  return {
    playlistId: playlist.id,
    spotifyUrl: playlist.spotifyUrl,
    trackCount: resolution.uris.length,
    durationMs: resolution.durationMs,
    requested: resolution.requested,
    missing: resolution.missing,
    reused: false,
    cacheHits: resolution.hits,
    cacheMisses: resolution.misses,
  };
}

