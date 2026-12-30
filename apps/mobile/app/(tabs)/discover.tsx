/**
 * Discover — bottom-nav tab.
 *
 * Mirrors the web Discover page (apps/web/app/(app)/discover/View.client.tsx):
 * one feed built from the venues, artists and regions the user follows, plus
 * today's daily-digest snapshot (the "New" filter), in day sections with a
 * day strip above. A Venue, Artist and Region menu narrow it; the merge and
 * the filter rules are shared with web (`@showbook/shared` discover-feed).
 *
 * The menus are sheets on phone and medium widths (`FilterSheet`). On tablet
 * the Following panel beside the list holds the same lists instead.
 *
 * Data: `useCachedQuery` against the procedures the web page calls, plus the
 * followed-list / preferences queries that fill the menus. Focus and
 * pull-to-refresh re-sync every feed.
 *
 * Discover feeds joined the offline warm-up scope on 2026-05-19 (see
 * `apps/mobile/CLAUDE.md` "Offline mode" + `lib/cache/warmup.ts`). The
 * screen-level offline gate stays as a safety net: when offline with truly
 * no cached rows (first-launch-before-online or a failed initial warmup) we
 * render `OfflineEmptyState`; otherwise cached rows from a prior online
 * session render so the user gets value when their connection drops.
 *
 * Empty-state note: this screen used to call `EmptyStateHero` (full-bleed
 * editorial card with GlowBackdrop + StackedCards + GradientEmphasis). That
 * stack repeatedly hit native-view registration issues on iOS (#263 dropped
 * SVG <Pattern>/<Mask>; the user still saw an "Unimplemented component:
 * <ViewManagerAdapter…>" red placeholder afterwards). Discover's empty
 * messages are informational, not editorial — the simple `EmptyState`
 * (plain View + Text + Pressable, no native plug-ins) is robust against the
 * same class of bugs and reads cleaner alongside the chip rail.
 */

import React from 'react';
import {
  View,
  Text,
  ScrollView,
  type ScrollViewInstance,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useFeedback } from '@/lib/feedback';
import {
  EMPTY_SELECTION,
  applySelection,
  buildDiscoverFeed,
  cutoffNote,
  describeSelection,
  facetCounts,
  feedCutoff,
  isEmptySelection,
  keepFollowed,
  matchesSearchQuery,
  regionLabels,
  regionCutoffs,
  regionsByAnnouncement,
  selectionCutoff,
  selectionSummary,
  sortFacetOptions,
  toggleFacetId,
  type DiscoverSelection,
  type Facet,
  type FacetKey,
  type FeedCutoffs,
  DISCOVER_FEED_LIMIT,
  upcomingCount,
} from '@showbook/shared';
import { ScreenWrapper } from '../../components/ScreenWrapper';
import { SearchBar } from '../../components/SearchBar';
import { EmptyState } from '../../components/EmptyState';
import { EmptyStateHero } from '../../components/design-system';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { AddToDiscoverSheet } from '../../components/discover/AddToDiscoverSheet';
import { UnfollowChipSheet } from '../../components/discover/UnfollowChipSheet';
import { DiscoverRow } from '../../components/discover/DiscoverRow';
import { type FacetOption } from '../../components/discover/FacetList';
import { FilterBar } from '../../components/discover/FilterBar';
import { FilterSheet } from '../../components/discover/FilterSheet';
import { DayStrip } from '../../components/discover/DayStrip';
import { FollowingPanel } from '../../components/discover/FollowingPanel';
import { RenameVenueSheet } from '../../components/RenameVenueSheet';
import { ContentColumn } from '../../components/design-system/ContentColumn';
import { useTheme } from '@/lib/theme';
import { LIST_ROW_GAP, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useContentColumnStyle, useLayout } from '@/lib/responsive';
import { useAuth } from '@/lib/auth';
import { useNetwork } from '@/lib/network';
import { hapticSelection } from '@/lib/haptics';
import { useQueryClient } from '@tanstack/react-query';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useCachedQuery, getCacheOutbox, invalidateDiscoverFeeds } from '@/lib/cache';
import { filterUpcomingAnnouncements } from '@/lib/discover/upcoming';
import { runOptimisticMutation } from '@/lib/mutations';
import { useIngestPolling } from '@/lib/discover/useIngestPolling';
import {
  dayStripDays,
  firstIndexOnOrAfter,
  formatShortDay,
  groupByDay,
  localIsoDay,
  sectionKeyOnOrAfter,
} from '@/lib/discover/day-sections';
import {
  WATCHED_IDS_CACHE_KEY,
  useToggleWatch,
} from '@/lib/discover-watch';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { KindFilterControl } from '../../components/KindFilterControl';
import { type KindFilterValue } from '../../components/KindFilterMenu';
import { tabBarScrollInset } from '../../components/TabBarSafeArea';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type FollowedFeed = RouterOutput<UtilsClient['discover']['followedFeed']['query']>;
type NearbyFeed = RouterOutput<UtilsClient['discover']['nearbyFeed']['query']>;
type FollowedVenues = RouterOutput<UtilsClient['venues']['followed']['query']>;
type FollowedPerformers = RouterOutput<UtilsClient['performers']['followed']['query']>;
type PreferencesPayload = RouterOutput<UtilsClient['preferences']['get']['query']>;
type WatchedIds = RouterOutput<UtilsClient['discover']['watchedAnnouncementIds']['query']>;
type DigestFeed = RouterOutput<UtilsClient['discover']['digestFeed']['query']>;
// The four feeds share the announcement columns; the digest adds
// `onSaleSoon`, the nearby feed the region that claimed the row. The nearby
// feed sends the fewest columns, so it is the common shape.
type AnnouncementItem = Omit<
  NearbyFeed['items'][number],
  'regionId' | 'regionCityName' | 'regionRadiusMiles'
> & {
  reason?: string;
  onSaleSoon?: boolean;
  regionId?: string | null;
};

// Cap rendered rows. The counts still reflect the full filtered set; only
// the DiscoverRow tree is sliced. With 800+ announcements rendered into a
// non-virtualized ScrollView the screen stalled for several seconds.
const PAGE_SIZE = 50;

const NO_ITEMS: AnnouncementItem[] = [];

export default function DiscoverScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { breakpoint } = useLayout();
  const isTablet = breakpoint === 'tablet';
  // The scroll body takes the same cap as the ContentColumn above it. It sits
  // on the content container rather than a wrapper View so the section
  // headers stay direct children (stickyHeaderIndices needs that).
  const columnStyle = useContentColumnStyle('list');
  const { token } = useAuth();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  // What the filters ask for. Picks the user no longer follows are dropped
  // below, once the follow lists are in.
  const [requested, setRequested] = React.useState<DiscoverSelection>(EMPTY_SELECTION);
  // The menu being shown: the sheet's kind, or the tablet panel's section.
  // Kept through the sheet's close animation.
  const [menu, setMenu] = React.useState<FacetKey>('venues');
  const [menuOpen, setMenuOpen] = React.useState(false);
  // The follow search, by what it follows. `followKind` outlives the sheet's
  // close animation the same way.
  const [followKind, setFollowKind] = React.useState<FacetKey>('venues');
  const [followOpen, setFollowOpen] = React.useState(false);
  const openFollow = (key: FacetKey): void => {
    setFollowKind(key);
    setFollowOpen(true);
  };
  // The followed entry whose action sheet (unfollow / rename) is open.
  const [actionsFor, setActionsFor] = React.useState<{
    kind: FacetKey;
    id: string;
    name: string;
  } | null>(null);
  // A venueId + its current (possibly aliased) display name, fed into the
  // shared `RenameVenueSheet`.
  const [renameVenue, setRenameVenue] = React.useState<{
    venueId: string;
    name: string;
  } | null>(null);

  // Kind filter — `all` shows everything the feed surfaces; the four
  // watchable kinds narrow the list. Driven by the dropdown opened from the
  // filter button next to search.
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');
  // Pinned search bar query — filters the feed in place.
  const [searchQuery, setSearchQuery] = React.useState('');

  // Render budget. Reset whenever a filter changes so a new list always
  // starts at page 1, and at its top rather than wherever the last one was
  // scrolled to.
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);
  const scrollRef = React.useRef<ScrollViewInstance>(null);
  React.useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [requested, kindFilter, searchQuery]);

  // While a background ingest job is in flight (new region just added, a
  // venue/artist follow whose first sync hasn't finished), poll
  // `discover.ingestStatus` and refetch the affected feed every few
  // seconds so the count grows as rows land in the DB. Without this the
  // user sees "8 venues" on cold launch and has to pull-to-refresh to
  // discover the real "800 venues" number. Mirrors the web
  // `IngestStatusPoller`.
  const ingestPolling = useIngestPolling({
    enabled: Boolean(token) && network.online,
  });

  // Limits match the web Discover queries (apps/web/app/(app)/discover):
  // the two followed feeds ask for DISCOVER_FEED_LIMIT, nearbyFeed takes
  // the server default.
  //
  // `refetchOnMount: 'always'` is load-bearing: the offline warm-up
  // (`lib/cache/warmup.ts`) pre-seeds these exact query keys with a
  // deliberately tiny snapshot (followedFeed `limit: 12`, nearbyFeed
  // `perRegionLimit: 8`) so a cold offline open renders something. That
  // `setQueryData` write is marked fresh, so without forcing a mount
  // refetch the default 30s `staleTime` would leave the screen pinned to
  // the warm-up placeholder — "8 venues" until the user pulled to refresh.
  // Forcing the refetch loads the full set (`perRegionLimit:
  // 2500`) automatically (the warm-up rows render instantly as a
  // placeholder while the background fetch runs).
  const followedVenuesQuery = useCachedQuery<FollowedFeed>({
    queryKey: ['mobile', 'discover', 'followedFeed'],
    queryFn: () => utils.client.discover.followedFeed.query({ limit: DISCOVER_FEED_LIMIT }),
    enabled: Boolean(token),
    refetchOnMount: 'always',
    refetchInterval: ingestPolling.intervals.venues,
  });

  const followedArtistsQuery = useCachedQuery<FollowedFeed>({
    queryKey: ['mobile', 'discover', 'followedArtistsFeed'],
    queryFn: () => utils.client.discover.followedArtistsFeed.query({ limit: DISCOVER_FEED_LIMIT }),
    enabled: Boolean(token),
    refetchOnMount: 'always',
    refetchInterval: ingestPolling.intervals.artists,
  });

  const nearbyQuery = useCachedQuery<NearbyFeed>({
    queryKey: ['mobile', 'discover', 'nearbyFeed'],
    queryFn: () => utils.client.discover.nearbyFeed.query({}),
    enabled: Boolean(token),
    refetchOnMount: 'always',
    refetchInterval: ingestPolling.intervals.nearby,
  });

  // The persisted daily-digest snapshot, behind the "New" filter. Read-only and
  // un-paginated (already capped at 50 by the digest job); no ingest poll
  // interval since the snapshot only refreshes when the job runs.
  const digestQuery = useCachedQuery<DigestFeed>({
    queryKey: ['mobile', 'discover', 'digestFeed'],
    queryFn: () => utils.client.discover.digestFeed.query(),
    enabled: Boolean(token),
    refetchOnMount: 'always',
  });

  // Followed-list queries seed chips with count=0 so a freshly-followed
  // venue / artist / region shows up before its first ingest lands.
  const followedVenuesList = useCachedQuery<FollowedVenues>({
    queryKey: ['mobile', 'venues', 'followed'],
    queryFn: () => utils.client.venues.followed.query(),
    enabled: Boolean(token),
  });

  const followedArtistsList = useCachedQuery<FollowedPerformers>({
    queryKey: ['mobile', 'artists', 'followed'],
    queryFn: () => utils.client.performers.followed.query(),
    enabled: Boolean(token),
  });

  const preferencesQuery = useCachedQuery<PreferencesPayload>({
    queryKey: ['mobile', 'preferences', 'get'],
    queryFn: () => utils.client.preferences.get.query(),
    enabled: Boolean(token),
  });
  // Row density mirrors the Shows / Home tabs — the server-synced
  // `preferences.compactMode` collapses announcement rows to the same
  // dense, single-glance treatment so Discover reads as the same row
  // family. Read it from the tRPC-native `preferences.get` query (the
  // key the Me-tab density toggle writes its optimistic update +
  // reconcile to, and that Home / Shows read) rather than the
  // mobile-prefixed `useCachedQuery` above — that cached copy is only
  // refreshed on Discover's own refetch, so toggling the setting from
  // the Me tab would leave Discover stale (compact-when-comfortable).
  // Falls back to comfortable until the query resolves.
  const densityPrefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: Boolean(token),
  });
  const compact = densityPrefsQuery.data?.preferences?.compactMode ?? false;

  // Watched-event set drives the per-row "Watching" indicator. Cached so a
  // cold offline open renders the correct state instead of flashing every
  // row back to "Follow" until the network round-trip lands.
  const watchedQuery = useCachedQuery<WatchedIds>({
    queryKey: WATCHED_IDS_CACHE_KEY,
    queryFn: () => utils.client.discover.watchedAnnouncementIds.query(),
    enabled: Boolean(token),
  });
  const watchedSet = React.useMemo(
    () => new Set(watchedQuery.data ?? []),
    [watchedQuery.data],
  );

  const onToggleWatch = useToggleWatch();

  const feedQueries = [followedVenuesQuery, followedArtistsQuery, nearbyQuery, digestQuery];

  // Auto-refresh on focus. Tab screens mount once and stay mounted, so
  // `refetchOnMount: 'always'` only fires on the very first visit — and even
  // that first fetch raced the offline warm-up, which could clobber the full
  // feed back down to its tiny snapshot (now blocked by `seedDiscoverFeed` in
  // warmup.ts). Refetching the feeds every time the tab regains focus
  // guarantees the full set loads in over the warm-up placeholder without a
  // manual pull-to-refresh — the behaviour the user expects and the same
  // pattern the Map tab uses. A "latest ref" (updated in a commit effect, not
  // during render) keeps the focus callback stable on `[token]` so it fires
  // on focus / sign-in rather than on every query-identity change.
  const refetchFeeds = (): void => {
    for (const query of feedQueries) void query.refetch();
  };
  const refetchFeedsRef = React.useRef(refetchFeeds);
  React.useEffect(() => {
    refetchFeedsRef.current = refetchFeeds;
  });
  useFocusEffect(
    React.useCallback(() => {
      if (!token) return;
      refetchFeedsRef.current();
    }, [token]),
  );

  // True while a feed is refetching in the background with rows already on
  // screen — the warm-up-placeholder → full-feed focus refetch, a
  // pull-to-refresh, or a re-fetch the ingest poll triggered. Drives the
  // inline "updating…" status so the count isn't silently stale while the
  // full set loads in over the small warm-up snapshot.
  const isBackgroundRefetching = feedQueries.some((q) => q.isFetching && !q.isLoading);

  const refreshControl = useThemedRefreshControl(isBackgroundRefetching, refetchFeeds);

  const searchAction = (
    <View style={styles.actions}>
      <KindFilterControl
        value={kindFilter}
        onChange={setKindFilter}
        testIDPrefix="discover"
      />
      <SearchTopBarAction testID="discover-search-button" />
      <MeTopBarAction />
    </View>
  );

  // Today as a string: the memos below only recompute when the date rolls.
  const today = localIsoDay(new Date());

  // Stale-cache guard: the offline-first cache can serve a weeks-old
  // payload (e.g. an expired session silently 401-ing every refetch),
  // so re-apply the server's upcoming window client-side before
  // anything derives from the rows — list, menu counts, header count.
  const upcoming = (items: AnnouncementItem[] | undefined): AnnouncementItem[] =>
    items ? filterUpcomingAnnouncements(items, today) : NO_ITEMS;
  const venueItems = React.useMemo(
    () => upcoming(followedVenuesQuery.data?.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `upcoming` closes over `today` only
    [followedVenuesQuery.data?.items, today],
  );
  const artistItems = React.useMemo(
    () => upcoming(followedArtistsQuery.data?.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `upcoming` closes over `today` only
    [followedArtistsQuery.data?.items, today],
  );
  const regionItems = React.useMemo(
    () => upcoming(nearbyQuery.data?.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `upcoming` closes over `today` only
    [nearbyQuery.data?.items, today],
  );
  const digestItems = React.useMemo(
    () => upcoming(digestQuery.data?.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `upcoming` closes over `today` only
    [digestQuery.data?.items, today],
  );

  const followedVenues = followedVenuesList.data;
  const followedArtists = followedArtistsList.data;
  const regions = preferencesQuery.data?.regions;
  const activeRegions = React.useMemo(
    () => regions?.filter((r) => r.active !== false),
    [regions],
  );
  const followedIds = React.useMemo(
    () => ({
      venues: followedVenues && new Set(followedVenues.map((v) => v.id)),
      artists: followedArtists && new Set(followedArtists.map((a) => a.id)),
      regions: activeRegions && new Set(activeRegions.map((r) => r.id)),
    }),
    [followedVenues, followedArtists, activeRegions],
  );
  // Something just followed is in the filter before the followed list
  // refetches with it; keep it there meanwhile.
  const [justFollowed, setJustFollowed] = React.useState<{ key: FacetKey; id: string } | null>(
    null,
  );
  const selection = React.useMemo(() => {
    const known = justFollowed && followedIds[justFollowed.key];
    return keepFollowed(
      requested,
      justFollowed && known
        ? { ...followedIds, [justFollowed.key]: new Set([...known, justFollowed.id]) }
        : followedIds,
    );
  }, [requested, followedIds, justFollowed]);
  const setFacet = (key: FacetKey, value: Facet): void =>
    setRequested({ ...selection, [key]: value });

  // Where each capped source stops; `selectionCutoff` decides what that
  // means for the list being shown.
  const cutoffs = React.useMemo<FeedCutoffs>(
    () => ({
      venues: followedVenuesQuery.data?.nextCursor ? feedCutoff([venueItems], today) : null,
      artists: followedArtistsQuery.data?.nextCursor ? feedCutoff([artistItems], today) : null,
      regions: regionCutoffs(
        regionItems,
        Object.keys(nearbyQuery.data?.nextCursors ?? {}),
        activeRegions ?? [],
        today,
      ),
    }),
    [
      followedVenuesQuery.data?.nextCursor,
      followedArtistsQuery.data?.nextCursor,
      nearbyQuery.data?.nextCursors,
      venueItems,
      artistItems,
      regionItems,
      activeRegions,
      today,
    ],
  );

  const feed = React.useMemo(
    () =>
      buildDiscoverFeed(
        { venue: venueItems, artist: artistItems, region: regionItems, digest: digestItems },
        today,
        {
          venueIds: followedIds.venues,
          performerIds: followedIds.artists,
          regions: activeRegions,
        },
      ),
    [venueItems, artistItems, regionItems, digestItems, today, followedIds, activeRegions],
  );
  const regionMemberships = React.useMemo(
    () => regionsByAnnouncement([...feed, ...regionItems], activeRegions ?? []),
    [feed, regionItems, activeRegions],
  );

  // Kind and free-text search (headliner / support / show or festival name /
  // venue name + city, as on the Shows tab) come first, so the menus count
  // what is left.
  const scopedFeed = React.useMemo(
    () =>
      feed.filter(
        (item) =>
          (kindFilter === 'all' || item.kind === kindFilter) &&
          (searchQuery.trim() === '' ||
            matchesSearchQuery(searchQuery, [
              item.headliner,
              item.productionName,
              item.venue.name,
              item.venue.city,
              ...(item.support ?? []),
            ])),
      ),
    [feed, kindFilter, searchQuery],
  );
  const filteredItems = React.useMemo(
    () => applySelection(scopedFeed, selection, regionMemberships, cutoffs, today),
    [scopedFeed, selection, regionMemberships, cutoffs, today],
  );
  const allCount = React.useMemo(
    () => applySelection(scopedFeed, EMPTY_SELECTION, regionMemberships, cutoffs, today).length,
    [scopedFeed, regionMemberships, cutoffs, today],
  );

  // Each menu lists everything followed, a just-followed entry included, so
  // it shows up (at 0) before its first ingest lands.
  const menus = React.useMemo<Record<FacetKey, { any: number; options: FacetOption[] }>>(() => {
    const countsFor = (key: FacetKey) =>
      facetCounts(scopedFeed, selection, key, regionMemberships, cutoffs, today);
    const venueCounts = countsFor('venues');
    const artistCounts = countsFor('artists');
    const regionCounts = countsFor('regions');
    const labels = regionLabels(activeRegions ?? []);
    return {
      venues: {
        any: venueCounts.any,
        options: sortFacetOptions(
          (followedVenues ?? []).map((v) => ({
            id: v.id,
            label: v.name,
            detail: v.city,
            count: venueCounts.byId.get(v.id) ?? 0,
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
          })),
        ),
      },
      regions: {
        any: regionCounts.any,
        options: (activeRegions ?? []).map((r) => ({
          id: r.id,
          label: labels.get(r.id) ?? r.cityName,
          detail: `Within ${r.radiusMiles} mi`,
          count: regionCounts.byId.get(r.id) ?? 0,
        })),
      },
    };
  }, [
    scopedFeed,
    selection,
    regionMemberships,
    cutoffs,
    today,
    followedVenues,
    followedArtists,
    activeRegions,
  ]);
  const nameOf = (key: FacetKey, id: string): string | undefined =>
    menus[key].options.find((option) => option.id === id)?.label;

  const followingCount =
    (followedVenues?.length ?? 0) + (followedArtists?.length ?? 0) + (activeRegions?.length ?? 0);
  const filtered = !isEmptySelection(selection);

  const hasFeedData = feedQueries.some((q) => q.data);
  const showOfflineEmpty = !network.online && !hasFeedData;
  // The feeds land one by one; the spinner stays only until there is a row
  // to show.
  const followLists = [followedVenuesList, followedArtistsList, preferencesQuery];
  const isLoading =
    feed.length === 0 && [...feedQueries, ...followLists].some((q) => q.isLoading);
  const failedQuery = feedQueries.find((q) => q.isError && !q.data);
  const isErrored = !isLoading && feed.length === 0 && failedQuery !== undefined;
  // Reserve the full-bleed onboarding hero for true first-run: no
  // announcements AND nothing followed AND no ingest job actually pending.
  // Once the user follows something or an ingest is reported in flight, the
  // summary's "discovering more shows…" status shows instead. We key off
  // `isAnyPending` (a reported pending job) rather than `isPolling` (which
  // is also true during the initial ingestStatus round-trip) so the hero
  // doesn't flicker on cold open.
  const isEmpty =
    !isLoading &&
    !isErrored &&
    feed.length === 0 &&
    followingCount === 0 &&
    !ingestPolling.isAnyPending;
  const filterCount = filteredItems.length;

  // True once we're past the loading / empty / error / offline gates and
  // actually rendering the feed. Drives the fixed summary bar (rendered
  // outside the ScrollView so the "N upcoming" count stays pinned) and the
  // sticky subheaders inside it.
  const showContent = !showOfflineEmpty && !isLoading && !isErrored && !isEmpty;

  // Day sections under a sticky heading, with the day strip above to jump
  // between them.
  const daySectionsAll = React.useMemo(
    () => groupByDay(filteredItems, today),
    [filteredItems, today],
  );
  const orderedItems = React.useMemo(
    () => daySectionsAll.flatMap((sec) => sec.items),
    [daySectionsAll],
  );
  const allDayKeys = React.useMemo(() => daySectionsAll.map((sec) => sec.key), [daySectionsAll]);
  const stripDays = React.useMemo(() => dayStripDays(today, allDayKeys), [today, allDayKeys]);

  const visibleItems = React.useMemo(
    () => orderedItems.slice(0, visibleCount),
    [orderedItems, visibleCount],
  );
  const remainingCount = Math.max(0, filterCount - visibleItems.length);
  const hasMore = remainingCount > 0;
  const cutoff = selectionCutoff(selection, cutoffs);
  const cutoffDate = cutoff.date;
  const note = cutoffNote(cutoff, formatShortDay);

  // Day strip → scroll to the first section on or after the picked day.
  // Section offsets come from each sticky header's onLayout; a jump past the
  // render budget grows the budget first and scrolls once the header lays
  // out.
  const [jumpDay, setJumpDay] = React.useState<string | null>(null);
  const sectionOffsets = React.useRef(new Map<string, number>());
  const pendingJump = React.useRef<string | null>(null);
  React.useEffect(() => {
    setJumpDay(null);
    pendingJump.current = null;
  }, [requested, kindFilter, searchQuery]);
  const onPickDay = (iso: string): void => {
    setJumpDay(iso);
    const key = sectionKeyOnOrAfter(allDayKeys, iso);
    if (!key) return;
    const index = firstIndexOnOrAfter(filteredItems, iso, today);
    if (index >= visibleCount) {
      setVisibleCount(Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE);
      pendingJump.current = key;
      return;
    }
    const y = sectionOffsets.current.get(key);
    if (y !== undefined) scrollRef.current?.scrollTo({ y, animated: true });
    else pendingJump.current = key;
  };
  const onSectionLayout = (key: string, y: number): void => {
    sectionOffsets.current.set(key, y);
    if (pendingJump.current === key) {
      pendingJump.current = null;
      scrollRef.current?.scrollTo({ y, animated: true });
    }
  };

  // Build the scrollable feed body as a flat sequence of direct ScrollView
  // children — [header, rows, header, rows, …] — so the day
  // subheaders can be pinned via `stickyHeaderIndices`: each header stays
  // put until the next one scrolls up to take its place.
  // "Nothing new at Punch Line": what the filters narrowed the list to.
  const scope = [selection.newOnly ? 'new' : '', describeSelection(selection, nameOf)]
    .filter(Boolean)
    .join(' ');
  let scrollBody: React.ReactNode = null;
  let stickyHeaderIndices: number[] | undefined;
  if (showContent) {
    if (filterCount === 0) {
      scrollBody = (
        <View style={styles.inlineEmpty}>
          <Text style={[styles.inlineEmptyText, { color: colors.muted }]}>
            {searchQuery.trim() !== ''
              ? `Nothing ${filtered ? `${scope} ` : ''}matches “${searchQuery.trim()}”.`
              : ingestPolling.isPolling
                ? 'Hang tight — pulling in shows for what you just followed.'
                : filtered
                  ? `No upcoming shows ${scope}. New ones land here automatically.`
                  : 'No upcoming announcements yet. New ones land here automatically.'}
          </Text>
          {filtered ? (
            <Pressable
              onPress={() => setRequested(EMPTY_SELECTION)}
              accessibilityRole="button"
              testID="discover-clear-filters"
              style={({ pressed }) => [
                styles.inlineEmptyButton,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
            >
              <Text style={[styles.loadMoreLabel, { color: colors.ink }]}>Clear filters</Text>
            </Pressable>
          ) : null}
        </View>
      );
    } else {
      const nodes: React.ReactNode[] = [];
      const sticky: number[] = [];
      groupByDay(visibleItems, today).forEach((section, i) => {
        sticky.push(nodes.length);
        nodes.push(
          <View
            key={`day-${section.key}`}
            testID={`discover-day-section-${i}`}
            onLayout={(e) => onSectionLayout(section.key, e.nativeEvent.layout.y)}
            style={[styles.sectionHeader, { backgroundColor: colors.bg }]}
          >
            <Text
              style={[styles.sectionHeading, { color: colors.ink }]}
              numberOfLines={1}
              accessibilityRole="header"
            >
              {section.heading}
            </Text>
            <Text style={[styles.sectionMeta, { color: colors.muted }]}>
              {section.items.length === 1 ? '1 show' : `${section.items.length} shows`}
            </Text>
          </View>,
        );
        nodes.push(
          <View key={`day-rows-${section.key}`} style={[styles.list, compact && styles.listCompact]}>
            {section.items.map((item) => (
              <DiscoverRow
                key={item.id}
                item={item}
                isWatching={watchedSet.has(item.id)}
                onToggleWatch={onToggleWatch}
                compact={compact}
              />
            ))}
          </View>,
        );
      });
      if (hasMore) {
        nodes.push(
          <LoadMoreButton
            key="load-more"
            remaining={remainingCount}
            pageSize={PAGE_SIZE}
            onPress={() => {
              hapticSelection();
              setVisibleCount((c) => c + PAGE_SIZE);
            }}
          />,
        );
      }
      if (!hasMore && note) {
        nodes.push(
          <Text key="cutoff" style={[styles.cutoff, { color: colors.muted }]}>
            {note}
          </Text>,
        );
      }
      scrollBody = nodes;
      stickyHeaderIndices = sticky;
    }
  }

  // Unfollow / remove one followed entry, after its action sheet.
  const performUnfollow = async (
    target: FacetKey,
    id: string,
    name: string,
  ): Promise<void> => {
    // Drop it from the filter too, so following it again later doesn't
    // bring an old pick back.
    setRequested((prev) => {
      const facet = prev[target];
      return Array.isArray(facet) && facet.includes(id)
        ? { ...prev, [target]: toggleFacetId(facet, id) }
        : prev;
    });
    try {
      if (target === 'venues') {
        const key = ['mobile', 'venues', 'followed'];
        const feedKey = ['mobile', 'discover', 'followedFeed'];
        await runOptimisticMutation({
          mutation: 'venues.unfollow',
          input: { venueId: id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.venues.unfollow.mutate(input),
          optimistic: {
            // Snapshot + prune the feed alongside the followed list, so
            // the venue's rows go with it rather than lingering until the
            // background refetch. Each announcement belongs to exactly one
            // venue, so pruning by venue id is unambiguous. A show inside
            // a followed region stays, from the nearby feed. A digest row
            // only this venue put there goes too (buildDiscoverFeed).
            snapshot: () => ({
              list: queryClient.getQueryData<{ id: string }[]>(key),
              feed: queryClient.getQueryData<FollowedFeed>(feedKey),
            }),
            apply: () => {
              queryClient.setQueryData<{ id: string }[]>(key, (prev) =>
                (prev ?? []).filter((v) => v.id !== id),
              );
              queryClient.setQueryData<FollowedFeed>(feedKey, (prev) =>
                prev
                  ? { ...prev, items: prev.items.filter((it) => it.venue.id !== id) }
                  : prev,
              );
            },
            rollback: (snap) => {
              queryClient.setQueryData(key, snap.list);
              queryClient.setQueryData(feedKey, snap.feed);
            },
          },
          reconcile: () => {
            invalidateDiscoverFeeds(queryClient);
            void utils.venues.list.invalidate();
          },
        });
      } else if (target === 'artists') {
        const key = ['mobile', 'artists', 'followed'];
        await runOptimisticMutation({
          mutation: 'performers.unfollow',
          input: { performerId: id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.performers.unfollow.mutate(input),
          optimistic: {
            // Feed left untouched on purpose: the artist leaves the menu
            // immediately with the followed list, and an announcement can
            // still belong to the followed-artists feed via a headliner
            // you follow when only a support act was unfollowed: pruning
            // by performer id would wrongly drop those. The refetch in
            // reconcile clears any genuinely orphaned rows.
            snapshot: () => queryClient.getQueryData<{ id: string }[]>(key),
            apply: () => {
              queryClient.setQueryData<{ id: string }[]>(key, (prev) =>
                (prev ?? []).filter((a) => a.id !== id),
              );
            },
            rollback: (snap) => queryClient.setQueryData(key, snap),
          },
          reconcile: () => {
            invalidateDiscoverFeeds(queryClient);
            void utils.performers.list.invalidate();
          },
        });
      } else {
        const key = ['mobile', 'preferences', 'get'];
        const feedKey = ['mobile', 'discover', 'nearbyFeed'];
        await runOptimisticMutation({
          mutation: 'preferences.removeRegion',
          input: { regionId: id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.preferences.removeRegion.mutate(input),
          optimistic: {
            // As with venues: prune the nearby feed too so the region's
            // rows clear on confirm rather than lingering until the
            // refetch. Regions overlap, so a row another followed region
            // also holds stays.
            snapshot: () => ({
              prefs: queryClient.getQueryData<PreferencesPayload>(key),
              feed: queryClient.getQueryData<NearbyFeed>(feedKey),
            }),
            apply: () => {
              queryClient.setQueryData<PreferencesPayload>(key, (prev) =>
                prev
                  ? {
                      ...prev,
                      regions: (prev.regions ?? []).filter((r) => r.id !== id),
                    }
                  : prev,
              );
              const others = (activeRegions ?? []).filter((r) => r.id !== id);
              queryClient.setQueryData<NearbyFeed>(feedKey, (prev) => {
                if (!prev) return prev;
                const items = prev.items.map((it) =>
                  it.regionId === id ? { ...it, regionId: null } : it,
                );
                const held = regionsByAnnouncement(items, others);
                return { ...prev, items: items.filter((it) => held.has(it.id)) };
              });
            },
            rollback: (snap) => {
              queryClient.setQueryData(key, snap.prefs);
              queryClient.setQueryData(feedKey, snap.feed);
            },
          },
          reconcile: () => {
            invalidateDiscoverFeeds(queryClient);
            // The Discover readers above live under `['mobile', …]` keys,
            // but the region cap in `AddToDiscoverSheet` (and the regions
            // editor) reads the tRPC-native `preferences.get` query — which
            // `invalidateDiscoverFeeds` never touches. Without this the add
            // sheet keeps the pre-delete count and shows "at limit" until a
            // force-quit clears the in-memory cache. Mirrors the native
            // `utils.venues.list` / `utils.performers.list` invalidation the
            // venues / artists branches above already do.
            void utils.preferences.get.invalidate();
          },
        });
      }
      showToast({
        kind: 'success',
        text:
          target === 'regions'
            ? `Removed ${name}`
            : `Unfollowed ${name}`,
      });
    } catch {
      // The outbox owns the queued unfollow; the offline-sync provider
      // replays it. Keep the user informed without alarming them.
      showToast({
        kind: 'info',
        text: "We'll update Discover when you're back online.",
      });
    }
  };

  const showChrome = !showOfflineEmpty && !isLoading;
  // Tablet: the menus' lists move into the Following panel beside the feed.
  const showPanel = isTablet && showChrome && !isEmpty;
  const openActions = (option: FacetOption): void =>
    setActionsFor({ kind: menu, id: option.id, name: option.label });

  return (
    <>
    <ScreenWrapper
      title="Discover"
      eyebrow="WHAT'S COMING UP"
      rightAction={searchAction}
      large
    >
      <View style={styles.body}>
      <View style={styles.main}>
      <ContentColumn kind="list">
      {showContent && feed.length > 0 ? (
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search shows, artists, venues…"
          testID="discover-search-input"
        />
      ) : null}

      {showChrome ? (
        <FilterBar
          selection={selection}
          allCount={allCount}
          nameOf={nameOf}
          activeMenusOnly={showPanel}
          onChange={setRequested}
          onOpenMenu={(key) => {
            setMenu(key);
            if (!showPanel) setMenuOpen(true);
          }}
        />
      ) : null}

      {showContent && filterCount > 0 ? (
        <View style={styles.stripWrap}>
          <DayStrip days={stripDays} selected={jumpDay} onPick={onPickDay} />
        </View>
      ) : null}

      {/* Fixed summary bar. Lives outside the ScrollView so the "N
          upcoming" count + refresh status stay pinned in place while the
          feed scrolls underneath. */}
      {showContent && (
        <View style={styles.summaryRow}>
          <Text style={[styles.summaryText, { color: colors.muted }]} testID="discover-summary">
            {filtered ? selectionSummary(filterCount, selection, nameOf) : upcomingCount(filterCount, cutoffDate)}
            {' · '}
            {failedQuery && !isBackgroundRefetching
              ? "some shows didn't load, pull to retry"
              : ingestPolling.isPolling
              ? 'discovering more shows…'
              : isBackgroundRefetching
                ? 'updating…'
                : 'pull to refresh'}
          </Text>
          {(ingestPolling.isPolling || isBackgroundRefetching) && (
            <ActivityIndicator
              size="small"
              color={colors.muted}
              style={styles.summarySpinner}
              testID="discover-ingest-spinner"
              accessibilityLabel={
                ingestPolling.isPolling ? 'Discovering more shows' : 'Updating'
              }
            />
          )}
        </View>
      )}
      </ContentColumn>

      <ScrollView
        contentInsetAdjustmentBehavior={tabBarScrollInset}
        ref={scrollRef}
        contentContainerStyle={[
          isLoading || isEmpty || showOfflineEmpty
            ? styles.scrollFlex
            : styles.scrollContent,
          columnStyle,
        ]}
        refreshControl={refreshControl}
        stickyHeaderIndices={stickyHeaderIndices}
      >
        {showOfflineEmpty ? (
          <OfflineEmptyState
            title="Discover needs a connection"
            subtitle="Followed feeds and nearby announcements update only when you're online."
          />
        ) : isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.muted} />
          </View>
        ) : isErrored ? (
          <View style={styles.center}>
            <EmptyState
              title="Couldn't load Discover"
              subtitle={
                failedQuery?.error instanceof Error
                  ? failedQuery.error.message
                  : 'Tap to try again.'
              }
              cta={{
                label: 'Try again',
                onPress: refetchFeeds,
              }}
            />
          </View>
        ) : isEmpty ? (
          <View style={styles.emptyHeroWrap}>
            <EmptyStateHero
              kind="discover"
              title="Nothing followed yet"
              body="Discover lists upcoming shows from the venues, artists and regions you follow. Start with a venue here, or open the Artist or Region filter above."
              action={{ label: 'Follow a venue', onPress: () => openFollow('venues') }}
            />
          </View>
        ) : (
          scrollBody
        )}
      </ScrollView>
      </View>
      {showPanel ? (
        <FollowingPanel
          facet={menu}
          onSectionChange={setMenu}
          value={selection[menu]}
          options={menus[menu].options}
          anyCount={menus[menu].any}
          onChange={(value) => setFacet(menu, value)}
          onActions={openActions}
          onFollow={() => openFollow(menu)}
        />
      ) : null}
      </View>
    </ScreenWrapper>
    <FilterSheet
      open={menuOpen}
      onClose={() => setMenuOpen(false)}
      facet={menu}
      value={selection[menu]}
      options={menus[menu].options}
      anyCount={menus[menu].any}
      resultCount={filterCount}
      onChange={(value) => setFacet(menu, value)}
      onActions={openActions}
      onFollow={() => openFollow(menu)}
    />
    <AddToDiscoverSheet
      tab={followKind}
      open={followOpen}
      onClose={() => setFollowOpen(false)}
      onAdded={(id) => {
        // Scope the feed to what was just followed, its first shows still
        // loading, so it is clear the follow worked.
        setMenu(followKind);
        setJustFollowed({ key: followKind, id });
        setRequested({ ...EMPTY_SELECTION, [followKind]: [id] });
      }}
    />
    <UnfollowChipSheet
      open={actionsFor !== null}
      onClose={() => setActionsFor(null)}
      tab={actionsFor?.kind ?? menu}
      name={actionsFor?.name ?? null}
      canRename={actionsFor?.kind === 'venues'}
      onRename={() => {
        if (actionsFor) setRenameVenue({ venueId: actionsFor.id, name: actionsFor.name });
      }}
      onConfirm={() => {
        if (actionsFor) {
          void performUnfollow(actionsFor.kind, actionsFor.id, actionsFor.name);
        }
      }}
    />
    <RenameVenueSheet
      open={renameVenue !== null}
      onClose={() => setRenameVenue(null)}
      venueId={renameVenue?.venueId ?? ''}
      currentName={renameVenue?.name ?? ''}
      extraReconcile={() => invalidateDiscoverFeeds(queryClient)}
    />
    </>
  );
}

function LoadMoreButton({
  remaining,
  pageSize,
  onPress,
}: {
  remaining: number;
  pageSize: number;
  onPress: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const next = Math.min(pageSize, remaining);
  return (
    <View style={styles.loadMoreWrap}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Load ${next} more`}
        testID="discover-load-more"
        style={({ pressed }) => [
          styles.loadMoreButton,
          { backgroundColor: colors.surfaceRaised },
          pressed && { backgroundColor: colors.surfaceHover },
        ]}
      >
        <Text style={[styles.loadMoreLabel, { color: colors.ink }]}>
          Load {next} more
        </Text>
        <Text style={[styles.loadMoreMeta, { color: colors.muted }]}>
          {remaining} remaining
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  scrollContent: {
    paddingTop: 4,
    paddingBottom: 48,
  },
  scrollFlex: {
    flexGrow: 1,
    paddingTop: 4,
    paddingBottom: 48,
  },
  emptyHeroWrap: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 24,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  summaryText: {
    ...TYPE_RAMP.bodySmall,
  },
  // iOS renders ActivityIndicator size="small" at 20pt — scale it down
  // to sit next to the summary text without dominating the row.
  summarySpinner: {
    transform: [{ scale: 0.7 }],
  },
  body: {
    flex: 1,
    flexDirection: 'row',
  },
  main: {
    flex: 1,
    minWidth: 0,
  },
  stripWrap: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  list: {
    paddingHorizontal: 16,
    paddingBottom: 6,
    gap: LIST_ROW_GAP,
  },
  // Sticky day subheader. Needs an opaque background (set
  // inline from the theme) so rows scrolling under the pinned header don't
  // bleed through.
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  sectionHeading: {
    flex: 1,
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  sectionMeta: {
    ...TYPE_RAMP.bodySmall,
  },
  inlineEmpty: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
  },
  inlineEmptyText: {
    ...TYPE_RAMP.bodySmall,
  },
  inlineEmptyButton: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: 44,
    marginTop: 14,
    paddingHorizontal: 18,
    borderRadius: RADII.pill,
  },
  cutoff: {
    ...TYPE_RAMP.bodySmall,
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  loadMoreWrap: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  loadMoreButton: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
  },
  loadMoreLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  loadMoreMeta: {
    ...TYPE_RAMP.bodySmall,
  },
  listCompact: {
    gap: 0,
  },
});
