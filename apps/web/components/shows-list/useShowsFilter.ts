"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ShowKind } from "@/components/design-system";
import { applyEffectiveShowState, matchesSearchQuery } from "@showbook/shared";
import { clampPage } from "@/lib/pagination";
import { trpc } from "@/lib/trpc";
import { renderClock, useHydrated } from "@/lib/useHydrated";
import {
  compareShows,
  defaultDirFor,
  logbookYearButtons,
  getYear,
  type CalView,
  type ShowData,
  type ShowsListMode,
  type SortConfig,
  type SortField,
  type StatsTimeframe,
  type ViewMode,
} from "./helpers";

interface UseShowsFilterArgs {
  mode: ShowsListMode;
  pageSize: number;
  /** The day the server rendered the page for (YYYY-MM-DD). */
  serverToday: string;
}

/**
 * Fields the pinned search bar matches a show against: production /
 * show name, tour name, venue name + city, and every performer's name
 * and (theatre) character name — so headliner, support, and cast are
 * all searchable. Festival names live in `productionName`.
 */
function showSearchFields(s: ShowData): (string | null)[] {
  return [
    s.productionName,
    s.tourName,
    s.venue.name,
    s.venue.city,
    ...s.showPerformers.flatMap((sp) => [sp.performer.name, sp.characterName]),
    s.date?.slice(0, 4) ?? null,
  ];
}

/**
 * Owns the year/kind/view-mode/sort/page state machine for the shows
 * list — the ~25 useState calls that were scattered across
 * `ShowsListView`. Also runs the two `shows.list` queries (filtered
 * + unfiltered) so the data flow stays in one place: `selectedYear`
 * → `yearFilter` → server query → `shows` → `filteredShows`. Returns
 * the resolved lists the page renders (`filteredShows`, `pagedShows`,
 * `dateTbdShows`, year/kind/state counts) alongside the setter
 * callbacks the toolbar UI uses to drive the filters.
 *
 * Resets `currentPage` to 0 whenever the year or kind filter changes
 * — kept inside the hook so the consumer can't forget the reset and
 * end up showing an empty page.
 */
export function useShowsFilter({ mode, pageSize, serverToday }: UseShowsFilterArgs) {
  const hydrated = useHydrated();
  const isUpcoming = mode === "upcoming";
  const isLogbook = mode === "logbook";

  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [selectedYear, setSelectedYear] = useState<string>("All time");
  const [selectedKind, setSelectedKind] = useState<ShowKind | null>(null);
  // Upcoming defaults to date-asc (next-up first); Logbook keeps date-desc.
  // Stats is past-context only — never an option on /upcoming.
  const [sort, setSort] = useState<SortConfig>({
    field: "date",
    dir: mode === "upcoming" ? "asc" : "desc",
  });
  // Sub-filter on /upcoming: All · Tickets · Watching. /logbook ignores it.
  const [upcomingFilter, setUpcomingFilter] = useState<"all" | "ticketed" | "watching">("all");
  // Free-text search across headliner / cast / support / venue / show name.
  const [searchQuery, setSearchQuery] = useState("");
  const [requestedPage, setCurrentPage] = useState(0);

  // Calendar state
  const [calView, setCalView] = useState<CalView>("month");
  const [calMonth, setCalMonth] = useState(new Date().getMonth());
  const [calYear, setCalYear] = useState(new Date().getFullYear());

  // Stats timeframe
  const [statsTimeframe, setStatsTimeframe] = useState<StatsTimeframe>("all");

  const toggleSort = useCallback((field: SortField) => {
    setSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { field, dir: defaultDirFor(field) },
    );
    setCurrentPage(0);
  }, []);

  // Explicit sort from the Shows list's Sort menu.
  const chooseSort = useCallback((next: SortConfig) => {
    setSort(next);
    setCurrentPage(0);
  }, []);

  // Reset page when filters change
  const prevFiltersRef = useRef({
    selectedYear,
    selectedKind: selectedKind ?? "",
    searchQuery,
    upcomingFilter,
  });
  useEffect(() => {
    const prev = prevFiltersRef.current;
    if (
      prev.selectedYear !== selectedYear ||
      prev.selectedKind !== (selectedKind ?? "") ||
      prev.searchQuery !== searchQuery ||
      prev.upcomingFilter !== upcomingFilter
    ) {
      setCurrentPage(0);
      prevFiltersRef.current = {
        selectedYear,
        selectedKind: selectedKind ?? "",
        searchQuery,
        upcomingFilter,
      };
    }
  }, [selectedYear, selectedKind, searchQuery, upcomingFilter]);

  // Year filter for the server-side `shows.list` query — undefined on
  // "All time" / "older" so the server returns everything and the
  // client narrows further.
  const yearFilter =
    selectedYear === "All time"
      ? undefined
      : selectedYear === "older"
        ? undefined
        : parseInt(selectedYear);

  const {
    data: allShows,
    isLoading,
    error,
  } = trpc.shows.list.useQuery(
    { year: yearFilter },
    { staleTime: 60_000 },
  );
  const { data: allShowsUnfilteredRaw } = trpc.shows.list.useQuery({}, { staleTime: 60_000 });

  // Effective state: a ticketed show reads as 'past' from 4 AM the
  // morning after, without waiting for the nightly DB transition. That
  // depends on the browser's clock, so the server's HTML has the stored state.
  const shows = useMemo(() => {
    const rows = (allShows ?? []) as ShowData[];
    return hydrated ? rows.map((s) => applyEffectiveShowState(s)) : rows;
  }, [allShows, hydrated]);
  const allShowsUnfiltered = useMemo(
    () => (allShowsUnfilteredRaw ?? []) as ShowData[],
    [allShowsUnfilteredRaw],
  );


  // Filtered shows. Mode-driven state filter is the primary cut:
  //   /upcoming → state IN ('watching','ticketed')
  //   /logbook  → state = 'past'
  // The watching/ticketed sub-filter on /upcoming narrows further; /logbook
  // keeps the existing year/kind filters.
  const filteredShows = useMemo(() => {
    let result = shows;

    if (isUpcoming) {
      result = result.filter(
        (s) => s.state === "watching" || s.state === "ticketed",
      );
      if (upcomingFilter !== "all") {
        result = result.filter((s) => s.state === upcomingFilter);
      }
    } else {
      result = result.filter((s) => s.state === "past");
    }

    if (isLogbook && selectedYear === "older") {
      const currentYear = new Date().getFullYear();
      result = result.filter((s) => s.date && getYear(s.date) < currentYear - 2);
    }

    if (selectedKind) {
      result = result.filter((s) => s.kind === selectedKind);
    }

    if (searchQuery.trim() !== "") {
      result = result.filter((s) => matchesSearchQuery(searchQuery, showSearchFields(s)));
    }

    result = [...result].sort((a, b) => compareShows(a, b, sort));

    return result;
  }, [shows, selectedKind, sort, selectedYear, isUpcoming, isLogbook, upcomingFilter, searchQuery]);

  // Date-TBD watching shows (no date set yet) deserve their own rail at
  // the top of /upcoming so users can pick a night. The main filteredShows
  // list below already includes them, but a dedicated rail signals they
  // need attention.
  const dateTbdShows = useMemo(() => {
    if (!isUpcoming) return [];
    return shows.filter((s) => s.state === "watching" && s.date === null);
  }, [shows, isUpcoming]);

  const totalPages = Math.ceil(filteredShows.length / pageSize);
  const currentPage = clampPage(requestedPage, totalPages);
  const pagedShows = filteredShows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  // Counts
  const totalShows = allShowsUnfiltered.length;
  const ticketedCount = shows.filter((s) => s.state === "ticketed").length;
  const watchingCount = shows.filter((s) => s.state === "watching").length;
  const pastCount = shows.filter((s) => s.state === "past").length;

  // Logbook year chips: past shows only, so an upcoming show can't add
  // a future year to the filter.
  const yearButtons = useMemo(
    () => logbookYearButtons(allShowsUnfiltered, renderClock(hydrated, serverToday)),
    [allShowsUnfiltered, hydrated, serverToday],
  );

  return {
    // queries
    isLoading, error,
    shows, allShowsUnfiltered,
    // view selection
    viewMode, setViewMode,
    // filters
    selectedYear, setSelectedYear,
    selectedKind, setSelectedKind,
    upcomingFilter, setUpcomingFilter,
    searchQuery, setSearchQuery,
    sort, toggleSort, setSort: chooseSort,
    currentPage, setCurrentPage,
    // calendar
    calView, setCalView,
    calMonth, setCalMonth,
    calYear, setCalYear,
    // stats
    statsTimeframe, setStatsTimeframe,
    // derived
    filteredShows, pagedShows, dateTbdShows,
    totalPages,
    yearButtons,
    totalShows, ticketedCount, watchingCount, pastCount,
  };
}
