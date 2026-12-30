export function countdown(date: string | Date): string {
  // Returns "12 days", "3 weeks", "tomorrow", "today", etc.
  const target = new Date(date);
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return `${Math.abs(diffDays)} days ago`;
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'tomorrow';
  if (diffDays < 7) return `${diffDays} days`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)} months`;
  return `${Math.floor(diffDays / 365)} years`;
}

export function formatShowDate(date: string | Date): string {
  return new Date(date).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatYear(date: string | Date): number {
  return new Date(date).getFullYear();
}

export function isDatePast(date: string | Date): boolean {
  const d = parseLocalDate(date);
  d.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d < today;
}

// ---------------------------------------------------------------------------
// Show-day timing. Show rows only carry a calendar date: no start time is
// stored, so nothing here (or in the UI) may assume one. A show's day runs
// from local midnight until SHOW_DAY_ROLLOVER_HOUR the next morning, so a
// late set still counts as tonight after midnight.
// ---------------------------------------------------------------------------

export const SHOW_DAY_ROLLOVER_HOUR = 4;
/** From this hour the day of a show reads "Tonight" rather than "Today". */
export const TONIGHT_FROM_HOUR = 17;

function startOfLocalDay(date: string | Date): Date | null {
  const d = new Date(parseLocalDate(date));
  if (isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

// Whole calendar days from `nowMs` to a show date, negative once it's gone.
// Before the rollover hour yesterday's show still counts as today (0).
export function showDaysAway(
  date: string | Date | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!date) return null;
  const day = startOfLocalDay(date);
  if (!day) return null;
  const now = new Date(nowMs);
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  // Round: a DST change makes one day 23 or 25 hours long.
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  return days === -1 && now.getHours() < SHOW_DAY_ROLLOVER_HOUR ? 0 : days;
}

// "Tonight" in the evening and the small hours, "Today" the rest of the day.
export function showDayWord(nowMs: number = Date.now()): 'Today' | 'Tonight' {
  const hour = new Date(nowMs).getHours();
  return hour >= TONIGHT_FROM_HOUR || hour < SHOW_DAY_ROLLOVER_HOUR ? 'Tonight' : 'Today';
}

// True from the start of the show's (first) day, and for every past date.
// The gate for "you were there" actions: adding photos and "I went".
export function hasShowDayArrived(
  date: string | Date | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const days = showDaysAway(date, nowMs);
  return days != null && days <= 0;
}

// The same gate for a server that doesn't know the user's time zone: true
// once the day has begun anywhere on Earth (UTC+14). The apps apply the
// exact local rule before they offer the action.
export function hasShowDayArrivedAnywhere(
  date: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!date) return false;
  return new Date(nowMs + 14 * 60 * 60 * 1000).toISOString().slice(0, 10) >= date.slice(0, 10);
}

// True once the show's day is over (SHOW_DAY_ROLLOVER_HOUR the next morning).
export function isShowEffectivelyPast(
  date: string | Date | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const days = showDaysAway(date, nowMs);
  return days != null && days < 0;
}

// Whether a show belongs at the top of Home as today's show: its day has
// come and isn't over. A festival counts on every day it runs. State past
// counts too, because "I went" or the nightly job (which runs at midnight on
// the US west coast) can set it while the night is still going.
export function isOnToday(
  show: { state: string; kind: string; date: string | null; endDate?: string | null },
  nowMs: number = Date.now(),
): boolean {
  if (show.state !== 'ticketed' && show.state !== 'past') return false;
  const last = show.kind === 'festival' ? (show.endDate ?? show.date) : show.date;
  return hasShowDayArrived(show.date, nowMs) && !isShowEffectivelyPast(last, nowMs);
}

// The show Home leads with today, if there is one. One already marked Went
// makes way for one still to come, then the earliest wins (of those marked
// Went, the latest: tonight's concert over a running festival). After midnight last
// night's show stays up, marked Went or not, rather than the next evening's.
export function pickShowOnToday<
  T extends { state: string; kind: string; date: string | null; endDate?: string | null },
>(shows: readonly T[], nowMs: number = Date.now()): T | null {
  const now = new Date(nowMs);
  const smallHours = now.getHours() < SHOW_DAY_ROLLOVER_HOUR;
  const midnight = new Date(nowMs).setHours(0, 0, 0, 0);
  // Compared left to right; the lowest leads.
  const rank = (show: T): [number, number, number] => {
    const start = startOfLocalDay(show.date!)!.getTime();
    return [Number(smallHours && start === midnight), Number(show.state === 'past'), show.state === 'past' ? -start : start];
  };
  let best: { show: T; rank: [number, number, number] } | null = null;
  for (const show of shows) {
    if (!isOnToday(show, nowMs)) continue;
    const r = rank(show);
    const diff = best ? r.map((v, i) => v - best!.rank[i]).find((d) => d !== 0) ?? 0 : -1;
    if (diff < 0) best = { show, rank: r };
  }
  return best?.show ?? null;
}

// Display-level state: a ticketed show whose (last) day is over
// reads as 'past' even though the nightly DB transition hasn't run
// yet. Watching shows are left alone — an unconfirmed show isn't logged
// as attended; the nightly job deletes expired ones instead.
export function effectiveShowState<S extends string>(
  state: S,
  lastDay: string | Date | null | undefined,
  nowMs: number = Date.now(),
): S | 'past' {
  if (state !== 'ticketed') return state;
  return isShowEffectivelyPast(lastDay, nowMs) ? 'past' : state;
}

// Row-mapping convenience for list screens: returns the same row unless the
// effective state differs (so referential equality is preserved for memos).
export function applyEffectiveShowState<
  T extends { state: string; date: string | null; endDate?: string | null },
>(row: T, nowMs: number = Date.now()): T {
  const eff = effectiveShowState(row.state, row.endDate ?? row.date, nowMs);
  if (eff === row.state) return row;
  return { ...row, state: eff };
}

// Convert Date to setlist.fm format dd-MM-yyyy. ISO date strings (YYYY-MM-DD)
// are zone-less calendar dates and must not go through `new Date`, which parses
// them as UTC midnight and shifts the day in zones west of UTC.
export function toSetlistFmDate(date: string | Date): string {
  if (typeof date === 'string') {
    const [y, m, d] = date.slice(0, 10).split('-');
    return `${d}-${m}-${y}`;
  }
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

// ---------------------------------------------------------------------------
// Display formatters used by the web app's detail pages and rows.
//
// Date strings without an explicit time are anchored to local midnight by
// appending T00:00:00. This avoids the "off by one day" timezone bug that
// `new Date('2024-01-01')` causes (it gets parsed as UTC midnight).
// ---------------------------------------------------------------------------

// Parse a zone-less calendar date (YYYY-MM-DD) at local midnight. Bare
// `new Date('2024-01-01')` parses as UTC midnight, which shifts the day in
// zones west of UTC — exported so callers comparing show dates against
// `new Date()` (today) don't reintroduce that bug.
export function parseLocalDate(date: string | Date): Date {
  if (date instanceof Date) return date;
  return new Date(date.includes('T') ? date : `${date}T00:00:00`);
}

// "Jan 1, 2024" — used on artist and venue detail pages.
export function formatDateMedium(
  date: string | Date | null | undefined,
  fallback = '—',
): string {
  if (!date) return fallback;
  return parseLocalDate(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

// "Monday, January 1, 2024" — used on the show detail page hero.
export function formatDateLong(
  date: string | Date | null | undefined,
  fallback = 'Date TBD',
): string {
  if (!date) return fallback;
  return parseLocalDate(date).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

// "Monday, January 1 - Tuesday, January 2, 2024" for multi-night runs.
export function formatDateRangeLong(
  startDate: string | Date | null | undefined,
  endDate: string | Date | null | undefined,
  fallback = 'Date TBD',
): string {
  if (!startDate) return fallback;
  if (!endDate || endDate === startDate) return formatDateLong(startDate, fallback);

  const start = parseLocalDate(startDate);
  const end = parseLocalDate(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return formatDateLong(startDate, fallback);
  }

  const startLabel = start.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const endLabel = end.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  return `${startLabel} - ${endLabel}`;
}

// Compact uppercase range used in chrome strips (e.g. the mobile show-detail
// eyebrow). Single date → "AUG 9, 2024". Same month → "AUG 9–11, 2024".
// Cross-month / cross-year fall through to the longer "AUG 30 – SEP 2, 2024"
// or "DEC 30, 2024 – JAN 2, 2025" forms so the year is never ambiguous.
export function formatDateRangeShort(
  startDate: string | Date | null | undefined,
  endDate: string | Date | null | undefined,
  fallback = 'DATE TBD',
): string {
  if (!startDate) return fallback;
  const start = parseLocalDate(startDate);
  if (isNaN(start.getTime())) return fallback;

  const startMonth = start
    .toLocaleDateString('en-US', { month: 'short' })
    .toUpperCase();
  const startDay = start.getDate();
  const startYear = start.getFullYear();
  const single = `${startMonth} ${startDay}, ${startYear}`;

  if (!endDate || endDate === startDate) return single;
  const end = parseLocalDate(endDate);
  if (isNaN(end.getTime())) return single;

  const endMonth = end
    .toLocaleDateString('en-US', { month: 'short' })
    .toUpperCase();
  const endDay = end.getDate();
  const endYear = end.getFullYear();
  if (end.getTime() <= start.getTime()) return single;

  if (startYear === endYear && start.getMonth() === end.getMonth()) {
    return `${startMonth} ${startDay}–${endDay}, ${startYear}`;
  }
  if (startYear === endYear) {
    return `${startMonth} ${startDay} – ${endMonth} ${endDay}, ${startYear}`;
  }
  return `${startMonth} ${startDay}, ${startYear} – ${endMonth} ${endDay}, ${endYear}`;
}

export interface DateParts {
  month: string;
  day: string;
  year: string;
  dow: string;
}

// Returns { month: 'JAN', day: '1', year: '2024', dow: 'Mon' } — canonical
// capitalization. Callers can lowercase any field if a specific style needs
// it (a handful of detail rows render dow lowercase).
export function formatDateParts(
  date: string | Date | null | undefined,
  fallback: DateParts = { month: 'TBD', day: '', year: '—', dow: 'date' },
): DateParts {
  if (!date) return fallback;
  const d = parseLocalDate(date);
  if (isNaN(d.getTime())) return fallback;
  return {
    month: d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    day: String(d.getDate()),
    year: String(d.getFullYear()),
    dow: d.toLocaleDateString('en-US', { weekday: 'short' }),
  };
}

// "Jan 1" — used by on-sale chips and announcement rails.
export function formatOnSaleDate(
  value: Date | string | null | undefined,
  fallback = '—',
): string {
  if (!value) return fallback;
  const d = typeof value === 'string' ? new Date(value) : value;
  if (isNaN(d.getTime())) return fallback;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Whole calendar days from now until `date` (negative if in the past).
export function daysUntil(date: string | Date | null | undefined): number {
  if (!date) return 0;
  const now = new Date();
  const d = parseLocalDate(date);
  return Math.ceil((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

const NEXT_SHOW_YEAR_AFTER_MS = 330 * 24 * 60 * 60 * 1000;

/**
 * A coming show in a list row: "Jun 23", with the year only when it is
 * eleven months or more away. Null for a missing or unreadable date.
 */
export function formatNextShow(
  date: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const day = parseLocalDate(date);
  return day.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(day.getTime() - nowMs < NEXT_SHOW_YEAR_AFTER_MS ? {} : { year: 'numeric' }),
  });
}
