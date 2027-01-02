/**
 * Shared types, constants, and pure helpers for the Shows list page.
 *
 * Lifted out of ShowsListView.tsx so the sub-component files
 * (StatsView, CalendarView, FilterBar, …) can share the ShowData
 * shape, the sort comparator, and the date/year helpers without
 * each redefining them.
 */


import { applyEffectiveShowState, isShowUnderWay, playsAt, type Attendance, type StagePlace } from "@showbook/shared";
import { toDateParts } from "@/lib/date-parts";
import type { ShowKind, ShowState } from "@/components/design-system";
import type { SortConfig as SortConfigBase } from "@/components/SortHeader";
import { compareNullable } from "@/lib/sort";
import { getHeadliner } from "@/lib/show-accessors";

export type ViewMode = "list" | "calendar" | "stats";

export type SortField =
  | "date"
  | "kind"
  | "headliner"
  | "venue"
  | "seat"
  | "paid"
  | "state";

export type SortConfig = SortConfigBase<SortField>;

export type CalView = "month" | "year";
export type StatsTimeframe = "year" | "5years" | "all";

export type ShowsListMode = "upcoming" | "logbook";

/** The `?view=` value on /shows. "past" is the URL word for the
 * `logbook` list mode. */
export type ShowsView = "upcoming" | "past";

export function parseShowsView(raw: string | string[] | undefined): ShowsView | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v === "upcoming" || v === "past" ? v : null;
}

export interface ShowData {
  id: string;
  kind: ShowKind;
  state: ShowState;
  attendance?: Attendance | null;
  ticketStatus?: "sold_out" | "cancelled" | null;
  date: string;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
  /** The stage it is on, when that isn't the venue's own. */
  place?: StagePlace | null;
  setlist: string[] | null;
  photos: string[] | null;
  ticketUrl: string | null;
  venue: {
    id: string;
    name: string;
    city: string;
    stateRegion?: string | null;
    country?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  showPerformers: {
    role: string;
    characterName: string | null;
    sortOrder: number;
    performer: {
      id: string;
      name: string;
      imageUrl: string | null;
    };
  }[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const KIND_ORDER: Record<ShowKind, number> = {
  concert: 0,
  theatre: 1,
  comedy: 2,
  festival: 3,
};

const STATE_ORDER: Record<ShowState, number> = {
  ticketed: 0,
  watching: 1,
  past: 2,
};

export const ALL_KINDS: ShowKind[] = ["concert", "theatre", "comedy", "festival"];

export const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const SHOW_LIST_GRID_TEMPLATE =
  "14px 32px 92px 104px 1.02fr 1.03fr 118px 0.15fr 64px 92px";

export const MODE_LABELS: Record<
  ShowsListMode,
  { title: string; emptyTitle: string; emptyBody: string }
> = {
  upcoming: {
    title: "Upcoming",
    emptyTitle: "Nothing on the horizon",
    emptyBody:
      "Add a show or browse Discover for upcoming events from venues and artists you follow.",
  },
  logbook: {
    title: "Past",
    emptyTitle: "Your history starts here",
    emptyBody:
      "Once your first show happens it'll move here automatically. Or import receipts from Gmail to backfill past shows.",
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Re-exported so the existing `toDateParts(show.date)` call sites in this
// folder keep reading naturally. The implementation (and the reason web
// title-cases the month) lives in `@/lib/date-parts`.
export { toDateParts };

/** The shows as they stand now. Only the browser's clock can say, so the server's HTML has the stored state. */
export const effectiveShows = (shows: ShowData[], hydrated: boolean, now: Date = new Date()): ShowData[] =>
  hydrated ? shows.map((s) => applyEffectiveShowState(s, now.getTime())) : shows;

export function defaultDirFor(field: SortField): "asc" | "desc" {
  return field === "date" || field === "paid" ? "desc" : "asc";
}

export function compareShows(a: ShowData, b: ShowData, sort: SortConfig): number {
  const flip = sort.dir === "desc" ? -1 : 1;
  switch (sort.field) {
    case "date":
      return flip * (new Date(a.date).getTime() - new Date(b.date).getTime());
    case "kind":
      return flip * (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
    case "state":
      return flip * (STATE_ORDER[a.state] - STATE_ORDER[b.state]);
    case "headliner":
      return flip * getHeadliner(a).localeCompare(getHeadliner(b));
    case "venue":
      return flip * playsAt(a).localeCompare(playsAt(b));
    case "seat":
      return (
        flip * compareNullable(a.seat, b.seat, (x, y) => x.localeCompare(y))
      );
    case "paid":
      return (
        flip *
        compareNullable(
          a.pricePaid != null ? parseFloat(a.pricePaid) : null,
          b.pricePaid != null ? parseFloat(b.pricePaid) : null,
          (x, y) => x - y,
        )
      );
  }
}

export function getNeighborhood(show: ShowData): string | undefined {
  const parts: string[] = [];
  if (show.venue.city) parts.push(show.venue.city);
  if (show.venue.stateRegion) parts.push(show.venue.stateRegion);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

export function getYear(dateStr: string): number {
  return new Date(dateStr + "T00:00:00").getFullYear();
}

export function getUniqueYears(shows: ShowData[]): number[] {
  const years = new Set(shows.map((s) => getYear(s.date)));
  return Array.from(years).sort((a, b) => b - a);
}

/**
 * Year chips for the logbook (Past) list: "All time", then the current
 * year and the two before it that have past shows, newest first, then
 * "older" when anything earlier exists. Only dated shows whose effective
 * state is past count, so an upcoming show can't add a future year the
 * list has nothing to show for.
 */
export function logbookYearButtons(shows: ShowData[], now: Date = new Date()): string[] {
  const years = getUniqueYears(
    shows.filter((s) => s.date && applyEffectiveShowState(s, now.getTime()).state === "past"),
  );
  const cutoff = now.getFullYear() - 2;
  const buttons = ["All time", ...years.filter((y) => y >= cutoff).map(String)];
  if (years.some((y) => y < cutoff)) buttons.push("older");
  return buttons;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

export function getFirstDayOfWeek(year: number, month: number): number {
  return new Date(year, month, 1).getDay();
}

// ---------------------------------------------------------------------------
// Datebook list helpers
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** Local-midnight Date for a calendar date (YYYY-MM-DD or a longer ISO string). */
/** Local midnight of the calendar day in `dateStr`. Reads only the
 *  YYYY-MM-DD part, so a UTC timestamp ("…T03:00:00Z") can't shift the day. */
function localDay(dateStr: string): Date {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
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
  if (isShowUnderWay(dateStr, endDate, today)) return "on now";
  const d = daysUntil(dateStr, today);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  if (d > 0) {
    if (d < 100) return `in ${d} days`;
    if (d < 345) return `in ${plural(Math.round(d / 30), "month")}`;
    return `in ${plural(Math.max(1, Math.round(d / 365)), "year")}`;
  }
  const n = -d;
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${plural(Math.round(n / 7), "week")} ago`;
  if (n < 345) return `${plural(Math.round(n / 30), "month")} ago`;
  return `${plural(Math.round(n / 365), "year")} ago`;
}

/** "3 days to Aug 9" for a multi-day show (inclusive day count), else null. */
export function spanLabel(
  date: string | null | undefined,
  endDate: string | null | undefined,
): string | null {
  if (!date || !endDate || endDate <= date) return null;
  const days = Math.round((localDay(endDate).getTime() - localDay(date).getTime()) / DAY_MS) + 1;
  const end = localDay(endDate);
  const month = MONTH_NAMES[end.getMonth()]!.slice(0, 3);
  return `${days} days to ${month} ${end.getDate()}`;
}

export interface MonthGroup<T> {
  /** "2026-02", or "tbd" for shows with no date. */
  key: string;
  /** "February 2026", or "No date yet". */
  label: string;
  items: T[];
}

/**
 * Splits an already-sorted list into runs that share a calendar month,
 * keeping the order. Shows with no date form their own run.
 */
export function groupByMonth<T extends { date: string | null }>(items: T[]): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  for (const item of items) {
    const m = item.date ? /^(\d{4})-(\d{2})/.exec(item.date) : null;
    const key = m ? `${m[1]}-${m[2]}` : "tbd";
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.items.push(item);
      continue;
    }
    const label = m ? `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}` : "No date yet";
    groups.push({ key, label, items: [item] });
  }
  return groups;
}

/** "Feb 14, 2025": a fixed date label that doesn't depend on today. */
export function shortDate(dateStr: string): string {
  const d = localDay(dateStr);
  return `${MONTH_NAMES[d.getMonth()]!.slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`;
}

/** One week's slice of a multi-day run inside a month grid. */
export interface WeekSpan {
  /** Row of the month grid (0 = the week holding the 1st). */
  week: number;
  /** First and last column, 0 = Sunday. */
  startCol: number;
  endCol: number;
  /** The run carries on before / after this slice. */
  continuesLeft: boolean;
  continuesRight: boolean;
}

/**
 * Splits a run from `startDate` to `endDate` (YYYY-MM-DD, inclusive) into
 * per-week slices of the month grid for (`year`, `month` 0-based). Works
 * in whole day-of-month numbers, never milliseconds, so DST days can't
 * duplicate or drop a column.
 */
export function weekSpans(
  startDate: string,
  endDate: string,
  year: number,
  month: number,
): WeekSpan[] {
  const key = (s: string) => Number(s.slice(0, 10).replace(/-/g, ""));
  const monthKey = (year * 100 + month + 1) * 100;
  const daysInMonth = getDaysInMonth(year, month);
  const startKey = key(startDate);
  const endKey = key(endDate);
  const monthStartKey = monthKey + 1;
  const monthEndKey = monthKey + daysInMonth;
  if (endKey < startKey || endKey < monthStartKey || startKey > monthEndKey) return [];
  const firstDay = startKey < monthStartKey ? 1 : startKey - monthKey;
  const lastDay = endKey > monthEndKey ? daysInMonth : endKey - monthKey;
  const firstDow = getFirstDayOfWeek(year, month);
  const out: WeekSpan[] = [];
  let day = firstDay;
  while (day <= lastDay) {
    const col = (firstDow + day - 1) % 7;
    const segEnd = Math.min(day + (6 - col), lastDay);
    out.push({
      week: Math.floor((firstDow + day - 1) / 7),
      startCol: col,
      endCol: col + (segEnd - day),
      continuesLeft: day > firstDay || startKey < monthStartKey,
      continuesRight: segEnd < lastDay || endKey > monthEndKey,
    });
    day = segEnd + 1;
  }
  return out;
}
