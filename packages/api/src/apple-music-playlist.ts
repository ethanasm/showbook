/**
 * Hype and heard playlists on Apple Music. `playlist-source.ts` decides what
 * goes in; this makes it in the user's library and remembers it, so asking
 * again opens the same playlist.
 */

import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child, withTrace } from '@showbook/observability';
import { db, showAppleMusicPlaylists, users } from '@showbook/db';
import {
  addSongsToPlaylist,
  createLibraryPlaylist,
  getLibraryPlaylist,
  libraryPlaylistUrl,
  publicPlaylistUrl,
  AppleMusicError,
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
  /** The public link when there is one, else the link to the user's library. */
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

interface StoredPlaylist {
  playlistId: string;
  publicUrl: string | null;
  createdAt: Date;
}

const ownRow = (userId: string, playlistId: string) =>
  and(
    eq(showAppleMusicPlaylists.userId, userId),
    eq(showAppleMusicPlaylists.playlistId, playlistId),
  );

/**
 * The playlist's current link, or null when Apple says it isn't in the
 * connected library: the user deleted it, or connected another Apple account.
 * Any other answer counts as still there.
 */
async function currentUrl(userId: string, row: StoredPlaylist): Promise<string | null> {
  const url = (publicUrl: string | null) => publicUrl ?? libraryPlaylistUrl(row.playlistId);
  const now = Date.now();
  if (now - row.createdAt.getTime() < SETTLE_MS) return url(row.publicUrl);
  for (const [key, until] of seen) if (until <= now) seen.delete(key);
  const key = `${userId}|${row.playlistId}`;
  if (seen.has(key)) return url(row.publicUrl);
  let { publicUrl } = row;
  try {
    const found = await withAppleMusic(userId, async (session) => {
      const playlist = await getLibraryPlaylist(session.userToken, row.playlistId);
      return playlist && { ...playlist, storefront: session.storefront };
    });
    if (!found) return null;
    // The user can make a playlist public or private in Apple Music.
    if (found.isPublic === false) publicUrl = null;
    else if (found.isPublic && found.globalId) {
      publicUrl = publicPlaylistUrl(found.storefront, found.globalId);
    }
  } catch {
    // Not connected, or Apple is down. `withAppleMusic` logged the latter.
  }
  if (publicUrl !== row.publicUrl) {
    await db
      .update(showAppleMusicPlaylists)
      .set({ publicUrl })
      .where(ownRow(userId, row.playlistId));
  }
  seen.set(key, now + SEEN_TTL_MS);
  return url(publicUrl);
}

async function wantsPublicPlaylists(userId: string): Promise<boolean> {
  const [user] = await db
    .select({ on: users.appleMusicPlaylistsPublic })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return user?.on === true;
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
      publicUrl: showAppleMusicPlaylists.publicUrl,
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
  const { playlistId, trackCount, durationMs } = row;
  const url = await currentUrl(input.userId, row);
  if (!url) {
    await db.delete(showAppleMusicPlaylists).where(ownRow(input.userId, playlistId));
    return null;
  }
  return { playlistId, trackCount, durationMs, url };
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

  const { songs, playlistId, publicUrl, trackCount, durationMs } = await withAppleMusic(
    userId,
    async (session) => {
      const found = await lookupAppleMusicSongs(session.storefront, meta.artistName, titles);
      const matched = found.filter((s): s is AppleMusicSong => s !== null);
      if (matched.length === 0) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'no_tracks_resolved' });
      }
      const first = matched.slice(0, TRACKS_PER_REQUEST);
      // Read last, so switching it off while songs are looked up still counts.
      const isPublic = await wantsPublicPlaylists(userId);
      unsettled.set(key, Date.now());
      const make = (asPublic: boolean) =>
        createLibraryPlaylist(session.userToken, {
          name: buildPlaylistName(kind, meta),
          description: buildPlaylistDescription(kind, meta),
          songIds: first.map((s) => s.id),
          isPublic: asPublic,
        });
      const made = await make(isPublic)
        .catch((err: unknown) => {
          // Apple may drop the barely documented attribute. A 400 made nothing.
          if (isPublic && err instanceof AppleMusicError && err.status === 400) return make(false);
          throw err;
        })
        .catch((err: unknown) => {
          if (!(err instanceof AppleMusicUnconfirmedError)) unsettled.delete(key);
          throw err;
        });
      const total = (list: AppleMusicSong[]) => ({
        trackCount: list.length,
        durationMs: list.reduce((sum, s) => sum + s.durationMs, 0),
      });
      const { id } = made;
      const link =
        made.isPublic && made.globalId
          ? publicPlaylistUrl(session.storefront, made.globalId)
          : null;
      if (isPublic && !link) {
        log.warn(
          { event: 'apple_music.playlist.no_public_link', userId, showId },
          'Apple Music gave no link for a public playlist',
        );
      }
      // Remember it before anything else can fail, or a retry makes a second.
      await db
        .insert(showAppleMusicPlaylists)
        .values({
          showId,
          userId,
          performerId,
          kind,
          playlistId: id,
          publicUrl: link,
          ...total(first),
        })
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
          .where(ownRow(userId, id));
      }
      const kept = new Set(added);
      return {
        songs: found.map((s) => (s && kept.has(s) ? s : null)),
        playlistId: id,
        publicUrl: link,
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
    url: publicUrl ?? libraryPlaylistUrl(playlistId),
    trackCount,
    durationMs,
    requested: titles.length,
    missing,
    reused: false,
  };
}
