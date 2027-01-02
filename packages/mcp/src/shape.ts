import { getHeadliner, getHeadlinerId, getSupportPerformers, pastShowLabel, type Attendance } from '@showbook/shared';
import type { ShowbookCaller } from './tool';

/** A show row as `shows.list` / `shows.detail` return it. */
export type ShowRow = Awaited<ReturnType<ShowbookCaller['shows']['list']>>[number];

export interface VenueSummary {
  id: string;
  name: string;
  city: string | null;
  stateRegion: string | null;
  country: string | null;
}

/** The subset of a show row `compactShow` reads. Venue is optional because
 *  `venues.userShows` rows don't carry it (the caller attaches it). */
export interface ShowLikeRow {
  id: string;
  date: string | null;
  endDate: string | null;
  kind: string;
  state: string;
  attendance?: Attendance | null;
  ticketStatus?: 'sold_out' | 'cancelled' | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
  notes: string | null;
  setlists?: unknown;
  setlist?: string[] | null;
  venue?: VenueSummary | null;
  /** The stage it is on, when that isn't the venue's own. */
  place?: { name: string; address: string } | null;
  showPerformers: {
    role: string;
    sortOrder: number;
    characterName?: string | null;
    performer: { id: string; name: string };
  }[];
}

export const NOTES_SNIPPET_CHARS = 200;

export function venueSummary(v: VenueSummary | null | undefined): VenueSummary | null {
  if (!v) return null;
  return {
    id: v.id,
    name: v.name,
    city: v.city ?? null,
    stateRegion: v.stateRegion ?? null,
    country: v.country ?? null,
  };
}

function hasSetlist(row: ShowLikeRow): boolean {
  if (row.setlist && row.setlist.length > 0) return true;
  const map = row.setlists;
  return Boolean(map && typeof map === 'object' && Object.keys(map).length > 0);
}

/**
 * The show shape tools hand back to the model: ids for follow-up calls,
 * names instead of nested relation objects, and notes trimmed to a snippet
 * (`get_show` returns them in full). Keeps a 200-row list readable.
 */
export function compactShow(row: ShowLikeRow, opts: { fullNotes?: boolean } = {}) {
  const notes = row.notes?.trim() || null;
  return {
    id: row.id,
    date: row.date,
    endDate: row.endDate,
    kind: row.kind,
    state: row.state,
    /** A past show: Attended, Missed, Sold or Cancelled. */
    attendance: row.state === 'past' ? pastShowLabel(row) : null,
    title: getHeadliner(row),
    headlinerId: getHeadlinerId(row) ?? null,
    support: getSupportPerformers(row).map((p) => p.name),
    cast: row.showPerformers
      .filter((sp) => sp.role === 'cast')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((sp) =>
        sp.characterName ? `${sp.performer.name} (${sp.characterName})` : sp.performer.name,
      ),
    tourName: row.tourName,
    venue: venueSummary(row.venue),
    ...(row.place && { playsAt: row.place }),
    seat: row.seat,
    pricePaid: row.pricePaid,
    ticketCount: row.ticketCount,
    hasSetlist: hasSetlist(row),
    notes:
      notes && !opts.fullNotes && notes.length > NOTES_SNIPPET_CHARS
        ? `${notes.slice(0, NOTES_SNIPPET_CHARS)}…`
        : notes,
  };
}

export type CompactShow = ReturnType<typeof compactShow>;

/** Every performer name on the show, lower-cased, for text matching. */
export function performerNames(row: ShowLikeRow): string[] {
  return row.showPerformers.map((sp) => sp.performer.name.toLowerCase());
}
