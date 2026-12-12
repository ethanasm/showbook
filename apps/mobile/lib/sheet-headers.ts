/**
 * One place that builds what a show or announcement row says about itself:
 * the header of the action sheet it opens, and the row's screen-reader
 * label. Every screen that lists these rows (Home, Shows, the venue and
 * artist pages, Discover, Map) goes through here, so the same row reads and
 * opens the same way wherever it appears.
 */

import { dateTileParts } from './date-tile';
import { shortDayLabel } from './shows-timeline';
import { sheetDateLine, sheetSubtitle, type OnSaleStatus } from './discover/day-sections';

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
  const date = input.date ?? null;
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
  /** Feeds without an on-sale status (the map) get the date alone. */
  onSaleStatus?: string | null;
  onSaleDate?: string | Date | null;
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
      // Without a known status, drop the on-sale date too, so the line
      // doesn't claim a sale state the feed never gave.
      onSaleStatus: status ?? 'announced',
      onSaleDate: status ? input.onSaleDate : null,
    }),
    kind: input.kind,
    date: input.showDate,
  };
}

/**
 * Screen-reader label for a show or announcement row: "The Midnight, May 9,
 * Fox Theater, Oakland". The row is one accessible element (its children
 * are grouped away), so the label carries what the row shows: title, date
 * and place. Parts that are missing are left out.
 */
export function rowAccessibilityLabel(input: {
  title: string;
  date: string | null | undefined;
  venueName?: string | null;
  city?: string | null;
}): string {
  const place = [input.venueName, input.city]
    .filter((s): s is string => Boolean(s && s.trim()))
    .join(', ');
  return [input.title, dateTileParts(input.date).accessibilityLabel, place]
    .filter(Boolean)
    .join(', ');
}
