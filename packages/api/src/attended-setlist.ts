/**
 * The songs of a show the user went to, as `songs` rows. Shared by the
 * Spotify and Apple Music library features.
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import {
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
import { wasThere } from './was-there';

export interface SetlistSong {
  /** songs.id */
  songId: string;
  title: string;
  /** Release year, when known (from songs.firstKnownPerformance) for the rail. */
  year: number | null;
}

export interface AttendedShow {
  show: typeof shows.$inferSelect;
  headlinerId: string;
  headlinerName: string;
}

export async function loadAttendedShow(
  db: Database,
  userId: string,
  showId: string,
): Promise<AttendedShow | null> {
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
export async function loadActualSetlistSongs(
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

export function countActualPlayed(
  show: typeof shows.$inferSelect,
  headlinerId: string,
): number {
  const setlistsMap = normalizePerformerSetlistsMap(show.setlists);
  const headlinerSetlist = setlistsMap[headlinerId];
  if (headlinerSetlist) {
    let n = 0;
    for (const section of headlinerSetlist.sections) n += section.songs.length;
    return n;
  }
  return Array.isArray(show.setlist) ? show.setlist.length : 0;
}

/** True when the song appears in the setlist of one of the user's shows. */
export async function hasHeardSong(
  db: Database,
  userId: string,
  songId: string,
): Promise<boolean> {
  const [appearance] = await db
    .select({ id: setlistSongAppearances.id })
    .from(setlistSongAppearances)
    .innerJoin(shows, eq(shows.id, setlistSongAppearances.showId))
    .where(
      and(
        eq(setlistSongAppearances.songId, songId),
        eq(shows.userId, userId),
        wasThere(),
      ),
    )
    .limit(1);
  return !!appearance;
}
