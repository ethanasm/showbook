/**
 * Pure display helpers for the catalog screens (Venues, Artists, Songs,
 * Search): row subtitles, initials, section counts and the per-width-class
 * layout decisions. Kept free of React Native so the node:test runner can
 * cover them.
 */

import { formatNextShow } from '@showbook/shared';
import { isRunItem, runRangeLabel } from './discover/day-sections';
import type { Breakpoint } from './responsive';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Apr 2, 2022" from an ISO calendar date; null when unreadable. */
export function formatShortDate(date: string | null | undefined): string | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const month = MONTHS_SHORT[Number(m[2]) - 1];
  if (!month) return null;
  return `${month} ${Number(m[3])}, ${m[1]}`;
}

export function pluralShows(n: number): string {
  return `${n} show${n === 1 ? '' : 's'}`;
}

/** Up to two initials for an avatar placeholder ("Wolf Parade" -> "WP"). */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length === 0) return '?';
  const letter = (w: string): string => (w.match(/[\p{L}\p{N}]/u)?.[0] ?? '').toUpperCase();
  if (words.length === 1) return letter(words[0]!);
  return `${letter(words[0]!)}${letter(words[words.length - 1]!)}`;
}

export interface RowSubtitle {
  /** The muted part of the line, already joined. */
  text: string;
  /** True when the row should append the "Following" emphasis. */
  following: boolean;
}

/** Venue row: "San Francisco, CA, 6 shows" plus the Following flag. */
export function venueRowSubtitle(v: {
  location: string | null | undefined;
  showCount?: number | null;
  isFollowed?: boolean | null;
}): RowSubtitle {
  const parts: string[] = [];
  if (v.location) parts.push(v.location);
  if (v.showCount && v.showCount > 0) parts.push(pluralShows(v.showCount));
  return { text: parts.join(', '), following: Boolean(v.isFollowed) };
}

/** Artist row: "3 shows, last Apr 2, 2022, next Jun 23" plus the Following flag. */
export function artistRowSubtitle(a: {
  showCount?: number | null;
  lastSeen?: string | null;
  nextShow?: string | null;
  isFollowed?: boolean | null;
}): RowSubtitle {
  const parts: string[] = [];
  const count = a.showCount ?? 0;
  if (count > 0) parts.push(pluralShows(count));
  // One date only, or a phone's row cuts off the Following label. The
  // artist's page has both.
  const next = formatNextShow(a.nextShow);
  const last = formatShortDate(a.lastSeen);
  if (next) parts.push(`next ${next}`);
  else if (last) parts.push(`last ${last}`);
  return { text: parts.join(', '), following: Boolean(a.isFollowed) };
}

const KIND_LABEL: Record<string, string> = {
  concert: 'Concert',
  theatre: 'Theatre',
  comedy: 'Comedy',
  festival: 'Festival',
  sports: 'Sports',
  film: 'Film',
};

const ON_SALE_LABEL: Record<string, string> = {
  presale: 'presale',
  on_sale: 'on sale',
};

/**
 * Second line of an upcoming-announcement row: "Concert, with Cindy",
 * "Comedy, presale", "Theatre, Dec 11 – Feb 6" for a run, or just the kind. Support acts win over on-sale
 * status; a venue can be appended ("at The Fillmore") for artist pages.
 */
export function upcomingSubtitle(a: {
  kind: string;
  support?: readonly (string | null | undefined)[] | null;
  onSaleStatus?: string | null;
  runStartDate?: string | null;
  runEndDate?: string | null;
}): string {
  const parts = [KIND_LABEL[a.kind] ?? 'Show'];
  if (isRunItem({ showDate: '', ...a })) parts.push(runRangeLabel({ showDate: '', ...a }));
  const support = (a.support ?? []).filter((s): s is string => Boolean(s && s.trim()));
  if (support.length > 0) {
    const extra = support.length > 1 ? ` +${support.length - 1}` : '';
    parts.push(`with ${support[0]}${extra}`);
  } else if (a.onSaleStatus && ON_SALE_LABEL[a.onSaleStatus]) {
    parts.push(ON_SALE_LABEL[a.onSaleStatus]!);
  }
  return parts.join(', ');
}

/** Columns for the Venues / Artists list: two up on medium, one elsewhere. */
export function catalogListColumns(bp: Breakpoint): 1 | 2 {
  return bp === 'medium' ? 2 : 1;
}

/** Venues / Artists compose a list and detail split on tablet. */
export function catalogUsesSplit(bp: Breakpoint): boolean {
  return bp === 'tablet';
}

/** Below this content width a detail page is one column (capped at 720). */
export const DETAIL_TWO_COLUMN_MIN_WIDTH = 840;
/** The side column of a two-column detail page. */
export const DETAIL_SIDE_COLUMN_WIDTH = 340;
export const DETAIL_SINGLE_COLUMN_MAX = 720;

/**
 * Venue / Artist / Song detail: two columns once the space it renders in
 * (the window, or the split view's detail pane) is at least 840pt wide.
 */
export function detailColumns(contentWidth: number): 1 | 2 {
  if (!Number.isFinite(contentWidth)) return 1;
  return contentWidth >= DETAIL_TWO_COLUMN_MIN_WIDTH ? 2 : 1;
}

/** Header eyebrow: "Following, venue" / "Artist". */
export function detailEyebrow(kind: 'venue' | 'artist', isFollowed: boolean): string {
  return isFollowed ? `Following, ${kind}` : kind === 'venue' ? 'Venue' : 'Artist';
}

/** "3 shows, 2012 to 2022, next Jun 23" / "1 show, 2019" for an artist hero. */
export function artistSummary(p: {
  showCount: number;
  firstSeen?: string | null;
  lastSeen?: string | null;
  nextShow?: string | null;
}): string {
  const parts: string[] = [];
  if (p.showCount > 0) parts.push(pluralShows(p.showCount));
  const first = p.firstSeen?.slice(0, 4);
  const last = p.lastSeen?.slice(0, 4);
  if (first && last) parts.push(first === last ? first : `${first} to ${last}`);
  else if (first ?? last) parts.push((first ?? last)!);
  const next = formatNextShow(p.nextShow);
  if (next) parts.push(`next ${next}`);
  return parts.join(', ');
}

/** "2 shows, 6 upcoming" for a venue hero. */
export function venueSummary(v: { userShowCount: number; upcomingCount: number }): string {
  const parts: string[] = [];
  if (v.userShowCount > 0) parts.push(pluralShows(v.userShowCount));
  if (v.upcomingCount > 0) parts.push(`${v.upcomingCount} upcoming`);
  return parts.join(', ');
}
