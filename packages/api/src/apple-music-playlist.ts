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
  addSongsToPlaylist,
  createLibraryPlaylist,
  libraryPlaylistExists,
  libraryPlaylistUrl,
  AppleMusicUnconfirmedError,
  TRACKS_PER_REQUEST,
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
  /** The mobile outbox is sending this again; nobody just asked for it. */
  replay?: boolean;
  userId: string;
  showId: string;
  kind: PlaylistKind;
  /** Defaults to the headliner; a festival has one playlist per artist. */
  performerId?: string;
}

/** A new playlist can take Apple a while to list. */
const SETTLE_MS = 60 * 60_000;
const SEEN_TTL_MS = 10 * 60_000;
/** Playlists Apple confirmed lately, as `userId|playlistId`. */
const seen = new Map<string, number>();

/**
 * False when Apple says the playlist isn't in the connected library: the user
 * deleted it, or connected another Apple account. Any other answer counts as
 * still there.
 */
async function stillThere(
  userId: string,
  row: { playlistId: string; createdAt: Date },
): Promise<boolean> {
  const now = Date.now();
  if (now - row.createdAt.getTime() < SETTLE_MS) return true;
  for (const [key, until] of seen) if (until <= now) seen.delete(key);
  const key = `${userId}|${row.playlistId}`;
  if (seen.has(key)) return true;
  try {
    const exists = await withAppleMusic(userId, (session) =>
      libraryPlaylistExists(session.userToken, row.playlistId),
    );
    if (!exists) return false;
  } catch {
    // Not connected, or Apple is down. `withAppleMusic` logged the latter.
  }
  seen.set(key, now + SEEN_TTL_MS);
  return true;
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
      createdAt: showAppleMusicPlaylists.createdAt,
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
  if (!row) return null;
  const { createdAt, ...playlist } = row;
  if (!(await stillThere(input.userId, { playlistId: row.playlistId, createdAt }))) {
    await db
      .delete(showAppleMusicPlaylists)
      .where(
        and(
          eq(showAppleMusicPlaylists.userId, input.userId),
          eq(showAppleMusicPlaylists.playlistId, row.playlistId),
        ),
      );
    return null;
  }
  return { ...playlist, url: libraryPlaylistUrl(row.playlistId) };
}

/**
 * Requests Apple may have carried out without us knowing the result, by the
 * same key as `underWay`. The user hears about it once; if the phone missed
 * that answer its outbox sends the request again, and must not make a second.
 */
const unsettled = new Map<string, number>();
const UNSETTLED_TTL_MS = 7 * 24 * 60 * 60_000;

function isUnsettled(key: string): boolean {
  const oldest = Date.now() - UNSETTLED_TTL_MS;
  for (const [k, at] of unsettled) if (at < oldest) unsettled.delete(k);
  return unsettled.has(key);
}

export function __resetAppleMusicPlaylistsForTests(): void {
  seen.clear();
  unsettled.clear();
}

const requestKey = (input: PlaylistInput, performerId: string | null | undefined) =>
  [input.userId, input.showId, input.kind, performerId].join('|');

/** Requests under way, so two taps make one playlist. */
const underWay = new Map<string, Promise<CreateAppleMusicPlaylistResult>>();

export async function createAppleMusicPlaylist(
  input: PlaylistInput,
): Promise<CreateAppleMusicPlaylistResult> {
  const performerId =
    input.performerId ?? (await resolveDefaultPerformerId(input.userId, input.showId));
  const key = requestKey(input, performerId);
  const running = underWay.get(key);
  if (running) return running;
  const made = createTraced(input).finally(() => underWay.delete(key));
  underWay.set(key, made);
  return made;
}

function createTraced(input: PlaylistInput): Promise<CreateAppleMusicPlaylistResult> {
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

  const key = requestKey(input, performerId);
  if (input.replay && isUnsettled(key)) {
    throw new TRPCError({ code: 'CONFLICT', message: 'apple_music_unconfirmed' });
  }

  const { tracks, meta } =
    kind === 'hype' ? await loadHypeSource(show) : loadHeardSource(show);
  const titles = tracks.map((t) => t.title);

  const { songs, playlistId, trackCount, durationMs } = await withAppleMusic(
    userId,
    async (session) => {
      const found = await lookupAppleMusicSongs(session.storefront, meta.artistName, titles);
      const matched = found.filter((s): s is AppleMusicSong => s !== null);
      if (matched.length === 0) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'no_tracks_resolved' });
      }
      const first = matched.slice(0, TRACKS_PER_REQUEST);
      unsettled.set(key, Date.now());
      const id = await createLibraryPlaylist(session.userToken, {
        name: buildPlaylistName(kind, meta),
        description: buildPlaylistDescription(kind, meta),
        songIds: first.map((s) => s.id),
      }).catch((err: unknown) => {
        if (!(err instanceof AppleMusicUnconfirmedError)) unsettled.delete(key);
        throw err;
      });
      const total = (list: AppleMusicSong[]) => ({
        trackCount: list.length,
        durationMs: list.reduce((sum, s) => sum + s.durationMs, 0),
      });
      // Remember it before anything else can fail, or a retry makes a second.
      await db
        .insert(showAppleMusicPlaylists)
        .values({ showId, userId, performerId, kind, playlistId: id, ...total(first) })
        .onConflictDoNothing();
      unsettled.delete(key);
      let added = first;
      try {
        while (added.length < matched.length) {
          const next = matched.slice(added.length, added.length + TRACKS_PER_REQUEST);
          await addSongsToPlaylist(
            session.userToken,
            id,
            next.map((s) => s.id),
          );
          added = matched.slice(0, added.length + next.length);
        }
      } catch (err) {
        log.warn(
          { err, event: 'apple_music.playlist.incomplete', userId, showId, trackCount: added.length },
          'Apple Music playlist is missing its last songs',
        );
      }
      if (added.length > first.length) {
        await db
          .update(showAppleMusicPlaylists)
          .set(total(added))
          .where(
            and(
              eq(showAppleMusicPlaylists.userId, userId),
              eq(showAppleMusicPlaylists.playlistId, id),
            ),
          );
      }
      const kept = new Set(added);
      return {
        songs: found.map((s) => (s && kept.has(s) ? s : null)),
        playlistId: id,
        ...total(added),
      };
    },
  );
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
