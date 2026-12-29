/**
 * Hype and heard playlists on Apple Music. `playlist-source.ts` decides what
 * goes in; this makes it in the user's library and remembers it, so asking
 * again opens the same playlist.
 */

import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child, withTrace } from '@showbook/observability';
import { db, showAppleMusicPlaylists } from '@showbook/db';
import {
  createLibraryPlaylist,
  libraryPlaylistUrl,
  type AppleMusicSong,
} from './apple-music';
import { lookupAppleMusicSongs } from './apple-music-song-resolver';
import { withAppleMusic } from './apple-music-tokens';
import {
  buildPlaylistDescription,
  buildPlaylistName,
  loadHeardSource,
  loadHypeSource,
  loadPlaylistShow,
  resolveDefaultPerformerId,
  type PlaylistKind,
} from './playlist-source';

const log = child({ component: 'api.apple-music-playlist', provider: 'apple_music' });

export interface AppleMusicPlaylist {
  playlistId: string;
  url: string;
  trackCount: number;
  durationMs: number;
}

export interface CreateAppleMusicPlaylistResult extends AppleMusicPlaylist {
  requested: number;
  missing: string[];
  reused: boolean;
}

interface PlaylistInput {
  userId: string;
  showId: string;
  kind: PlaylistKind;
  /** Defaults to the headliner; a festival has one playlist per artist. */
  performerId?: string;
}

export async function getExistingAppleMusicPlaylist(
  input: PlaylistInput,
): Promise<AppleMusicPlaylist | null> {
  const performerId =
    input.performerId ?? (await resolveDefaultPerformerId(input.userId, input.showId));
  if (!performerId) return null;
  const [row] = await db
    .select({
      playlistId: showAppleMusicPlaylists.playlistId,
      trackCount: showAppleMusicPlaylists.trackCount,
      durationMs: showAppleMusicPlaylists.durationMs,
    })
    .from(showAppleMusicPlaylists)
    .where(
      and(
        eq(showAppleMusicPlaylists.userId, input.userId),
        eq(showAppleMusicPlaylists.showId, input.showId),
        eq(showAppleMusicPlaylists.kind, input.kind),
        eq(showAppleMusicPlaylists.performerId, performerId),
      ),
    )
    .limit(1);
  return row ? { ...row, url: libraryPlaylistUrl(row.playlistId) } : null;
}

export async function createAppleMusicPlaylist(
  input: PlaylistInput,
): Promise<CreateAppleMusicPlaylistResult> {
  return withTrace('appleMusic.createPlaylist', () => create(input), {
    userId: input.userId,
    metadata: {
      showId: input.showId,
      performerId: input.performerId ?? null,
      kind: input.kind,
    },
  });
}

async function create(input: PlaylistInput): Promise<CreateAppleMusicPlaylistResult> {
  const startedAt = Date.now();
  const { userId, showId, kind } = input;
  const show = await loadPlaylistShow(db, userId, showId, kind, input.performerId);
  const { performerId } = show;

  const existing = await getExistingAppleMusicPlaylist({ ...input, performerId });
  if (existing) {
    log.info(
      { event: `apple_music.playlist.${kind}_reused`, userId, showId, performerId },
      'Apple Music playlist reused',
    );
    return { ...existing, requested: existing.trackCount, missing: [], reused: true };
  }

  const { tracks, meta } =
    kind === 'hype' ? await loadHypeSource(show) : loadHeardSource(show);
  const titles = tracks.map((t) => t.title);

  const { songs, playlistId } = await withAppleMusic(userId, async (session) => {
    const found = await lookupAppleMusicSongs(session.storefront, meta.artistName, titles);
    const matched = found.filter((s): s is AppleMusicSong => s !== null);
    if (matched.length === 0) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'no_tracks_resolved' });
    }
    return {
      songs: found,
      playlistId: await createLibraryPlaylist(session.userToken, {
        name: buildPlaylistName(kind, meta),
        description: buildPlaylistDescription(kind, meta),
        songIds: matched.map((s) => s.id),
      }),
    };
  });

  const trackCount = songs.filter(Boolean).length;
  const durationMs = songs.reduce((sum, s) => sum + (s?.durationMs ?? 0), 0);
  // If two requests raced, the first row stays and the next tap opens it.
  await db
    .insert(showAppleMusicPlaylists)
    .values({ showId, userId, performerId, kind, playlistId, trackCount, durationMs })
    .onConflictDoNothing();
  const missing = titles.filter((_, i) => !songs[i]);
  log.info(
    {
      event: `apple_music.playlist.${kind}_created`,
      userId,
      showId,
      performerId,
      trackCount,
      requested: titles.length,
      missingCount: missing.length,
      durationMs: Date.now() - startedAt,
    },
    'Apple Music playlist created',
  );
  return {
    playlistId,
    url: libraryPlaylistUrl(playlistId),
    trackCount,
    durationMs,
    requested: titles.length,
    missing,
    reused: false,
  };
}
