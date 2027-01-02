/**
 * One place that builds what a show or announcement row says about itself:
 * the header of the action sheet it opens, and the row's screen-reader
 * label. Every screen that lists these rows (Home, Shows, the venue and
 * artist pages, Discover, Map) goes through here, so the same row reads and
 * opens the same way wherever it appears.
 */

import { dateTileParts, isReadableTileDate } from './date-tile';
import { shortDayLabel } from './shows-timeline';
import {
  kindNoun,
  rowStatusLine,
  sheetDateLine,
  sheetSubtitle,
  type OnSaleStatus,
  type RowTextInput,
} from './discover/day-sections';
import { SHOW_STATE_LABELS } from '@showbook/shared';

export interface ShowSheetHeaderInput<K extends string> {
  title: string;
  venueName: string;
  /** YYYY-MM-DD, or null for a date to be announced. */
  date: string | null | undefined;
  kind: K;
}

export interface ShowSheetHeaderOut<K extends string> {
  title: string;
  /** "The Castro Theatre, Sun Feb 7"; the venue alone without a date. */
  subtitle: string;
  date: string | null;
  kind: K;
}

/** Header for `ShowActionSheet`. */
export function showSheetHeader<K extends string>(
  input: ShowSheetHeaderInput<K>,
): ShowSheetHeaderOut<K> {
  // An unreadable date (2027-02-30) is TBD on the tile, so it is TBD here
  // too, not the day `shortDayLabel` would roll it over to.
  const date = isReadableTileDate(input.date) ? (input.date as string) : null;
  return {
    title: input.title,
    subtitle: date ? `${input.venueName}, ${shortDayLabel(date)}` : input.venueName,
    date,
    kind: input.kind,
  };
}

const ON_SALE_STATUSES: readonly OnSaleStatus[] = [
  'announced',
  'presale',
  'on_sale',
  'sold_out',
  'cancelled',
];

export interface AnnouncementSheetHeaderInput<K extends string> {
  title: string;
  kind: K;
  venueName: string | null | undefined;
  city?: string | null;
  /** The (first) show date, YYYY-MM-DD. */
  showDate: string;
  runStartDate?: string | null;
  runEndDate?: string | null;
  performanceDates?: string[] | null;
  listing?: { performances: number; room: string | null };
  /** Feeds without an on-sale status (the map) get the date alone. */
  onSaleStatus?: string | null;
  onSaleDate?: string | Date | null;
  /** The venue's. */
  timeZone?: string | null;
}

export interface AnnouncementSheetHeaderOut<K extends string> {
  title: string;
  /** "Concert at The Echo, Los Angeles". */
  subtitle: string;
  /** "Fri, Dec 11, on sale since Nov 30". */
  detail: string;
  kind: K;
  date: string;
}

/** Header for `UpcomingAnnouncementActionSheet`. */
export function announcementSheetHeader<K extends string>(
  input: AnnouncementSheetHeaderInput<K>,
): AnnouncementSheetHeaderOut<K> {
  const status = ON_SALE_STATUSES.find((s) => s === input.onSaleStatus);
  return {
    title: input.title,
    subtitle: sheetSubtitle(input.kind, input.venueName ?? '', input.city),
    detail: sheetDateLine({
      kind: input.kind,
      showDate: input.showDate,
      runStartDate: input.runStartDate,
      runEndDate: input.runEndDate,
      performanceDates: input.performanceDates,
      listing: input.listing,
      // Without a known status, drop the on-sale date too, so the line
      // doesn't claim a sale state the feed never gave.
      onSaleStatus: status ?? 'announced',
      onSaleDate: status ? input.onSaleDate : null,
      timeZone: input.timeZone,
    }),
    kind: input.kind,
    date: input.showDate,
  };
}

/**
 * Screen-reader label for a show or announcement row, in the order the row
 * reads: "The Midnight, Concert, May 9, Fox Theater, Oakland, Ticketed in
 * 45 days". The row is one accessible element (its children are grouped
 * away), so the label has to carry everything the row shows: title, kind
 * (on most rows only the date tile's tint), date, place, and the state or
 * status line. Parts that are missing are left out.
 */
export function rowAccessibilityLabel(input: {
  title: string;
  /** The kind key ("concert"); spoken as a word. */
  kind?: string | null;
  date: string | null | undefined;
  /** The status line gives the dates: say no date of its own. */
  datesInStatus?: boolean;
  venueName?: string | null;
  city?: string | null;
  /** The row's state or status line, as shown ("Have tickets in 45 days"). */
  status?: string | null;
}): string {
  const place = [input.venueName, input.city]
    .filter((s): s is string => Boolean(s && s.trim()))
    .join(', ');
  return [
    input.title,
    input.kind ? kindNoun(input.kind) : '',
    input.datesInStatus ? '' : dateTileParts(input.date).accessibilityLabel,
    place,
    (input.status ?? '').trim(),
  ]
    .filter(Boolean)
    .join(', ');
}

const SHOW_STATE_WORD: Record<string, string> = {
  ...SHOW_STATE_LABELS,
  wishlist: SHOW_STATE_LABELS.watching,
};

/**
 * What a show row says about its state: the Datebook status line when the
 * row has one ("Have tickets in 45 days", "Attended 6 weeks ago"), else the state
 * chip's word for a show still to come ("Watching"). Past shows without a
 * status line show no state, so they say nothing.
 */
export function showRowStatusText(
  state: string,
  status?: { label: string; detail?: string | null } | null,
): string {
  if (status) return [status.label, status.detail].filter(Boolean).join(' ');
  return state === 'past' ? '' : (SHOW_STATE_WORD[state] ?? '');
}

/**
 * An announcement row's status line, as Discover shows it: "On sale with
 * Eliana Glass", "Presale on sale Dec 14", plus "On sale soon" for digest
 * rows.
 */
export function announcementStatusText(
  item: Omit<RowTextInput, 'onSaleStatus'> & {
    onSaleStatus?: string | null;
    onSaleSoon?: boolean;
  },
): string {
  const status = ON_SALE_STATUSES.find((s) => s === item.onSaleStatus) ?? 'announced';
  const line = rowStatusLine({ ...item, onSaleStatus: status });
  const text = [line.status, line.detail].filter(Boolean).join(' ');
  return item.onSaleSoon ? `${text}, On sale soon` : text;
}
