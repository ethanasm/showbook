"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ListChecks, Music, RefreshCw, Search, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useWidthClass } from "@/lib/useWidthClass";
import {
  EMPTY_SELECTION,
  FACET_KEYS,
  applySelection,
  buildDiscoverFeed,
  describeSelection,
  effectiveShowDate,
  facetCounts,
  cutoffNote,
  feedCutoff,
  isEmptySelection,
  keepFollowed,
  matchesSearchQuery,
  reasonsForSelection,
  regionLabels,
  regionCutoffs,
  regionsByAnnouncement,
  selectionCutoff,
  selectionFromParams,
  selectionSummary,
  sortFacetOptions,
  writeSelectionParams,
  localToday,
  type DiscoverSelection,
  type FacetKey,
  type FeedCutoffs,
  type FeedEntry,
  DISCOVER_FEED_LIMIT,
  upcomingCount,
} from "@showbook/shared";
import { EmptyState } from "@/components/design-system";
import { Button } from "@/components/design-system/Button";
import { ArtistImportModal } from "@/components/preferences/ArtistImportModal";
import {
  enabledMusicServices,
  MUSIC_SERVICE_NAME,
  type MusicService,
} from "@/lib/account-access";
import { FollowArtistSearch } from "@/components/discover/FollowArtistSearch";
import { ARTIST_SOURCE } from "@/components/preferences/artist-import";
import { AppleMusicFollowRail } from "@/components/discover/AppleMusicFollowRail";
import { SpotifyFollowRail } from "@/components/discover/SpotifyFollowRail";
import { useAccountAccess } from "@/lib/useAccountAccess";
import {
  type Announcement,
  type DiscoverSortConfig,
  type PendingIngestSnapshot,
  DISCOVER_DEFAULT_SORT,
  compareAnnouncements,
} from "./types";
import { IngestStatusPoller } from "./IngestStatusPoller";
import { AnnouncementRow } from "./AnnouncementRow";
import { FromAlert } from "./FromAlert";
import {
  FollowingPanel,
  type FollowingPresentation,
  type FollowingSection,
} from "./FollowingPanel";
import { DayStrip, addDays } from "./DayStrip";
import { DiscoverMenu } from "./DiscoverMenu";
import { CityPrompt } from "@/components/CityPrompt";
import { Filters, type FilterOption } from "./Filters";
import { openGlobalSearch, focusHeaderSearch, setPageSearch } from "@/components/GlobalSearch";
import "./discover.css";

const DIGEST_COPY = "daily email · every morning";

/** "2027-01-20" → "Jan 20, 2027", read as a calendar date (no timezone shift). */
function formatCutoff(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "2026-12-10" → "Thursday, December 10" (plus the year when it isn't this year). */
function formatDayHeading(date: string, today: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** The bar, and the day strip, which pins on its own on compact widths. */
function pinnedParts(bar: HTMLElement): HTMLElement[] {
  return [bar, ...bar.querySelectorAll<HTMLElement>(".discover-days")];
}

/** How far down the page scroller the pinned parts reach once stuck; 0 when nothing sticks. */
function pinnedHeight(bar: HTMLElement): number {
  let height = 0;
  for (const el of pinnedParts(bar)) {
    const style = getComputedStyle(el);
    if (style.position !== "sticky") continue;
    height = Math.max(height, (parseFloat(style.top) || 0) + el.offsetHeight);
  }
  return height;
}

const NEXT_DIGEST_COPY = "New shows are added every morning.";

/** Every sort the old column headers offered, as one menu. */
const SORT_OPTIONS: { value: string; label: string; sort: DiscoverSortConfig }[] = [
  { value: "showDate:asc", label: "Soonest first", sort: { field: "showDate", dir: "asc" } },
  { value: "showDate:desc", label: "Latest first", sort: { field: "showDate", dir: "desc" } },
  { value: "onSaleDate:asc", label: "On sale, soonest", sort: { field: "onSaleDate", dir: "asc" } },
  { value: "onSaleDate:desc", label: "On sale, latest", sort: { field: "onSaleDate", dir: "desc" } },
  { value: "onSaleStatus:asc", label: "Status, announced first", sort: { field: "onSaleStatus", dir: "asc" } },
  { value: "onSaleStatus:desc", label: "Status, cancelled first", sort: { field: "onSaleStatus", dir: "desc" } },
  { value: "headliner:asc", label: "Artist, A to Z", sort: { field: "headliner", dir: "asc" } },
  { value: "headliner:desc", label: "Artist, Z to A", sort: { field: "headliner", dir: "desc" } },
  { value: "venue:asc", label: "Venue, A to Z", sort: { field: "venue", dir: "asc" } },
  { value: "venue:desc", label: "Venue, Z to A", sort: { field: "venue", dir: "desc" } },
  { value: "kind:asc", label: "Kind", sort: { field: "kind", dir: "asc" } },
  { value: "kind:desc", label: "Kind, reversed", sort: { field: "kind", dir: "desc" } },
];

const sortValue = (s: DiscoverSortConfig) => `${s.field}:${s.dir}`;

const PRESENTATION: Record<ReturnType<typeof useWidthClass>, FollowingPresentation> = {
  wide: "side",
  expanded: "float",
  medium: "sheet",
  compact: "sheet",
};

export default function DiscoverView({ today: serverToday }: { today: string }) {
  // The server knows the visitor's day from a cookie. On the very first page
  // load, or the first after changing time zone, it doesn't yet.
  const [today, setToday] = useState(serverToday);

  const searchParams = useSearchParams();
  const widthClass = useWidthClass();
  // What the filters ask for. Picks the user no longer follows are dropped
  // below, once the follow lists are in.
  const [requested, setRequested] = useState<DiscoverSelection>(() =>
    selectionFromParams((name) => searchParams.get(name)),
  );
  // Follow the URL while mounted: the Spotify importer soft-navigates to
  // /discover?tab=artists after an import, which reuses this view.
  useEffect(() => {
    setRequested(selectionFromParams((name) => searchParams.get(name)));
  }, [searchParams]);

  // Keep the URL in step so the view is linkable. replaceState (not
  // router.replace) so a filter doesn't re-run the server prefetch.
  const select = useCallback((next: DiscoverSelection) => {
    setRequested(next);
    const url = new URL(window.location.href);
    writeSelectionParams(url.searchParams, next);
    // Commas between ids read better unescaped, and are allowed in a query.
    url.search = url.search.replaceAll("%2C", ",");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  const clearFilters = useCallback(() => select(EMPTY_SELECTION), [select]);

  const watchedAnnouncementIds = trpc.discover.watchedAnnouncementIds.useQuery(
    undefined,
    { staleTime: 60_000 },
  );
  const watchedIds = useMemo(
    () => new Set(watchedAnnouncementIds.data ?? []),
    [watchedAnnouncementIds.data],
  );
  const savedShows = trpc.discover.savedShows.useQuery();
  const savedById = useMemo(
    () => new Map((savedShows.data ?? []).map((s) => [s.announcementId, s])),
    [savedShows.data],
  );
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sort, setSort] = useState<DiscoverSortConfig>(DISCOVER_DEFAULT_SORT);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelSection, setPanelSection] = useState<FollowingSection>("venues");
  // `?following=artists` (Settings, the digest email) opens the Following
  // panel on that list. The param is dropped so closing the panel sticks.
  useEffect(() => {
    const wanted = searchParams.get("following");
    if (wanted === null) return;
    setPanelSection(wanted === "artists" || wanted === "regions" ? wanted : "venues");
    setPanelOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("following");
    window.history.replaceState(window.history.state, "", url);
  }, [searchParams]);
  const [importFrom, setImportFrom] = useState<MusicService | null>(null);
  // The import entry points stay out until the access query answers.
  const access = useAccountAccess();
  const importServices = enabledMusicServices(access);
  const [pendingIngest, setPendingIngest] = useState<{
    venueIds: Set<string>;
    performerIds: Set<string>;
    regionIds: Set<string>;
  }>(() => ({
    venueIds: new Set(),
    performerIds: new Set(),
    regionIds: new Set(),
  }));
  const [peakPending, setPeakPending] = useState(0);
  const followingButtonRef = useRef<HTMLButtonElement>(null);

  const utils = trpc.useUtils();
  useEffect(() => {
    const local = localToday();
    if (local === serverToday) return;
    setToday(local);
    void utils.discover.invalidate();
  }, [serverToday, utils]);

  // The feed is the union of these four. Each keeps its own server-side
  // filter + ordering; buildDiscoverFeed dedupes and re-sorts the union.
  const followedFeed = trpc.discover.followedFeed.useQuery(
    { limit: DISCOVER_FEED_LIMIT },
    { staleTime: 60_000 },
  );
  const followedArtistsFeed = trpc.discover.followedArtistsFeed.useQuery(
    { limit: DISCOVER_FEED_LIMIT },
    { staleTime: 60_000 },
  );
  const nearbyFeed = trpc.discover.nearbyFeed.useQuery({}, { staleTime: 60_000 });
  // Today's daily-digest snapshot: drives the "New" marker and filter.
  const digestFeed = trpc.discover.digestFeed.useQuery(undefined, {
    staleTime: 60_000,
  });

  const followedVenuesList = trpc.venues.followed.useQuery(undefined, {
    staleTime: 60_000,
  });
  const followedArtistsList = trpc.performers.followed.useQuery(undefined, {
    staleTime: 60_000,
  });
  const preferences = trpc.preferences.get.useQuery();

  const handleIngestUpdate = useCallback(
    (pending: PendingIngestSnapshot) => {
      setPendingIngest((prev) => {
        const sameVenues =
          prev.venueIds.size === pending.venueIds.length &&
          pending.venueIds.every((id) => prev.venueIds.has(id));
        const samePerformers =
          prev.performerIds.size === pending.performerIds.length &&
          pending.performerIds.every((id) => prev.performerIds.has(id));
        const sameRegions =
          prev.regionIds.size === pending.regionIds.length &&
          pending.regionIds.every((id) => prev.regionIds.has(id));
        if (sameVenues && samePerformers && sameRegions) return prev;
        return {
          venueIds: new Set(pending.venueIds),
          performerIds: new Set(pending.performerIds),
          regionIds: new Set(pending.regionIds),
        };
      });
    },
    [],
  );

  const totalPending =
    pendingIngest.venueIds.size +
    pendingIngest.performerIds.size +
    pendingIngest.regionIds.size;

  // Peak watermark of the current "ingest burst": rises as new jobs appear,
  // resets to 0 when everything finishes. Drives the X/Y progress label.
  useEffect(() => {
    setPeakPending((prev) => {
      if (totalPending === 0) return 0;
      return Math.max(prev, totalPending);
    });
  }, [totalPending]);

  const ingestProgressLabel =
    totalPending === 0
      ? null
      : peakPending > 1
        ? `Loading shows… ${Math.max(0, peakPending - totalPending)}/${peakPending} done`
        : "Loading shows…";

  const activeRegions = useMemo(
    () => preferences.data?.regions?.filter((r) => r.active) ?? [],
    [preferences.data],
  );
  const pausedRegions = useMemo(
    () => preferences.data?.regions?.filter((r) => !r.active) ?? [],
    [preferences.data],
  );
  const followedVenues = followedVenuesList.data;
  const followedArtists = followedArtistsList.data;
  const followedIds = useMemo(
    () => ({
      venues: followedVenues && new Set(followedVenues.map((v) => v.id)),
      artists: followedArtists && new Set(followedArtists.map((a) => a.id)),
      regions: preferences.data && new Set(activeRegions.map((r) => r.id)),
    }),
    [followedVenues, followedArtists, preferences.data, activeRegions],
  );
  const selection = useMemo(
    () => keepFollowed(requested, followedIds),
    [requested, followedIds],
  );
  const filtered = !isEmptySelection(selection);

  const refreshNow = trpc.discover.refreshNow.useMutation({
    meta: { errorToast: false },
    onSuccess: (data) => {
      const enqueued = data.enqueuedVenues + data.enqueuedPerformers;
      // Seed the watermark with the enqueue count so progress reflects
      // jobs that finish before the first poll captures them.
      if (enqueued > 0) {
        setPeakPending((prev) => Math.max(prev, enqueued));
      }
      // Refresh ingestStatus immediately; the poller picks up pending jobs
      // and lights up the loading indicators within ~one round-trip.
      utils.discover.ingestStatus.invalidate();
      setRefreshError(null);
    },
    onError: (err) => {
      setRefreshError(err.message);
      setTimeout(() => setRefreshError(null), 6000);
    },
  });

  // Seed the pending-ingest set with newly-imported performer IDs the moment
  // import completes, so per-artist loading dots and the "Loading shows…"
  // status light up in the same render rather than waiting for the next
  // ingestStatus poll cycle.
  const handleArtistsImported = useCallback(
    ({ performerIds }: { count: number; performerIds: string[] }) => {
      if (performerIds.length === 0) return;
      setPendingIngest((prev) => {
        const next = new Set(prev.performerIds);
        for (const id of performerIds) next.add(id);
        return { ...prev, performerIds: next };
      });
      setPeakPending((prev) => prev + performerIds.length);
    },
    [],
  );

  const handleFollowChanged = useCallback(() => {
    // The poller picks up the new follow's ingest within ~one round-trip.
    utils.discover.ingestStatus.invalidate();
  }, [utils]);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
    // Focus goes back to the button that opened the panel. A frame later,
    // so it lands after the sheet's own focus restore.
    requestAnimationFrame(() => followingButtonRef.current?.focus());
  }, []);

  // Written straight to the cached list, so a show watched and then stopped
  // stays stopped when the user leaves and comes back.
  const watchedCache = utils.discover.watchedAnnouncementIds;
  const handleToggleWatch = useCallback(
    (announcementId: string, watching: boolean) => {
      watchedCache.setData(undefined, (prev) => {
        const others = (prev ?? []).filter((id) => id !== announcementId);
        return watching ? [...others, announcementId] : others;
      });
    },
    [watchedCache],
  );

  const venueItems = followedFeed.data?.items as Announcement[] | undefined;
  const artistItems = followedArtistsFeed.data?.items as Announcement[] | undefined;
  const regionItems = nearbyFeed.data?.items as Announcement[] | undefined;
  const digestItems = digestFeed.data?.items as Announcement[] | undefined;

  // `today` comes from the server page so the first client render sorts
  // exactly like the server render did (a browser in another timezone
  // would otherwise reorder in-progress runs and fail hydration).

  // Each source is capped; selectionCutoff decides what that means for the
  // list being shown.
  const cutoffs = useMemo<FeedCutoffs>(
    () => ({
      venues: followedFeed.data?.nextCursor ? feedCutoff([venueItems ?? []], today) : null,
      artists: followedArtistsFeed.data?.nextCursor
        ? feedCutoff([artistItems ?? []], today)
        : null,
      regions: regionCutoffs(
        regionItems ?? [],
        Object.keys(nearbyFeed.data?.nextCursors ?? {}),
        activeRegions,
        today,
      ),
    }),
    [
    followedFeed.data?.nextCursor,
    followedArtistsFeed.data?.nextCursor,
    nearbyFeed.data?.nextCursors,
    venueItems,
    artistItems,
    regionItems,
    activeRegions,
    today,
    ],
  );
  const cutoff = selectionCutoff(selection, cutoffs);

  const feed = useMemo(
    () =>
      buildDiscoverFeed(
        {
          venue: venueItems,
          artist: artistItems,
          region: regionItems,
          digest: digestItems,
        },
        today,
        {
          venueIds: followedIds.venues,
          performerIds: followedIds.artists,
          regions: preferences.data && activeRegions,
        },
      ),
    [
      venueItems,
      artistItems,
      regionItems,
      digestItems,
      today,
      followedIds,
      preferences.data,
      activeRegions,
    ],
  );

  // Free-text filter across headliner / support / show name / festival
  // name / venue. Festival names live in `productionName`. Applied
  // client-side to the already-loaded feed.
  const searchedFeed = useMemo(() => {
    if (searchQuery.trim() === "") return feed;
    return feed.filter((a) =>
      matchesSearchQuery(searchQuery, [
        a.headliner,
        a.productionName,
        a.venue.name,
        a.venue.city,
        ...(a.support ?? []),
      ]),
    );
  }, [feed, searchQuery]);

  const regionMemberships = useMemo(
    () => regionsByAnnouncement([...feed, ...(regionItems ?? [])], activeRegions),
    [feed, regionItems, activeRegions],
  );
  const countOf = (sel: DiscoverSelection) =>
    applySelection(searchedFeed, sel, regionMemberships, cutoffs, today).length;
  const newCount = useMemo(
    () => countOf({ ...selection, newOnly: true }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- countOf closes over exactly these
    [searchedFeed, selection, regionMemberships, cutoffs, today],
  );

  // Each menu lists what the user follows, counted against the search, New
  // and the other two menus.
  const menus = useMemo<Record<FacetKey, { any: number; options: FilterOption[] }>>(() => {
    const countsFor = (key: FacetKey) =>
      facetCounts(searchedFeed, selection, key, regionMemberships, cutoffs, today);
    const venueCounts = countsFor("venues");
    const artistCounts = countsFor("artists");
    const regionCounts = countsFor("regions");
    const labels = regionLabels(activeRegions);
    return {
      venues: {
        any: venueCounts.any,
        options: sortFacetOptions(
          (followedVenues ?? []).map((v) => ({
            id: v.id,
            label: v.name,
            detail: v.city,
            count: venueCounts.byId.get(v.id) ?? 0,
            pending: pendingIngest.venueIds.has(v.id),
          })),
        ),
      },
      artists: {
        any: artistCounts.any,
        options: sortFacetOptions(
          (followedArtists ?? []).map((a) => ({
            id: a.id,
            label: a.name,
            count: artistCounts.byId.get(a.id) ?? 0,
            pending: pendingIngest.performerIds.has(a.id),
          })),
        ),
      },
      regions: {
        any: regionCounts.any,
        options: activeRegions.map((r) => ({
          id: r.id,
          label: labels.get(r.id) ?? r.cityName,
          detail: `Within ${r.radiusMiles} mi`,
          count: regionCounts.byId.get(r.id) ?? 0,
          pending: pendingIngest.regionIds.has(r.id),
        })),
      },
    };
  }, [
    searchedFeed,
    selection,
    regionMemberships,
    cutoffs,
    today,
    followedVenues,
    followedArtists,
    activeRegions,
    pendingIngest,
  ]);
  const nameOf = (key: FacetKey, id: string) =>
    menus[key].options.find((option) => option.id === id)?.label;

  const visibleItems = useMemo(
    () =>
      applySelection(searchedFeed, selection, regionMemberships, cutoffs, today).sort((a, b) =>
        compareAnnouncements(a, b, sort, today),
      ),
    [searchedFeed, selection, regionMemberships, cutoffs, sort, today],
  );

  // Sorted by show date, the list falls into one section per day. Any
  // other sort is one flat list.
  const byDay = sort.field === "showDate";
  const daySections = useMemo(() => {
    if (!byDay) return null;
    const sections: { date: string; items: FeedEntry<Announcement>[] }[] = [];
    for (const item of visibleItems) {
      const date = effectiveShowDate(item.showDate, today);
      const last = sections[sections.length - 1];
      if (last && last.date === date) last.items.push(item);
      else sections.push({ date, items: [item] });
    }
    return sections;
  }, [byDay, visibleItems, today]);

  // Day strip: jump to a day's section, or the next one with shows. A
  // non-date sort switches back to "Soonest first" first; the scroll then
  // happens once the sections exist.
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [pendingJump, setPendingJump] = useState<string | null>(null);
  const [jumpMessage, setJumpMessage] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const jumpToDay = useCallback(
    (date: string) => {
      setSelectedDay(date);
      if (sort.field !== "showDate" || sort.dir !== "asc") {
        setSort({ field: "showDate", dir: "asc" });
      }
      setPendingJump(date);
    },
    [sort],
  );

  // The strip marks the day being read: the one jumped to, until the list
  // scrolls on to another.
  const [dayInView, setDayInView] = useState<string | null>(null);
  const landedOn = useRef<string | null>(null);
  const readDayInView = useCallback((): string | null => {
    const bar = pinnedRef.current;
    const sections = feedRef.current?.querySelectorAll<HTMLElement>("[data-day]");
    if (!bar || !sections?.length) return null;
    const edge = Math.max(
      ...pinnedParts(bar)
        .filter((el) => getComputedStyle(el).position === "sticky")
        .map((el) => el.getBoundingClientRect().bottom),
      0,
    );
    let day = sections[0]!.dataset.day!;
    for (const section of sections) {
      if (section.getBoundingClientRect().top > edge + 8) break;
      day = section.dataset.day!;
    }
    return day;
  }, []);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const day = readDayInView();
      setDayInView(day);
      if (day !== landedOn.current) setSelectedDay(null);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(read);
    };
    setDayInView(readDayInView());
    // Capture: the page scrolls inside .app-shell__content.
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      cancelAnimationFrame(frame);
    };
  }, [readDayInView, daySections]);

  // On a phone the header's search button opens this page's own search.
  const compact = widthClass === "compact";
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const showSearch = !compact || searchOpen || searchQuery !== "";
  // Reset the feed scroll position whenever the visible list changes
  // wholesale (a filter or the search query). The page-level scroll
  // container (.app-shell__content) scrolls the feed.
  const feedRef = useRef<HTMLDivElement>(null);

  const followedVenueCount = followedVenues?.length ?? 0;
  const followedArtistCount = followedArtists?.length ?? 0;
  const followingCount = followedVenueCount + followedArtistCount + activeRegions.length;
  const followsLoaded =
    !!followedVenuesList.data && !!followedArtistsList.data && !!preferences.data;
  const isLoading =
    followedFeed.isLoading ||
    followedArtistsFeed.isLoading ||
    nearbyFeed.isLoading ||
    digestFeed.isLoading;

  // Someone who follows nothing yet: ask for a city, and keep the day strip,
  // filters and sort away until there is something to filter.
  const nothingFollowed =
    followsLoaded && followingCount === 0 && !isLoading && feed.length === 0 && !filtered;

  // With no list to search, the header's button keeps searching everything.
  const searchesPage = compact && !nothingFollowed;
  useEffect(() => {
    if (!searchesPage) return;
    setPageSearch(() => {
      setSearchOpen(true);
      // Already open: back to it. Otherwise it takes focus as it mounts.
      searchRef.current?.focus();
    });
    return () => setPageSearch(null);
  }, [searchesPage]);

  // The day strip and filters stay pinned to the top of the page scroller.
  // How far they reach once stuck (it changes with the width, the window
  // height and the jump message) goes into --discover-pinned-h, which the
  // feed's headings and controls take as scroll-margin, so a jumped-to
  // heading or a row reached by Tab is never left underneath the bar.
  const pinnedRef = useRef<HTMLDivElement>(null);
  const syncPinnedHeight = useCallback(() => {
    const bar = pinnedRef.current;
    const host = bar?.parentElement;
    if (!bar || !host) return;
    host.style.setProperty("--discover-pinned-h", `${pinnedHeight(bar)}px`);
  }, []);
  useEffect(() => {
    const bar = pinnedRef.current;
    if (!bar) return;
    syncPinnedHeight();
    // Resize covers the breakpoints where parts start or stop sticking,
    // which change no box size the observer would see.
    window.addEventListener("resize", syncPinnedHeight);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncPinnedHeight);
    for (const el of pinnedParts(bar)) observer?.observe(el);
    return () => {
      window.removeEventListener("resize", syncPinnedHeight);
      observer?.disconnect();
    };
  }, [syncPinnedHeight, nothingFollowed]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if (oy === "auto" || oy === "scroll") {
        if (p.scrollTop > el.offsetTop) p.scrollTop = 0;
        break;
      }
    }
    setJumpMessage(null);
    setSelectedDay(null);
  }, [requested, searchQuery]);

  const feedError =
    followedFeed.isError ||
    followedArtistsFeed.isError ||
    nearbyFeed.isError ||
    digestFeed.isError;

  // Runs once the feed has loaded and the sections exist. The messages say
  // "in this list" because a filter or search can hide shows on that day.
  useEffect(() => {
    if (!pendingJump || isLoading || !daySections || sort.dir !== "asc") return;
    setPendingJump(null);
    const target = daySections.find((s) => s.date >= pendingJump);
    if (!target) {
      setJumpMessage(`Nothing in this list on or after ${formatDayHeading(pendingJump, today)}.`);
      return;
    }
    setJumpMessage(
      target.date === pendingJump
        ? null
        : `Nothing in this list on ${formatDayHeading(pendingJump, today)}. Showing the next day with shows.`,
    );
    setScrollTarget(target.date);
  }, [pendingJump, isLoading, daySections, sort.dir, today]);

  // Scroll a render after the jump, once the message above has committed:
  // it sits in the pinned bar, so it changes how much of the list the bar
  // covers. The height is measured again first so the heading lands just
  // under the bar, not beneath it.
  useEffect(() => {
    if (!scrollTarget) return;
    setScrollTarget(null);
    syncPinnedHeight();
    const heading = document.getElementById(`discover-day-${scrollTarget}`);
    // The section, because its heading may be stuck to the top already.
    heading?.parentElement?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
    landedOn.current = readDayInView();
  }, [scrollTarget, syncPinnedHeight, readDayInView]);

  // A day choice belongs to the list it was made in: a new sort, filter or
  // search clears the pressed day and its message.
  useEffect(() => {
    if (sort.field !== "showDate" || sort.dir !== "asc") {
      setSelectedDay(null);
      setJumpMessage(null);
    }
  }, [sort]);

  // Refresh button stays "in progress" while either the mutation is
  // round-tripping or the ingest poller still sees pending jobs.
  const refreshInFlight = refreshNow.isPending || totalPending > 0;
  const refreshLabel =
    totalPending > 0
      ? peakPending > 1
        ? `Refreshing ${Math.max(0, peakPending - totalPending)}/${peakPending}`
        : "Refreshing…"
      : refreshNow.isPending
        ? "Refreshing…"
        : "Refresh";

  const presentation = PRESENTATION[widthClass];
  const menuActions = [
    {
      label: "Following",
      icon: <ListChecks size={18} aria-hidden="true" />,
      count: followsLoaded ? followingCount : undefined,
      onSelect: () => setPanelOpen(true),
    },
    ...importServices.map((service) => ({
      label: `Import from ${MUSIC_SERVICE_NAME[service]}`,
      icon: <Music size={18} aria-hidden="true" />,
      onSelect: () => setImportFrom(service),
    })),
    {
      label: refreshLabel,
      icon: <RefreshCw size={18} aria-hidden="true" />,
      disabled: refreshInFlight,
      onSelect: () => refreshNow.mutate(),
    },
  ];
  const panelBeside = panelOpen && presentation === "side";
  const tapForDetails = compact || widthClass === "medium";

  function renderEmpty() {
    const query = searchQuery.trim();
    const clearButton = (label: string) => (
      <Button variant="soft" onClick={clearFilters}>
        {label}
      </Button>
    );
    // "Nothing new at Punch Line": what the filters narrowed the list to.
    const scope = [selection.newOnly ? "new" : "", describeSelection(selection, nameOf)]
      .filter(Boolean)
      .join(" ");
    if (query !== "") {
      return filtered
        ? {
            title: "No matches",
            body: `Nothing ${scope} matches “${query}”`,
            action: clearButton("Search everything"),
          }
        : {
            title: "No matches",
            body: `No upcoming shows here match “${query}”`,
            action: (
              <Button variant="soft" onClick={openGlobalSearch}>
                Search all of Showbook
              </Button>
            ),
          };
    }
    const openPanelButton = (label: string, section: FollowingSection = "venues") => (
      <Button
        variant="ink"
        onClick={() => {
          setPanelSection(section);
          setPanelOpen(true);
        }}
      >
        {label}
      </Button>
    );
    const importButtons = importServices.map((service) => (
      <Button
        key={service}
        variant="soft"
        icon={<Music aria-hidden="true" />}
        onClick={() => setImportFrom(service)}
      >
        Import from {MUSIC_SERVICE_NAME[service]}
      </Button>
    ));
    if (followsLoaded && followingCount === 0) {
      return {
        title: "Or follow a venue or artist",
        body: "Discover lists their upcoming shows, and the daily email tells you what's new every morning.",
        action: (
          <div className="discover-empty__actions">
            {openPanelButton("Follow a venue")}
            {importButtons}
          </div>
        ),
      };
    }
    // Filtering by a kind of thing the user follows none of yet.
    if (selection.venues !== null && followedVenues?.length === 0) {
      return {
        title: "Follow venues",
        body: "Follow a venue to see everything it announces.",
        action: openPanelButton("Follow a venue"),
      };
    }
    if (selection.artists !== null && followedArtists?.length === 0) {
      return {
        title: "Follow artists",
        body: "Follow an artist to see their tour dates here, wherever they play.",
        action: (
          <div className="discover-empty__actions">
            <FollowArtistSearch variant="cta" onFollowed={handleFollowChanged} />
            {importButtons}
          </div>
        ),
      };
    }
    if (selection.regions !== null && preferences.data && activeRegions.length === 0) {
      return {
        title: "Set your radius",
        body: "Follow a region to see shows at every venue near you.",
        action: openPanelButton("Follow a region", "regions"),
      };
    }
    const picksLoading = FACET_KEYS.some((key) => {
      const facet = selection[key];
      return (
        Array.isArray(facet) &&
        menus[key].options.some((option) => option.pending && facet.includes(option.id))
      );
    });
    if (picksLoading) {
      return {
        title: `Loading shows ${describeSelection(selection, nameOf)}`,
        body: "They are still coming in, and appear here as they load.",
        action: clearButton("Clear filters"),
      };
    }
    if (selection.newOnly) {
      const onlyNew = isEmptySelection({ ...selection, newOnly: false });
      return {
        title: "Nothing new today",
        body: `Today had nothing new ${onlyNew ? "for you" : describeSelection(selection, nameOf)}. ${NEXT_DIGEST_COPY}`,
        action: onlyNew ? null : clearButton("Clear filters"),
      };
    }
    if (!filtered && totalPending > 0) {
      return {
        title: "Loading your shows",
        body: "They appear here as they come in. The first time takes a minute or two.",
        action: null,
      };
    }
    return filtered
      ? {
          title: "Nothing upcoming here",
          body: `No upcoming shows ${scope}. ${NEXT_DIGEST_COPY}`,
          action: clearButton("Clear filters"),
        }
      : {
          title: "Nothing upcoming yet",
          body: `Nothing upcoming from what you follow. ${NEXT_DIGEST_COPY}`,
          action: null,
        };
  }

  const renderRow = (item: FeedEntry<Announcement>) => (
    <AnnouncementRow
      key={item.id}
      announcement={item}
      reasons={reasonsForSelection(item.reasons, selection)}
      isNew={item.isNew}
      isWatching={watchedIds.has(item.id)}
      savedShow={savedById.get(item.id)}
      onToggleWatch={handleToggleWatch}
      today={today}
      showDate={!daySections}
      tapForDetails={tapForDetails}
    />
  );

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div className="discover-list discover-list--loading" aria-busy="true" aria-label="Loading shows">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="discover-skeleton-row">
            <span className="discover-skeleton-row__lines">
              <span />
              <span />
            </span>
          </div>
        ))}
      </div>
    );
  } else if (visibleItems.length === 0 && feedError) {
    body = (
      <div className="discover-empty">
        <EmptyState
          kind="discover"
          title="Couldn't load shows"
          body="Something went wrong loading Discover. Try Refresh, or reload the page."
          action={null}
        />
      </div>
    );
  } else if (visibleItems.length === 0) {
    const empty = renderEmpty();
    body = (
      <div className="discover-empty">
        {nothingFollowed && <CityPrompt onAdded={handleFollowChanged} />}
        <EmptyState
          kind="discover"
          title={empty.title}
          body={empty.body}
          action={empty.action}
        />
      </div>
    );
  } else {
    const tomorrow = addDays(today, 1);
    body = (
      <>
        {/* Zero height and pinned, so it stays on the current heading's line. */}
        <div className="discover-sortline">
          <label className="discover-sort">
            <span className="discover-sort__label" aria-hidden="true">
              {SORT_OPTIONS.find((o) => o.value === sortValue(sort))?.label ?? SORT_OPTIONS[0]?.label}
            </span>
            <ChevronDown aria-hidden="true" className="discover-sort__chevron" />
            <select
              aria-label="Sort the feed"
              value={sortValue(sort)}
              onChange={(e) => {
                const next = SORT_OPTIONS.find((o) => o.value === e.target.value);
                if (next) setSort(next.sort);
              }}
              className="discover-sort__select"
              data-testid="discover-sort"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="discover-list" data-testid="discover-feed-rows">
          {daySections
            ? daySections.map((section) => (
                <section
                  key={section.date}
                  data-day={section.date}
                  className="discover-day-section"
                  aria-labelledby={`discover-day-${section.date}`}
                >
                  <h2
                    id={`discover-day-${section.date}`}
                    className="discover-day-section__title"
                    tabIndex={-1}
                  >
                    {formatDayHeading(section.date, today)}
                    {(section.date === today || section.date === tomorrow) && (
                      <span className="discover-day-section__rel">
                        {section.date === today ? "Today" : "Tomorrow"}
                      </span>
                    )}
                  </h2>
                  <div className="discover-day-section__rows">
                    {section.items.map(renderRow)}
                  </div>
                </section>
              ))
            : (
              <section className="discover-day-section" aria-labelledby="discover-all-dates">
                <h2 id="discover-all-dates" className="discover-day-section__title">
                  All dates
                </h2>
                <div className="discover-day-section__rows">{visibleItems.map(renderRow)}</div>
              </section>
            )}
        </div>
        <footer className="discover-footer">
          <span>
            {cutoffNote(cutoff, formatCutoff) ??
              "Past shows drop off after their date. No dismiss needed."}
          </span>
          <span className="discover-footer__right">{DIGEST_COPY}</span>
        </footer>
      </>
    );
  }

  const closeSearch = () => {
    setSearchQuery("");
    setSearchOpen(false);
    // The field goes away on a phone, so focus goes back to what opened it.
    if (compact) focusHeaderSearch();
  };
  const filters = !nothingFollowed && (
    <Filters
      selection={selection}
      menus={menus}
      newCount={newCount}
      showCounts={!isLoading}
      sheet={compact}
      resultCount={visibleItems.length}
      onChange={select}
      onFollow={(facet) => {
        setPanelSection(facet);
        setPanelOpen(true);
      }}
    />
  );

  return (
    <div className={`discover-page${panelBeside ? " discover-page--with-panel" : ""}`}>
      {/* Hidden poller — single source of truth for ingest status across
          venues, performers, and regions. */}
      <IngestStatusPoller onUpdate={handleIngestUpdate} />

      <div className="discover-layout">
        <div className="discover-main">
          <header className="discover-header">
            <div className="discover-header__text">
              <h1 className="discover-header__title">Discover</h1>
              <p className="discover-header__subtitle">
                {isLoading ? " " : upcomingCount(visibleItems.length, cutoff.date)}
              </p>
            </div>
            {compact ? (
              <div className="discover-header__actions">
                {filters}
                <DiscoverMenu triggerRef={followingButtonRef} items={menuActions} />
              </div>
            ) : (
            <div className="discover-header__actions">
              <button
                ref={followingButtonRef}
                type="button"
                className={`dbk-chip discover-header__chip${panelOpen ? " dbk-chip--on" : ""}`}
                onClick={() => (panelOpen ? closePanel() : setPanelOpen(true))}
                title="The venues, artists and regions this feed is built from"
                aria-expanded={panelOpen}
                aria-haspopup={presentation === "side" ? undefined : "dialog"}
              >
                Following
                {followsLoaded && (
                  <span className="dbk-chip__count discover-header__count">{followingCount}</span>
                )}
              </button>
              {importServices.map((service) => (
                <button
                  key={service}
                  type="button"
                  className="dbk-chip discover-header__chip"
                  onClick={() => setImportFrom(service)}
                  title={`Import ${ARTIST_SOURCE[service]}`}
                >
                  <Music aria-hidden="true" className="discover-header__icon" />
                  Import from {MUSIC_SERVICE_NAME[service]}
                </button>
              ))}
              <button
                type="button"
                className="dbk-chip discover-header__chip discover-refresh-btn"
                onClick={() => refreshNow.mutate()}
                disabled={refreshInFlight}
                title="Pull the latest events from Ticketmaster for everything you follow"
              >
                {totalPending > 0 ? (
                  <span aria-hidden="true" className="discover-ingest-dot" />
                ) : (
                  <RefreshCw aria-hidden="true" className="discover-header__icon" />
                )}
                {refreshLabel}
              </button>
            </div>
            )}
          </header>
          {(ingestProgressLabel || refreshError) && (
            <div role="status" aria-live="polite" className="discover-status">
              {ingestProgressLabel && !refreshError && (
                <span aria-hidden="true" className="discover-ingest-dot" />
              )}
              {refreshError ?? ingestProgressLabel}
            </div>
          )}

          {/* Pinned under the top bar while the list scrolls, so another
              day is always in reach. The title row scrolls away. */}
          {!nothingFollowed && (
          <div className="discover-pinned" ref={pinnedRef} data-testid="discover-pinned">
            <DayStrip today={today} selected={selectedDay ?? dayInView} onJump={jumpToDay} />
            {/* Always mounted, so screen readers announce a new message. */}
            <p role="status" className={jumpMessage ? "discover-status" : "sr-only"}>
              {jumpMessage}
            </p>

            {showSearch && (
              <div className="discover-controls">
                <label className="discover-search">
                  <Search aria-hidden="true" className="discover-search__icon" />
                  <input
                    ref={searchRef}
                    type="search"
                    autoFocus={compact}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (compact && e.key === "Escape") closeSearch();
                    }}
                    placeholder="Search Discover"
                    aria-label="Search Discover"
                    data-testid="discover-search-input"
                    className="discover-search__input"
                  />
                  {(compact || searchQuery.length > 0) && (
                    <button
                      type="button"
                      className="discover-search__clear"
                      onClick={closeSearch}
                      aria-label={compact ? "Close search" : "Clear search"}
                      data-testid="discover-search-input-clear"
                    >
                      <X aria-hidden="true" />
                    </button>
                  )}
                </label>
                {!compact && filters}
              </div>
            )}
          </div>
          )}

          {filtered && !isLoading && (
            <p className="discover-summary" data-testid="discover-summary">
              {selectionSummary(visibleItems.length, selection, nameOf)}
              <button type="button" className="discover-summary__clear" onClick={clearFilters}>
                Clear filters
              </button>
            </p>
          )}

          {selection.artists !== null && access.spotify && <SpotifyFollowRail />}
          {selection.artists !== null && access.appleMusic && (
            <AppleMusicFollowRail onImport={() => setImportFrom("appleMusic")} />
          )}

          <FromAlert
            id={searchParams.get("show")}
            row={(item) => (
              <AnnouncementRow
                announcement={item}
                reasons={[]}
                isNew={false}
                isWatching={watchedIds.has(item.id)}
                savedShow={savedById.get(item.id)}
                onToggleWatch={handleToggleWatch}
                today={today}
                showDate
                tapForDetails={tapForDetails}
              />
            )}
          />

          <div className="discover-feed" ref={feedRef}>
            {body}
          </div>
        </div>

        {/* One instance at every width, so its tab and highlight survive a
            resize. Beside the list it is a grid column; the floating panel
            and the sheet are fixed / portalled and take no grid cell. */}
        <FollowingPanel
          open={panelOpen}
          presentation={presentation}
          section={panelSection}
          onSectionChange={setPanelSection}
          onClose={closePanel}
          followedVenues={followedVenuesList.data ?? []}
          followedArtists={followedArtistsList.data ?? []}
          activeRegions={activeRegions}
          pausedRegions={pausedRegions}
          venueItems={venueItems}
          artistItems={artistItems}
          regionItems={regionItems}
          pendingVenueIds={pendingIngest.venueIds}
          pendingPerformerIds={pendingIngest.performerIds}
          pendingRegionIds={pendingIngest.regionIds}
          importServices={importServices}
          onImport={(service) => {
            // Close the panel first so the import dialog owns Escape and focus.
            setPanelOpen(false);
            setImportFrom(service);
          }}
          onFollowChanged={handleFollowChanged}
        />
      </div>

      {importFrom && access[importFrom] && (
        <ArtistImportModal
          service={importFrom}
          onClose={() => setImportFrom(null)}
          onImported={handleArtistsImported}
        />
      )}
    </div>
  );
}
