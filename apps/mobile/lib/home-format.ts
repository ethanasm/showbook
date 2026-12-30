/**
 * Pure helpers for the Datebook Home tab (`app/(tabs)/index.tsx`): which
 * shows go in which section, the header counts, the text on the Next up
 * ticket and the rows, and the layout for each width class.
 *
 * The section rules are the ones the screen had before the Datebook
 * rebuild, moved here so they are unit tested:
 *   - Next up: today's ticketed show, else the first dated upcoming show.
 *   - Upcoming: the next three dated upcoming shows after Next up.
 *   - Recently attended: the last three past shows.
 *   - Wishlist: the three newest watching shows with no date.
 * A kind filter scopes every section; `total` stays on the whole logbook
 * so the Get started hub only shows for a genuinely empty one.
 *
 * Rows passed in should already have their effective state applied
 * (`applyEffectiveShowState`), so tonight's show moves to Recently
 * attended three hours after doors.
 */

import { lastShowDay } from '@showbook/shared';

import type { Breakpoint } from './responsive';

export interface HomeRow {
  id: string;
  kind: string;
  state: string;
  /** YYYY-MM-DD, or null for a watching show with no date yet. */
  date: string | null;
  /** A festival's last day; the show is on until then. */
  endDate?: string | null;
  createdAt: string | Date;
}

export type HomeKindFilter = 'all' | string;

export interface HomeSections<T extends HomeRow> {
  hero: T | null;
  /** True when Next up is today's ticketed show ("Tonight"). */
  heroIsToday: boolean;
  upcoming: T[];
  recent: T[];
  wishlist: T[];
  /** Dated upcoming shows in scope, Next up included ("See all N"). */
  upcomingTotal: number;
  /** Past shows in scope ("See all N"). */
  pastTotal: number;
  /** Every show in the logbook, ignoring the kind filter. */
  total: number;
  isFiltered: boolean;
}

const SECTION_SIZE = 3;

const isUpcomingState = (s: string) => s === 'ticketed' || s === 'watching';
const time = (v: string | Date) => (v instanceof Date ? v.getTime() : Date.parse(v));

/** The show is on that day: its date, or any day of a festival's run. */
function isOnDay(r: HomeRow, ymd: string): boolean {
  return r.date !== null && r.date <= ymd && lastShowDay(r.date, r.endDate) >= ymd;
}

export function buildHomeSections<T extends HomeRow>(
  rows: readonly T[],
  kindFilter: HomeKindFilter,
  todayYmd: string,
): HomeSections<T> {
  const isFiltered = kindFilter !== 'all';
  const scoped = isFiltered ? rows.filter((r) => r.kind === kindFilter) : [...rows];

  const nowPlaying = scoped.find((r) => r.state === 'ticketed' && isOnDay(r, todayYmd)) ?? null;

  // Future-dated, or a watched festival already under way: today's ticketed
  // show is Next up in every view.
  const upcomingAll = scoped
    .filter(
      (r) =>
        isUpcomingState(r.state) &&
        r.date !== null &&
        (r.date > todayYmd || (r.date < todayYmd && isOnDay(r, todayYmd))) &&
        r.id !== nowPlaying?.id,
    )
    .sort((a, b) => (a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : 0));

  const hero = nowPlaying ?? upcomingAll[0] ?? null;
  const upcoming = nowPlaying
    ? upcomingAll.slice(0, SECTION_SIZE)
    : upcomingAll.slice(1, 1 + SECTION_SIZE);

  const pastAll = scoped
    .filter((r) => r.state === 'past' && r.date !== null)
    .sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : 0));

  const wishlist = scoped
    .filter((r) => r.state === 'watching' && r.date === null)
    .sort((a, b) => time(b.createdAt) - time(a.createdAt))
    .slice(0, SECTION_SIZE);

  return {
    hero,
    heroIsToday: hero !== null && hero === nowPlaying,
    upcoming,
    recent: pastAll.slice(0, SECTION_SIZE),
    wishlist,
    upcomingTotal: upcomingAll.length + (nowPlaying ? 1 : 0),
    pastTotal: pastAll.length,
    total: rows.length,
    isFiltered,
  };
}

/** Ticketed or watching shows dated today or later ("N on deck"). */
export function countOnDeck(rows: readonly HomeRow[], todayYmd: string): number {
  return rows.filter(
    (r) => isUpcomingState(r.state) && r.date !== null && lastShowDay(r.date, r.endDate) >= todayYmd,
  ).length;
}

/** Past shows dated in `year` ("N shows this year"). */
export function countThisYear(rows: readonly HomeRow[], year: number): number {
  return rows.filter((r) => r.state === 'past' && r.date !== null && Number(r.date.slice(0, 4)) === year)
    .length;
}

/** Local calendar day as YYYY-MM-DD. */
export function localYmd(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

function parseYmd(ymd: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? '');
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  return date;
}

const LONG_DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sunday, Jan 24" for the ticket, or null for a missing or bad date. */
export function longDateLabel(ymd: string | null | undefined): string | null {
  const d = parseYmd(ymd);
  if (!d) return null;
  return `${LONG_DOW[d.getDay()]}, ${SHORT_MONTH[d.getMonth()]} ${d.getDate()}`;
}

/**
 * Whole calendar days from `todayYmd` to `ymd` as row text: "Today",
 * "Tomorrow", "59 days", or "On now" once a festival has started. Null for a
 * past, missing or bad date.
 */
export function daysAwayLabel(
  ymd: string | null | undefined,
  todayYmd: string,
  endDate?: string | null,
): string | null {
  const target = parseYmd(ymd);
  const today = parseYmd(todayYmd);
  if (!target || !today) return null;
  // Round: a DST change makes one day 23 or 25 hours long.
  const days = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return ymd && lastShowDay(ymd, endDate) >= todayYmd ? 'On now' : null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `${days} days`;
}

/**
 * Splits a `useLiveCountdown` label into the large figure and the caption
 * on the ticket stub (mirrors the web Home):
 *
 *   "in 45 days" → 45 / days to go
 *   "tomorrow"   → 1 / day to go
 *   "tonight"    → Tonight / doors 7:00 pm
 *   "23h 04m"    → 23h 04m / until doors
 *   "started"    → Now / doors are open
 *   "date TBD"   → TBD / date to be set
 */
export function stubCountdown(label: string): { figure: string; caption: string } {
  const days = /^in (\d+) days?$/.exec(label);
  if (days) {
    const n = Number(days[1]);
    return { figure: String(n), caption: n === 1 ? 'day to go' : 'days to go' };
  }
  if (label === 'tomorrow') return { figure: '1', caption: 'day to go' };
  if (label === 'tonight') return { figure: 'Tonight', caption: 'doors 7:00 pm' };
  if (label === 'on now') return { figure: 'Now', caption: 'under way' };
  if (label === 'started') return { figure: 'Now', caption: 'doors are open' };
  if (label === 'date TBD' || label === '') return { figure: 'TBD', caption: 'date to be set' };
  return { figure: label, caption: 'until doors' };
}

/**
 * Home layout per width class (plan §3.2):
 *   - `stack` (phone): one column.
 *   - `twoUp` (medium): ticket full width, lists two up, capped at 720.
 *   - `split` (tablet): ticket in the left column, lists in the right.
 */
export type HomeLayout = 'stack' | 'twoUp' | 'split';

export function homeLayout(bp: Breakpoint): HomeLayout {
  if (bp === 'tablet') return 'split';
  if (bp === 'medium') return 'twoUp';
  return 'stack';
}

/** Widest the tablet two-column layout grows before its margins do. */
export const HOME_SPLIT_MAX_WIDTH = 1200;

/** The header stat line: "3 on deck  ·  18 shows this year", parts omitted at zero. */
export function formatStatStrip(upcomingCount: number, thisYearCount: number): string {
  const parts: string[] = [];
  if (upcomingCount > 0) parts.push(`${upcomingCount} on deck`);
  if (thisYearCount > 0) {
    parts.push(`${thisYearCount} show${thisYearCount === 1 ? '' : 's'} this year`);
  }
  return parts.join('  ·  ');
}

export interface HeadlinerSource {
  productionName?: string | null;
  showPerformers: ReadonlyArray<{
    role: string;
    sortOrder: number;
    performer: { name: string; imageUrl?: string | null };
  }>;
}

/**
 * The name a show goes by on Home: the production name for a theatre run
 * or named festival, else the first-billed headliner, else the first
 * performer, else "Untitled show".
 */
export function homeHeadliner(row: HeadlinerSource): string {
  if (row.productionName) return row.productionName;
  const bySort = [...row.showPerformers].sort((a, b) => a.sortOrder - b.sortOrder);
  const headliner = bySort.find((sp) => sp.role === 'headliner') ?? bySort[0];
  return headliner?.performer.name ?? 'Untitled show';
}

/** The first-billed headliner's photo (else the first performer's), or null. */
export function headlinerImageUrl(row: HeadlinerSource): string | null {
  const bySort = [...row.showPerformers].sort((a, b) => a.sortOrder - b.sortOrder);
  const headliner = bySort.find((sp) => sp.role === 'headliner');
  return headliner?.performer.imageUrl ?? bySort[0]?.performer.imageUrl ?? null;
}
