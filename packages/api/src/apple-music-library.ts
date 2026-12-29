/**
 * What the user already has in their Apple Music library: the ring and the
 * "discovered live" rail on a past show, and the artists to follow.
 */

import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  performers,
  songs,
  userAppleMusicSkippedArtists,
  userPerformerFollows,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import {
  addSongToLibrary,
  getLibraryArtists,
  searchLibrarySongs,
  type LibraryArtist,
} from './apple-music';
import {
  lookupAppleMusicSong,
  lookupAppleMusicSongs,
} from './apple-music-song-resolver';
import { withAppleMusic, type AppleMusicSession } from './apple-music-tokens';
import {
  countActualPlayed,
  hasHeardSong,
  loadActualSetlistSongs,
  loadAttendedShow,
} from './attended-setlist';
import {
  importSelectedArtists,
  resolveArtistsForImport,
  TM_RESOLVE_CAP,
  type ResolvedArtistItem,
} from './import-shared';
import { matchScore } from './song-match';

const log = child({ component: 'api.apple-music-library', provider: 'apple_music' });

const LIBRARY_TTL_MS = 60_000;
/** Songs in a user's library by one artist, for a tab flip or two. */
const libraryCache = new Map<
  string,
  { songs: { title: string; artist: string }[]; expiresAt: number }
>();

export function __resetAppleMusicLibraryCacheForTests(): void {
  libraryCache.clear();
}

async function librarySongsBy(
  userId: string,
  session: AppleMusicSession,
  artist: string,
): Promise<{ title: string; artist: string }[]> {
  const now = Date.now();
  for (const [key, entry] of libraryCache) {
    if (entry.expiresAt <= now) libraryCache.delete(key);
  }
  const key = `${userId}|${artist.toLowerCase()}`;
  const hit = libraryCache.get(key);
  if (hit) return hit.songs;
  const found = await searchLibrarySongs(session.userToken, artist);
  libraryCache.set(key, { songs: found, expiresAt: now + LIBRARY_TTL_MS });
  return found;
}

export interface AppleMusicSetlistSong {
  /** songs.id */
  songId: string;
  title: string;
  artistName: string;
  year: number | null;
  saved: boolean;
}

export interface AppleMusicSetlist {
  /** The songs of the setlist that Apple Music has. */
  tracks: AppleMusicSetlistSong[];
  artistName: string;
  /** Songs played, including any Apple Music doesn't have. */
  playedCount: number;
}

/** A past show's setlist, with which songs the user already has. */
export async function appleMusicSetlistForShow(opts: {
  db: Database;
  userId: string;
  showId: string;
}): Promise<AppleMusicSetlist> {
  const ctx = await loadAttendedShow(opts.db, opts.userId, opts.showId);
  if (!ctx) return { tracks: [], artistName: '', playedCount: 0 };
  const artistName = ctx.headlinerName;
  const playedCount = countActualPlayed(ctx.show, ctx.headlinerId);
  const played = await loadActualSetlistSongs(opts.db, ctx.show, ctx.headlinerId);
  if (played.length === 0) return { tracks: [], artistName, playedCount };
  return withAppleMusic(opts.userId, async (session) => {
    const [catalog, library] = await Promise.all([
      lookupAppleMusicSongs(
        session.storefront,
        artistName,
        played.map((s) => s.title),
      ),
      librarySongsBy(opts.userId, session, artistName),
    ]);
    const tracks = played.flatMap((song, i) =>
      catalog[i]
        ? [
            {
              ...song,
              artistName,
              // Any version counts: the album in their library need not be
              // the one the catalog search returned.
              saved: library.some(
                (own) => matchScore(own, { title: song.title, artist: artistName }) > 0,
              ),
            },
          ]
        : [],
    );
    return { tracks, artistName, playedCount };
  });
}

export type SaveSongResult = 'ok' | 'not_in_user_history' | 'not_on_apple_music';

/** Add a song the user heard live to their library. */
export async function saveSongToAppleMusic(opts: {
  db: Database;
  userId: string;
  songId: string;
}): Promise<SaveSongResult> {
  // As on Spotify: the client may only name a song from the user's own shows.
  if (!(await hasHeardSong(opts.db, opts.userId, opts.songId))) {
    return 'not_in_user_history';
  }
  const [row] = await opts.db
    .select({ title: songs.title, artist: performers.name })
    .from(songs)
    .innerJoin(performers, eq(performers.id, songs.performerId))
    .where(eq(songs.id, opts.songId))
    .limit(1);
  if (!row) return 'not_on_apple_music';
  return withAppleMusic(opts.userId, async (session) => {
    const song = await lookupAppleMusicSong(session.storefront, row.artist, row.title);
    if (!song) return 'not_on_apple_music';
    await addSongToLibrary(session.userToken, song.id);
    // Apple adds it after a delay, so the next read may not show it yet.
    libraryCache.get(`${opts.userId}|${row.artist.toLowerCase()}`)?.songs.push(row);
    log.info(
      { event: 'apple_music.song.saved', userId: opts.userId, songId: opts.songId },
      'Song saved to Apple Music',
    );
    return 'ok';
  });
}

// ─────────────────────────────────────────────────────────────────────
// Artists
// ─────────────────────────────────────────────────────────────────────

/** Not artists: how Apple files compilations and untagged uploads. */
const PLACEHOLDER_ARTISTS = new Set(['various artists', 'unknown artist', 'unknown']);

async function libraryArtists(
  userId: string,
): Promise<{ artists: LibraryArtist[]; truncated: boolean }> {
  const { artists, truncated } = await withAppleMusic(userId, (session) =>
    getLibraryArtists(session.userToken),
  );
  const byName = new Map<string, LibraryArtist>();
  for (const artist of artists) {
    const key = artist.name.trim().toLowerCase();
    if (!PLACEHOLDER_ARTISTS.has(key) && !byName.has(key)) byName.set(key, artist);
  }
  return { artists: [...byName.values()], truncated };
}

/**
 * Performers Showbook can already match to Ticketmaster, by lower-cased name.
 * Two performers can share a name; the one the user follows wins.
 */
async function knownPerformers(db: Database, userId: string, artists: LibraryArtist[]) {
  const names = artists.map((a) => a.name.trim().toLowerCase());
  const known =
    names.length === 0
      ? []
      : await db
          .select({
            key: sql<string>`lower(${performers.name})`,
            name: performers.name,
            tmAttractionId: performers.ticketmasterAttractionId,
            imageUrl: performers.imageUrl,
            musicbrainzId: performers.musicbrainzId,
            followed: isNotNull(userPerformerFollows.userId),
          })
          .from(performers)
          .leftJoin(
            userPerformerFollows,
            and(
              eq(userPerformerFollows.performerId, performers.id),
              eq(userPerformerFollows.userId, userId),
            ),
          )
          .where(
            and(
              inArray(sql`lower(${performers.name})`, names),
              isNotNull(performers.ticketmasterAttractionId),
            ),
          );
  known.sort((a, b) => Number(a.followed) - Number(b.followed));
  return new Map(known.map((row) => [row.key, row]));
}

export interface ArtistToFollow {
  name: string;
  imageUrl: string | null;
}

const RAIL_LIMIT = 40;

/**
 * Library artists the user neither follows on Showbook nor has hidden, for
 * the Discover rail. Artists Showbook already has shows data for come first.
 */
export async function appleMusicArtistsToFollow(
  db: Database,
  userId: string,
): Promise<ArtistToFollow[]> {
  const { artists } = await libraryArtists(userId);
  const [followed, skipped, known] = await Promise.all([
    db
      .select({ name: sql<string>`lower(${performers.name})` })
      .from(userPerformerFollows)
      .innerJoin(performers, eq(performers.id, userPerformerFollows.performerId))
      .where(eq(userPerformerFollows.userId, userId)),
    db
      .select({ name: userAppleMusicSkippedArtists.artistName })
      .from(userAppleMusicSkippedArtists)
      .where(eq(userAppleMusicSkippedArtists.userId, userId)),
    knownPerformers(db, userId, artists),
  ]);
  const hidden = new Set([...followed, ...skipped].map((r) => r.name));
  const key = (artist: LibraryArtist) => artist.name.trim().toLowerCase();
  const left = artists.filter((a) => !hidden.has(key(a)));
  return [
    ...left.filter((a) => known.has(key(a))),
    ...left.filter((a) => !known.has(key(a))),
  ]
    .slice(0, RAIL_LIMIT)
    .map((a) => ({ name: a.name, imageUrl: known.get(key(a))?.imageUrl ?? null }));
}

/** Follow one artist by name. False when Ticketmaster doesn't list them. */
export async function followArtistByName(
  db: Database,
  userId: string,
  name: string,
): Promise<boolean> {
  const artist = { id: name, name };
  const known = (await knownPerformers(db, userId, [artist])).get(name.toLowerCase());
  let match: ResolvedArtistItem['tmMatch'] =
    known?.tmAttractionId ? { ...known, tmAttractionId: known.tmAttractionId } : null;
  if (!match) {
    const { items } = await resolveArtistsForImport(db, userId, [
      { externalId: name, name, imageUrl: null, genres: [] },
    ]);
    match = items[0]?.tmMatch ?? null;
  }
  if (!match) return false;
  const { imported } = await importSelectedArtists(
    db,
    userId,
    [
      {
        tmAttractionId: match.tmAttractionId,
        name: match.name,
        imageUrl: match.imageUrl ?? undefined,
        musicbrainzId: match.musicbrainzId ?? undefined,
      },
    ],
    'apple_music',
  );
  return imported.length > 0;
}

export interface AppleMusicImportList {
  artists: ResolvedArtistItem[];
  totalCount: number;
  resolvedCount: number;
  truncated: boolean;
}

/**
 * The library's artists, each matched to Ticketmaster. A library can hold far
 * more artists than one request may look up there, so artists Showbook
 * already knows are matched from its own tables first and don't count
 * toward that limit.
 */
export async function listAppleMusicArtistsForImport(
  db: Database,
  userId: string,
): Promise<AppleMusicImportList> {
  const library = await libraryArtists(userId);
  const knownByName = await knownPerformers(db, userId, library.artists);

  const items: ResolvedArtistItem[] = [];
  const unknown: LibraryArtist[] = [];
  for (const artist of library.artists) {
    const row = knownByName.get(artist.name.trim().toLowerCase());
    if (!row?.tmAttractionId) {
      unknown.push(artist);
      continue;
    }
    items.push({
      externalId: artist.id,
      name: artist.name,
      imageUrl: row.imageUrl,
      genres: [],
      tmMatch: {
        tmAttractionId: row.tmAttractionId,
        name: row.name,
        imageUrl: row.imageUrl,
        musicbrainzId: row.musicbrainzId,
      },
      alreadyFollowed: row.followed === true,
    });
  }
  const resolved = await resolveArtistsForImport(
    db,
    userId,
    unknown.map((a) => ({ externalId: a.id, name: a.name, imageUrl: null, genres: [] })),
  );
  return {
    // Leave out the artists past the lookup limit: listed without a match
    // they would read as "no events on Ticketmaster".
    artists: [...items, ...resolved.items.slice(0, TM_RESOLVE_CAP)].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    totalCount: library.artists.length,
    resolvedCount: items.length + resolved.resolvedCount,
    truncated: library.truncated || resolved.truncated,
  };
}
