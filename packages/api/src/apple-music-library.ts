/**
 * What the user already has in their Apple Music library: the ring and the
 * "discovered live" rail on a past show, and the artists to follow.
 */

import { TRPCError } from '@trpc/server';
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
  tmAnswers.clear();
  lookups.byUser.clear();
}

/** By token as well: the user may disconnect and connect another Apple account. */
const libraryKey = (userId: string, session: AppleMusicSession, artist: string) =>
  `${userId}|${session.userToken}|${artist.toLowerCase()}`;

async function librarySongsBy(
  userId: string,
  session: AppleMusicSession,
  artist: string,
): Promise<{ title: string; artist: string }[]> {
  const now = Date.now();
  for (const [key, entry] of libraryCache) {
    if (entry.expiresAt <= now) libraryCache.delete(key);
  }
  const key = libraryKey(userId, session, artist);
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
    libraryCache.get(libraryKey(opts.userId, session, row.artist))?.songs.push(row);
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

/**
 * Library artists looked up on Ticketmaster per opening of the picker. A user
 * may make 120 calls there a day, for searches and follows too.
 */
const LOOKUPS_PER_LIST = 40;
/** The same per user and UTC day, so the picker can use half of those 120. */
const LOOKUPS_PER_DAY = 60;
let lookups: { day: string; byUser: Map<string, number> } = { day: '', byUser: new Map() };

/** Take up to `wanted` of today's picker lookups; returns how many. */
function takeLookups(userId: string, wanted: number): number {
  const day = new Date().toISOString().slice(0, 10);
  if (lookups.day !== day) lookups = { day, byUser: new Map() };
  const used = lookups.byUser.get(userId) ?? 0;
  const taken = Math.min(wanted, LOOKUPS_PER_DAY - used);
  lookups.byUser.set(userId, used + taken);
  return taken;
}

const TM_ANSWER_TTL_MS = 24 * 60 * 60_000;
const TM_ANSWERS_MAX = 5_000;

/** Ticketmaster's answer for an artist name, misses included. Public data. */
const tmAnswers = new Map<
  string,
  { tmMatch: ResolvedArtistItem['tmMatch']; expiresAt: number }
>();

/**
 * Match artists to Ticketmaster, asking about those nobody asked about in the
 * last day, as many of them as `allow` grants. The others come back with `checked: false`.
 */
async function matchOnTicketmaster(
  db: Database,
  userId: string,
  artists: LibraryArtist[],
  allow: (wanted: number) => number,
): Promise<{ items: ResolvedArtistItem[]; refusal: Error | null }> {
  const now = Date.now();
  const key = (artist: { name: string }) => artist.name.trim().toLowerCase();
  const remembered = (artist: LibraryArtist) => {
    const hit = tmAnswers.get(key(artist));
    return hit && hit.expiresAt > now ? hit : null;
  };
  const unasked = artists.filter((a) => !remembered(a));
  const ask = unasked.slice(0, allow(unasked.length));
  const { items, refusal } = await resolveArtistsForImport(
    db,
    userId,
    ask.map((a) => ({ externalId: a.id, name: a.name, imageUrl: null, genres: [] })),
  );
  const asked = new Map(items.map((item) => [item.externalId, item]));
  const result = artists.map((artist): ResolvedArtistItem => {
    const hit = remembered(artist);
    return (
      asked.get(artist.id) ?? {
        externalId: artist.id,
        name: artist.name,
        imageUrl: null,
        genres: [],
        tmMatch: hit?.tmMatch ?? null,
        // Following makes a performer, which `knownPerformers` would have found.
        alreadyFollowed: false,
        checked: hit !== null,
      }
    );
  });
  for (const item of items) {
    if (!item.checked) continue;
    tmAnswers.set(key(item), { tmMatch: item.tmMatch, expiresAt: now + TM_ANSWER_TTL_MS });
  }
  for (const oldest of tmAnswers.keys()) {
    if (tmAnswers.size <= TM_ANSWERS_MAX) break;
    tmAnswers.delete(oldest);
  }
  return { items: result, refusal };
}

/**
 * Follow one artist by name. False only when Ticketmaster answered and has no
 * such artist; throws when it couldn't be asked.
 */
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
    const { items, refusal } = await matchOnTicketmaster(db, userId, [artist], () => 1);
    const [item] = items;
    if (!item?.checked) {
      // The cause turns into the daily-limit answer when that is what it was.
      throw new TRPCError({
        code: 'SERVICE_UNAVAILABLE',
        message: 'ticketmaster_unavailable',
        cause: refusal ?? undefined,
      });
    }
    match = item.tmMatch;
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
  if (imported.length === 0) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'follow_failed' });
  }
  return true;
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
 * toward that limit. Opening the list again continues where it stopped.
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
      checked: true,
    });
  }
  // Leave out the ones not checked: listed without a match they would read as
  // "no events on Ticketmaster".
  const { items: found } = await matchOnTicketmaster(db, userId, unknown, (wanted) =>
    takeLookups(userId, Math.min(wanted, LOOKUPS_PER_LIST)),
  );
  items.push(...found.filter((item) => item.checked));
  return {
    artists: items.sort((a, b) => a.name.localeCompare(b.name)),
    totalCount: library.artists.length,
    resolvedCount: items.length,
    truncated: library.truncated || items.length < library.artists.length,
  };
}
