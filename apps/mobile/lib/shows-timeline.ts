/**
 * Pure helpers for the Datebook Shows tab (`app/(tabs)/shows.tsx`):
 * month-grouped timeline sections, the relative "in 45 days" / "6 weeks
 * ago" label, the row status line, the header summary and the stats
 * "Shows by month" series. Mirrors the web Shows list helpers
 * (`apps/web/components/shows-list/helpers.ts`) so both surfaces word
 * things the same way.
 */

import { pastShowLabel, SHOW_STATE_LABELS, isShowUnderWay, lastShowDay } from '@showbook/shared';

export type ShowsBucket = 'upcoming' | 'past';
export type TimelineState = 'past' | 'ticketed' | 'watching';

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const DAY_MS = 86_400_000;

/** Local-midnight Date for a YYYY-MM-DD (or longer ISO) string. */
export function localDay(dateStr: string): Date {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** YYYY-MM-DD for `now` in local time. */
export function localISO(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Whole calendar days from `today` to `dateStr` (negative in the past). */
export function daysUntil(dateStr: string, today: Date = new Date()): number {
  const now = new Date(today);
  now.setHours(0, 0, 0, 0);
  // Round so DST 23h / 25h days still resolve to whole days.
  return Math.round((localDay(dateStr).getTime() - now.getTime()) / DAY_MS);
}

/**
 * "in 45 days", "tomorrow", "6 weeks ago", "4 months ago", or "on now" for
 * a festival that has started but not finished. Null when the
 * show has no date yet.
 */
export function relativeWhen(
  dateStr: string | null | undefined,
  today: Date = new Date(),
  endDate?: string | null,
): string | null {
  if (!dateStr) return null;
  if (isShowUnderWay(dateStr, endDate, today)) return 'on now';
  const d = daysUntil(dateStr, today);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d === -1) return 'yesterday';
  if (d > 0) {
    if (d < 100) return `in ${d} days`;
    if (d < 345) return `in ${plural(Math.round(d / 30), 'month')}`;
    return `in ${plural(Math.max(1, Math.round(d / 365)), 'year')}`;
  }
  const n = -d;
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${plural(Math.round(n / 7), 'week')} ago`;
  if (n < 345) return `${plural(Math.round(n / 30), 'month')} ago`;
  return `${plural(Math.round(n / 365), 'year')} ago`;
}

/** Inclusive day count of a multi-day run, or null for a single day. */
export function runDays(
  date: string | null | undefined,
  endDate: string | null | undefined,
): number | null {
  if (!date || !endDate || endDate <= date) return null;
  return Math.round((localDay(endDate).getTime() - localDay(date).getTime()) / DAY_MS) + 1;
}

export interface RowStatus {
  /** "Have tickets", "Watching", or "Attended", "Missed", "Sold" and "Cancelled". */
  label: string;
  /** `positive` for Have tickets; everything else reads `muted`. */
  tone: 'positive' | 'muted';
  /** "in 45 days", "6 weeks ago"; empty for a show with no date. */
  detail: string;
}

/** The status line under a Shows row: "Have tickets · in 45 days". */
export function rowStatus(
  state: TimelineState,
  date: string | null | undefined,
  today: Date = new Date(),
  endDate?: string | null,
  past: Parameters<typeof pastShowLabel>[0] = {},
): RowStatus {
  const detail = relativeWhen(date, today, endDate) ?? '';
  if (state === 'ticketed') return { label: SHOW_STATE_LABELS.ticketed, tone: 'positive', detail };
  if (state === 'watching') return { label: SHOW_STATE_LABELS.watching, tone: 'muted', detail };
  return { label: pastShowLabel(past), tone: 'muted', detail };
}

export interface TimelineSection<T> {
  /** "2027-02", or "tbd" for shows with no date. */
  key: string;
  /** "February 2027", or "No date yet". */
  label: string;
  rows: T[];
}

/**
 * Splits rows into month sections. Shows from today on come first, soonest
 * first; then earlier shows, most recent first; then shows with no date
 * under "No date yet". Each month is one section, in that order.
 */
export function buildTimelineSections<T extends { date: string | null; endDate?: string | null }>(
  rows: T[],
  today: string = localISO(),
): TimelineSection<T>[] {
  const future = rows.filter((r) => r.date !== null && lastShowDay(r.date, r.endDate) >= today);
  const past = rows.filter((r) => r.date !== null && lastShowDay(r.date, r.endDate) < today);
  const undated = rows.filter((r) => r.date === null);
  future.sort((a, b) => (a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : 0));
  past.sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : 0));

  const sections: TimelineSection<T>[] = [];
  const push = (key: string, label: string, row: T) => {
    const last = sections[sections.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else sections.push({ key, label, rows: [row] });
  };
  for (const r of [...future, ...past]) {
    const m = /^(\d{4})-(\d{2})/.exec(r.date!);
    if (!m) {
      push('tbd', 'No date yet', r);
      continue;
    }
    push(`${m[1]}-${m[2]}`, `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}`, r);
  }
  for (const r of undated) push('tbd', 'No date yet', r);
  return sections;
}

/**
 * The muted line under the "Shows" title, from the unfiltered rows:
 * "5 upcoming: 2 ticketed, 3 watching", "Nothing upcoming", "50 shows
 * since 2019", "No past shows yet".
 */
export function showsSummary(
  rows: { state: TimelineState; date: string | null }[],
  bucket: ShowsBucket,
): string {
  if (bucket === 'upcoming') {
    const ticketed = rows.filter((r) => r.state === 'ticketed').length;
    const watching = rows.filter((r) => r.state === 'watching').length;
    const total = ticketed + watching;
    if (total === 0) return 'Nothing upcoming';
    return `${total} upcoming: ${ticketed} with tickets, ${watching} watching`;
  }
  const past = rows.filter((r) => r.state === 'past');
  if (past.length === 0) return 'No past shows yet';
  const years = past
    .map((r) => (r.date ? Number(r.date.slice(0, 4)) : NaN))
    .filter((y) => Number.isFinite(y));
  const since = years.length > 0 ? ` since ${Math.min(...years)}` : '';
  return `${plural(past.length, 'show')}${since}`;
}

export interface MonthCount {
  /** 0 = January. */
  month: number;
  /** "J", "F", ... */
  initial: string;
  count: number;
}

/**
 * Twelve month buckets for the stats chart. With a `year`, counts that
 * year's shows; without one, counts every dated show by calendar month.
 */
export function showsByMonth(
  rows: { date: string | null }[],
  year: number | null,
): MonthCount[] {
  const counts = new Array<number>(12).fill(0);
  for (const r of rows) {
    const m = r.date ? /^(\d{4})-(\d{2})/.exec(r.date) : null;
    if (!m) continue;
    if (year !== null && Number(m[1]) !== year) continue;
    const idx = Number(m[2]) - 1;
    if (idx >= 0 && idx < 12) counts[idx] = (counts[idx] ?? 0) + 1;
  }
  return counts.map((count, month) => ({
    month,
    initial: MONTH_NAMES[month]!.charAt(0),
    count,
  }));
}

/** "Sunday, Feb 7": the heading over a selected calendar day's shows. */
export function dayHeading(iso: string): string {
  const d = localDay(iso);
  const weekday = d.toLocaleDateString('en-US', { weekday: 'long' });
  return `${weekday}, ${MONTH_NAMES[d.getMonth()]!.slice(0, 3)} ${d.getDate()}`;
}

/** "Sun Feb 7" for the action-sheet header; "Date to be announced" without a date. */
export function shortDayLabel(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return 'Date to be announced';
  const d = localDay(iso);
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
  return `${weekday} ${MONTH_NAMES[d.getMonth()]!.slice(0, 3)} ${d.getDate()}`;
}
