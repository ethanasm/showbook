"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { matchesSearchQuery } from "@showbook/shared";
import { SortHeader } from "@/components/SortHeader";
import { ListSearchBar } from "@/components/ListSearchBar";
import { EmptyState } from "@/components/design-system";
import { Music } from "lucide-react";
import { SpotifyImportModal } from "@/components/preferences/SpotifyImportModal";
import { FollowArtistSearch } from "@/components/discover/FollowArtistSearch";
import { SpotifyFollowRail } from "@/components/discover/SpotifyFollowRail";
import {
  type Announcement,
  type DiscoverSortConfig,
  type DiscoverSortField,
  type PendingIngestSnapshot,
  DISCOVER_DEFAULT_SORT,
  compareAnnouncements,
} from "./types";
import {
  type FeedFilter,
  FEED_FILTERS,
  buildDiscoverFeed,
  countByFilter,
  filterFromParam,
  feedCutoff,
  matchesFilter,
  paramForFilter,
  reasonsForFilter,
} from "./feed";
import { IngestStatusPoller } from "./IngestStatusPoller";
import { AnnouncementRow } from "./AnnouncementRow";
import { FollowingPanel } from "./FollowingPanel";
import "./discover.css";

const DIGEST_COPY = "daily digest · 08:00 ET";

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
const NEXT_DIGEST_COPY = "New shows appear after the next daily digest at 08:00 ET.";

const headerButtonStyle: React.CSSProperties = {
  fontFamily: "var(--font-geist-sans), sans-serif",
  fontSize: 11.5,
  padding: "6px 10px",
  border: "1px solid var(--rule)",
  background: "transparent",
  color: "var(--ink)",
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
};

const emptyCtaStyle: React.CSSProperties = {
  padding: "10px 18px",
  background: "var(--ink)",
  color: "var(--bg)",
  border: "none",
  borderRadius: 8,
  cursor: "pointer",
  fontFamily: "var(--font-geist-sans), sans-serif",
  fontSize: 11.5,
  fontWeight: 500,
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
};

const emptyCtaSecondaryStyle: React.CSSProperties = {
  ...emptyCtaStyle,
  background: "transparent",
  color: "var(--ink)",
  border: "1px solid var(--rule-strong)",
};

export default function DiscoverView({ today }: { today: string }) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [filter, setFilter] = useState<FeedFilter>(() => filterFromParam(tabParam));
  // Follow the URL while mounted: the Spotify importer soft-navigates to
  // /discover?tab=artists after an import, which reuses this view.
  useEffect(() => {
    setFilter(filterFromParam(tabParam));
  }, [tabParam]);

  const selectFilter = useCallback((next: FeedFilter) => {
    setFilter(next);
    // Keep ?tab= in step so the view is linkable. replaceState (not
    // router.replace) so a chip click doesn't re-run the server prefetch.
    const url = new URL(window.location.href);
    const param = paramForFilter(next);
    if (param) url.searchParams.set("tab", param);
    else url.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const watchedAnnouncementIds = trpc.discover.watchedAnnouncementIds.useQuery(
    undefined,
    { staleTime: 60_000 },
  );
  const [watchedIds, setWatchedIds] = useState<Set<string>>(new Set());
  // Seed the local watched set from the server so the yellow row + "Watching"
  // button persist when the user navigates back to Discover. Merge with any
  // optimistic local additions instead of replacing wholesale.
  useEffect(() => {
    const serverIds = watchedAnnouncementIds.data;
    if (!serverIds) return;
    setWatchedIds((prev) => {
      const next = new Set(prev);
      for (const id of serverIds) next.add(id);
      return next;
    });
  }, [watchedAnnouncementIds.data]);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sort, setSort] = useState<DiscoverSortConfig>(DISCOVER_DEFAULT_SORT);
  const [panelOpen, setPanelOpen] = useState(false);
  const [spotifyModalOpen, setSpotifyModalOpen] = useState(false);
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

  const utils = trpc.useUtils();

  // The feed is the union of these four. Each keeps its own server-side
  // filter + ordering; buildDiscoverFeed dedupes and re-sorts the union.
  const followedFeed = trpc.discover.followedFeed.useQuery(
    { limit: 100 },
    { staleTime: 60_000 },
  );
  const followedArtistsFeed = trpc.discover.followedArtistsFeed.useQuery(
    { limit: 100 },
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
  // header light up in the same render rather than waiting for the next
  // ingestStatus poll cycle.
  const handleSpotifyImported = useCallback(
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

  const closePanel = useCallback(() => setPanelOpen(false), []);

  function handleToggleWatch(announcementId: string, watching: boolean) {
    setWatchedIds((prev) => {
      const next = new Set(prev);
      if (watching) {
        next.add(announcementId);
      } else {
        next.delete(announcementId);
      }
      return next;
    });
  }

  const toggleSort = useCallback((field: DiscoverSortField) => {
    setSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { field, dir: "asc" },
    );
  }, []);

  const venueItems = followedFeed.data?.items as Announcement[] | undefined;
  const artistItems = followedArtistsFeed.data?.items as Announcement[] | undefined;
  const regionItems = nearbyFeed.data?.items as Announcement[] | undefined;
  const digestItems = digestFeed.data?.items as Announcement[] | undefined;

  // `today` comes from the server page so the first client render sorts
  // exactly like the server render did (a browser in another timezone
  // would otherwise reorder in-progress runs and fail hydration).

  // Each source is capped. Past the earliest last date of a capped source
  // the union would only hold the uncapped sources, so trim there.
  const cutoff = useMemo(() => {
    const capped: Announcement[][] = [];
    if (followedFeed.data?.nextCursor && venueItems) capped.push(venueItems);
    if (followedArtistsFeed.data?.nextCursor && artistItems) capped.push(artistItems);
    for (const regionId of Object.keys(nearbyFeed.data?.nextCursors ?? {})) {
      capped.push((regionItems ?? []).filter((a) => a.regionId === regionId));
    }
    return feedCutoff(capped, today);
  }, [
    followedFeed.data?.nextCursor,
    followedArtistsFeed.data?.nextCursor,
    nearbyFeed.data?.nextCursors,
    venueItems,
    artistItems,
    regionItems,
    today,
  ]);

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
        cutoff,
      ),
    [venueItems, artistItems, regionItems, digestItems, today, cutoff],
  );

  // Pinned search bar: free-text filter across headliner / support /
  // show name / festival name / venue. Festival names live in
  // `productionName`. Applied client-side to the already-loaded feed.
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

  const filterCounts = useMemo(() => countByFilter(searchedFeed), [searchedFeed]);

  const visibleItems = useMemo(
    () =>
      searchedFeed
        .filter((entry) => matchesFilter(entry, filter))
        .sort((a, b) => compareAnnouncements(a, b, sort, today)),
    [searchedFeed, filter, sort, today],
  );

  // Reset the feed scroll position whenever the visible list changes
  // wholesale (filter chip or search query). On desktop `.discover-feed` is
  // its own scroll container; on mobile-web a page-level ancestor scrolls —
  // reset whichever applies.
  const feedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = 0;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if (oy === "auto" || oy === "scroll") {
        p.scrollTop = 0;
        break;
      }
    }
  }, [filter, searchQuery]);

  const followedVenueCount = followedVenuesList.data?.length ?? 0;
  const followedArtistCount = followedArtistsList.data?.length ?? 0;
  const followingCount = followedVenueCount + followedArtistCount + activeRegions.length;
  const followsLoaded =
    !!followedVenuesList.data && !!followedArtistsList.data && !!preferences.data;
  const isLoading =
    followedFeed.isLoading ||
    followedArtistsFeed.isLoading ||
    nearbyFeed.isLoading ||
    digestFeed.isLoading;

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

  function renderEmpty() {
    const query = searchQuery.trim();
    if (query !== "") {
      return {
        title: "No matches",
        body: `No announcements match “${query}”`,
        action: null,
      };
    }
    const openPanelButton = (label: string) => (
      <button type="button" onClick={() => setPanelOpen(true)} style={emptyCtaStyle}>
        {label}
      </button>
    );
    const spotifyButton = (
      <button
        type="button"
        onClick={() => setSpotifyModalOpen(true)}
        style={emptyCtaSecondaryStyle}
      >
        <Music size={13} />
        Import from Spotify
      </button>
    );
    if (followsLoaded && followingCount === 0) {
      return {
        title: "Nothing followed yet",
        body: "Discover lists upcoming shows from the venues, artists and regions you follow, and the daily digest emails you what's new at 08:00 ET.",
        action: (
          <div className="discover-empty__actions">
            {openPanelButton("Start following")}
            {spotifyButton}
          </div>
        ),
      };
    }
    switch (filter) {
      case "new":
        return {
          title: "Nothing new today",
          body: `Today's daily digest had nothing new for you. ${NEXT_DIGEST_COPY}`,
          action: null,
        };
      case "venues":
        return followedVenueCount === 0
          ? {
              title: "Follow venues",
              body: "Follow a venue to see everything it announces.",
              action: openPanelButton("Follow a venue"),
            }
          : {
              title: "Nothing upcoming at your venues",
              body: `No upcoming shows at venues you follow. ${NEXT_DIGEST_COPY}`,
              action: null,
            };
      case "artists":
        return followedArtistCount === 0
          ? {
              title: "Follow artists",
              body: "Follow an artist to see their tour dates here, wherever they play.",
              action: (
                <div className="discover-empty__actions">
                  <FollowArtistSearch variant="cta" onFollowed={handleFollowChanged} />
                  {spotifyButton}
                </div>
              ),
            }
          : {
              title: "Nothing upcoming from your artists",
              body: `No upcoming shows from artists you follow yet. ${NEXT_DIGEST_COPY}`,
              action: null,
            };
      case "near-you":
        return activeRegions.length === 0
          ? {
              title: "Set your radius",
              body: "Follow a region to see shows at every venue near you.",
              action: openPanelButton("Follow a region"),
            }
          : {
              title: "Nothing near you yet",
              body: `No upcoming shows in the regions you follow. ${NEXT_DIGEST_COPY}`,
              action: null,
            };
      default:
        return {
          title: "Nothing upcoming yet",
          body: `Nothing upcoming from what you follow. ${NEXT_DIGEST_COPY}`,
          action: null,
        };
    }
  }

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div className="discover-list" aria-busy="true">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="discover-skeleton-row">
            <div style={{ height: 14, width: "40%", background: "var(--rule)" }} />
            <div style={{ height: 12, width: "65%", background: "var(--rule)" }} />
            <div style={{ height: 10, width: "25%", background: "var(--rule)" }} />
          </div>
        ))}
      </div>
    );
  } else if (visibleItems.length === 0) {
    const empty = renderEmpty();
    body = (
      <div className="discover-empty">
        <EmptyState
          kind="discover"
          title={empty.title}
          body={empty.body}
          action={empty.action}
        />
      </div>
    );
  } else {
    body = (
      <>
        <div className="discover-col-headers">
          <SortHeader<DiscoverSortField>
            field="showDate"
            label="Show date"
            sort={sort}
            onToggle={toggleSort}
          />
          <SortHeader<DiscoverSortField>
            field="kind"
            label="Kind"
            sort={sort}
            onToggle={toggleSort}
          />
          <SortHeader<DiscoverSortField>
            field="headliner"
            label="Headliner"
            sort={sort}
            onToggle={toggleSort}
          />
          <SortHeader<DiscoverSortField>
            field="venue"
            label="Venue"
            sort={sort}
            onToggle={toggleSort}
          />
          <div>Why</div>
          <SortHeader<DiscoverSortField>
            field="onSaleDate"
            label="On sale"
            sort={sort}
            onToggle={toggleSort}
          />
          <SortHeader<DiscoverSortField>
            field="onSaleStatus"
            label="Status"
            sort={sort}
            onToggle={toggleSort}
          />
          <div />
        </div>
        <div data-testid="discover-feed-rows">
          {visibleItems.map((item) => (
            <AnnouncementRow
              key={item.id}
              announcement={item}
              reasons={reasonsForFilter(item.reasons, filter)}
              isNew={item.isNew}
              isWatching={watchedIds.has(item.id)}
              onToggleWatch={handleToggleWatch}
            />
          ))}
        </div>
        <div className="discover-footer">
          <span>
            {cutoff
              ? `showing shows through ${formatCutoff(cutoff)} · later ones appear as these pass`
              : "past shows drop off after their date · no dismiss needed"}
          </span>
          <span className="discover-footer__right">{DIGEST_COPY} &middot; email</span>
        </div>
      </>
    );
  }

  return (
    <div className="discover-page">
      {/* Hidden poller — single source of truth for ingest status across
          venues, performers, and regions. */}
      <IngestStatusPoller onUpdate={handleIngestUpdate} />

      {/* Header */}
      <header className="discover-header">
        <div>
          <div className="discover-header__subtitle">
            {visibleItems.length} upcoming &middot; {DIGEST_COPY}
          </div>
          <h1 className="discover-header__title">Discover</h1>
        </div>
        <div className="discover-header__actions">
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            title="The venues, artists and regions this feed is built from"
            aria-haspopup="dialog"
            aria-expanded={panelOpen}
            style={headerButtonStyle}
          >
            Following
            {followsLoaded && (
              <span className="discover-header__count">{followingCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSpotifyModalOpen(true)}
            title="Import the artists you follow on Spotify"
            style={headerButtonStyle}
          >
            <Music size={11} color="var(--accent-strong)" />
            Import from Spotify
          </button>
          <button
            type="button"
            className="discover-refresh-btn"
            onClick={() => refreshNow.mutate()}
            disabled={refreshInFlight}
            title="Pull the latest events from Ticketmaster + scraped venues for everything you follow"
            style={{
              ...headerButtonStyle,
              color: refreshInFlight ? "var(--muted)" : "var(--ink)",
              cursor: refreshInFlight ? "default" : "pointer",
            }}
          >
            {totalPending > 0 && (
              <span aria-hidden="true" className="discover-ingest-dot" />
            )}
            {refreshLabel}
          </button>
        </div>
      </header>
      {(ingestProgressLabel || refreshError) && (
        <div role="status" aria-live="polite" className="discover-status">
          {ingestProgressLabel && (
            <span aria-hidden="true" className="discover-ingest-dot" />
          )}
          {refreshError ?? ingestProgressLabel}
        </div>
      )}

      {/* Filter chips */}
      <div className="discover-filters" role="toolbar" aria-label="Filter the feed">
        {FEED_FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className={`discover-filter ${filter === key ? "discover-filter--active" : ""}`}
            aria-pressed={filter === key}
            data-testid={`discover-filter-${key}`}
            onClick={() => selectFilter(key)}
          >
            {label}
            {!isLoading && (
              <span className="discover-filter__count">{filterCounts[key]}</span>
            )}
          </button>
        ))}
      </div>

      {/* Pinned search bar — filters the feed by headliner / support /
          show name / festival name / venue. */}
      <ListSearchBar
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Search announcements…"
        testId="discover-search-input"
      />

      {filter === "artists" && <SpotifyFollowRail />}

      <div className="discover-main">
        <div className="discover-feed" ref={feedRef}>
          {body}
        </div>
      </div>

      <FollowingPanel
        open={panelOpen}
        onClose={closePanel}
        followedVenues={followedVenuesList.data ?? []}
        followedArtists={followedArtistsList.data ?? []}
        activeRegions={activeRegions}
        totalRegionCount={preferences.data?.regions?.length ?? 0}
        venueItems={venueItems}
        artistItems={artistItems}
        regionItems={regionItems}
        pendingVenueIds={pendingIngest.venueIds}
        pendingPerformerIds={pendingIngest.performerIds}
        pendingRegionIds={pendingIngest.regionIds}
        onImportSpotify={() => setSpotifyModalOpen(true)}
        onFollowChanged={handleFollowChanged}
      />
      <SpotifyImportModal
        open={spotifyModalOpen}
        onClose={() => setSpotifyModalOpen(false)}
        onImported={handleSpotifyImported}
      />
    </div>
  );
}
