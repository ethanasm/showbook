/**
 * Shared types, constants, and pure helpers for the Shows list page.
 *
 * Lifted out of ShowsListView.tsx so the sub-component files
 * (StatsView, CalendarView, FilterBar, …) can share the ShowData
 * shape, the sort comparator, and the date/year helpers without
 * each redefining them.
 */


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
  date: string;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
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
      return flip * a.venue.name.localeCompare(b.venue.name);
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
function localDay(dateStr: string): Date {
  const d = new Date(dateStr.length > 10 ? dateStr : `${dateStr}T00:00:00`);
  d.setHours(0, 0, 0, 0);
  return d;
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
 * "in 45 days", "tomorrow", "6 weeks ago", "4 months ago". Null when the
 * show has no date yet.
 */
export function relativeWhen(
  dateStr: string | null | undefined,
  today: Date = new Date(),
): string | null {
  if (!dateStr) return null;
  const d = daysUntil(dateStr, today);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  if (d > 0) {
    if (d < 100) return `in ${d} days`;
    if (d < 365) return `in ${plural(Math.round(d / 30), "month")}`;
    return `in ${plural(Math.round(d / 365), "year")}`;
  }
  const n = -d;
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${plural(Math.round(n / 7), "week")} ago`;
  if (n < 365) return `${plural(Math.round(n / 30), "month")} ago`;
  return `${plural(Math.round(n / 365), "year")} ago`;
}

/** "Festival, 3 days to Aug 9" fragment for a multi-day show, else null. */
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
