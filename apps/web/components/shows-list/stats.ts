/**
 * Pure numbers behind the Shows → Stats view. Kept out of the component
 * so the arithmetic (timeframes, top lists, superlatives) is testable
 * without rendering. Only past shows count, the money included, as in the
 * phone's stats. Upcoming tickets are in the month chart alone.
 */

import { countsAsSeen } from "@showbook/shared";
import type { ShowKind } from "@/components/design-system";
import { getHeadliner, getHeadlinerId } from "@/lib/show-accessors";
import {
  ALL_KINDS,
  MONTH_NAMES,
  getNeighborhood,
  getYear,
  toDateParts,
  type ShowData,
  type StatsTimeframe,
} from "./helpers";

export interface RankedEntry {
  name: string;
  count: number;
  /** Artist or venue id, when the row can link somewhere. */
  id?: string;
  /** Second line: the artist's kind or the venue's neighbourhood. */
  detail: string;
  kind: ShowKind;
}

export interface Superlative {
  label: string;
  value: string;
  detail: string;
}

export interface ShowStats {
  timeframeLabel: string;
  total: number;
  totalSpent: number;
  avgPerShow: number;
  uniqueVenues: number;
  rotationVenues: number;
  uniqueArtists: number;
  newArtistsThisYear: number;
  /** Shows per month of the current year: attended, and still to come with tickets. */
  rhythm: { attended: number; ticketed: number }[];
  ytdShows: number;
  pace: number;
  topArtists: RankedEntry[];
  topVenues: RankedEntry[];
  kindMix: { kind: ShowKind; count: number; pct: number }[];
  superlatives: Superlative[];
}

const KIND_WORD: Record<ShowKind, string> = {
  concert: "Concert",
  theatre: "Theatre",
  comedy: "Comedy",
  festival: "Festival",
};

function price(s: ShowData): number {
  return s.pricePaid ? parseFloat(s.pricePaid) : 0;
}

function shortDate(date: string): string {
  const p = toDateParts(date);
  return `${p.month} ${p.day}`;
}

export function timeframeLabelFor(timeframe: StatsTimeframe, currentYear: number): string {
  if (timeframe === "year") return String(currentYear);
  if (timeframe === "5years") return `${currentYear - 4}–${currentYear}`;
  return "All time";
}

/** Formats a dollar total, shortening it to "$12.3k" when `short`. */
export function formatSpent(total: number, short: boolean): string {
  if (total <= 0) return "$0";
  if (short && total >= 10_000) return `$${(total / 1000).toFixed(1)}k`;
  return `$${Math.round(total).toLocaleString("en-US")}`;
}

export function computeStats(
  rawShows: ShowData[],
  timeframe: StatsTimeframe,
  now: Date = new Date(),
): ShowStats {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const inTimeframe = (s: ShowData) => {
    if (timeframe === "all") return true;
    if (!s.date) return false;
    const y = getYear(s.date);
    if (timeframe === "year") return y === currentYear;
    return y >= currentYear - 4;
  };
  const past = rawShows.filter((s) => s.state === "past");
  // A show they missed, sold or had cancelled isn't one they saw. What it cost is still spent.
  const seen = past.filter(countsAsSeen);
  const shows = seen.filter(inTimeframe);
  const total = shows.length;
  const totalSpent = past.filter(inTimeframe).reduce((sum, s) => sum + price(s), 0);
  const avgPerShow = total > 0 ? Math.round(shows.reduce((sum, s) => sum + price(s), 0) / total) : 0;

  const uniqueVenues = new Set(shows.map((s) => s.venue.name)).size;
  const performerNames = (list: ShowData[]) =>
    new Set(list.flatMap((s) => s.showPerformers.map((sp) => sp.performer.name)));
  const uniqueArtists = performerNames(shows).size;
  const thisYear = shows.filter((s) => s.date && getYear(s.date) === currentYear);
  // "New" means never seen before this year at all, so look at every show,
  // not only the ones inside the timeframe.
  const before = performerNames(
    seen.filter((s) => s.date && getYear(s.date) < currentYear),
  );
  const newArtistsThisYear = Array.from(performerNames(thisYear)).filter(
    (a) => !before.has(a),
  ).length;
  const rotationVenues = new Set(
    shows
      .filter((s) => {
        if (!s.date) return false;
        const y = getYear(s.date);
        return y >= currentYear - 1 && y <= currentYear;
      })
      .map((s) => s.venue.name),
  ).size;

  const upcomingThisYear = rawShows.filter(
    (s) => s.state === "ticketed" && countsAsSeen(s) && s.date && getYear(s.date) === currentYear,
  );
  const rhythm = MONTH_NAMES.map((_, i) => {
    const inMonth = (s: ShowData) => new Date(s.date + "T00:00:00").getMonth() === i;
    return {
      attended: thisYear.filter(inMonth).length,
      ticketed: upcomingThisYear.filter(inMonth).length,
    };
  });
  const ytdShows = thisYear.length;
  const pace = Math.round((ytdShows / (currentMonth + 1)) * 12);

  const artistMap = new Map<string, RankedEntry>();
  for (const s of shows) {
    const name = getHeadliner(s);
    const prev = artistMap.get(name);
    artistMap.set(name, {
      name,
      count: (prev?.count ?? 0) + 1,
      id: prev?.id ?? getHeadlinerId(s),
      detail: KIND_WORD[s.kind],
      kind: s.kind,
    });
  }
  const venueMap = new Map<string, RankedEntry>();
  for (const s of shows) {
    const prev = venueMap.get(s.venue.name);
    venueMap.set(s.venue.name, {
      name: s.venue.name,
      count: (prev?.count ?? 0) + 1,
      id: s.venue.id,
      detail: getNeighborhood(s) ?? "",
      kind: s.kind,
    });
  }
  const top = (m: Map<string, RankedEntry>) =>
    Array.from(m.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

  const kindCounts = new Map<ShowKind, number>();
  for (const s of shows) kindCounts.set(s.kind, (kindCounts.get(s.kind) ?? 0) + 1);
  const kindMix = ALL_KINDS.map((kind) => {
    const count = kindCounts.get(kind) ?? 0;
    return { kind, count, pct: total > 0 ? Math.round((count / total) * 100) : 0 };
  })
    .filter((k) => k.count > 0)
    .sort((a, b) => b.count - a.count);

  const priced = thisYear.filter((s) => price(s) > 0);
  const priciest = [...priced].sort((a, b) => price(b) - price(a))[0];
  const cheapest = [...priced].sort((a, b) => price(a) - price(b))[0];
  const monthCounts = new Map<number, number>();
  for (const s of thisYear) {
    const m = new Date(s.date + "T00:00:00").getMonth();
    monthCounts.set(m, (monthCounts.get(m) ?? 0) + 1);
  }
  const bestMonth = Array.from(monthCounts.entries()).sort((a, b) => b[1] - a[1])[0];
  const yearSpent = past
    .filter((s) => s.date && getYear(s.date) === currentYear)
    .reduce((sum, s) => sum + price(s), 0);

  const superlatives: Superlative[] = [
    {
      label: "Priciest",
      value: priciest ? `$${price(priciest).toFixed(0)}` : "--",
      detail: priciest ? `${getHeadliner(priciest)} · ${shortDate(priciest.date)}` : "",
    },
    {
      label: "Cheapest",
      value: cheapest ? `$${price(cheapest).toFixed(0)}` : "--",
      detail: cheapest ? `${getHeadliner(cheapest)} · ${shortDate(cheapest.date)}` : "",
    },
    {
      label: "Best month",
      value: bestMonth ? MONTH_NAMES[bestMonth[0]]! : "--",
      detail: bestMonth ? `${bestMonth[1]} show${bestMonth[1] === 1 ? "" : "s"}` : "",
    },
    {
      label: `${currentYear} spent`,
      value: yearSpent > 0 ? `$${yearSpent.toLocaleString("en-US")}` : "--",
      detail: `${thisYear.length} show${thisYear.length === 1 ? "" : "s"}`,
    },
  ];

  return {
    timeframeLabel: timeframeLabelFor(timeframe, currentYear),
    total,
    totalSpent,
    avgPerShow,
    uniqueVenues,
    rotationVenues,
    uniqueArtists,
    newArtistsThisYear,
    rhythm,
    ytdShows,
    pace,
    topArtists: top(artistMap),
    topVenues: top(venueMap),
    kindMix,
    superlatives,
  };
}
