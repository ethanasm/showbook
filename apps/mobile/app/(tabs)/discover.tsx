/**
 * Discover — bottom-nav tab.
 *
 * Mirrors the web Discover page (apps/web/app/(app)/discover/View.client.tsx):
 * one feed built from the venues, artists and regions the user follows, plus
 * today's daily-digest snapshot (the "New" filter), in day sections with a
 * day strip above. A Venue, Artist and Region menu narrow it; the merge and
 * the filter rules are shared with web (`@showbook/shared` discover-feed).
 *
 * Every filter sits in one sheet (`FilterSheet`) behind the Filters button. On
 * tablet the Following panel beside the list holds the same lists as well.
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
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import {
  EMPTY_SELECTION,
  activeFilterCount,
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
  PRODUCTIONS,
  PRODUCTIONS_SHOWN,
  feedDayHeading,
  feedSections,
  isOnDay,
  pickedDay,
  stripDays,
} from '@showbook/shared';
import { ScreenWrapper } from '../../components/ScreenWrapper';
import { SearchBar } from '../../components/SearchBar';
import { EmptyState } from '../../components/EmptyState';
import { EmptyStateHero } from '../../components/design-system';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { AddToDiscoverSheet } from '../../components/discover/AddToDiscoverSheet';
import { useUnfollow } from '../../components/discover/useUnfollow';
import { UnfollowChipSheet } from '../../components/discover/UnfollowChipSheet';
import { DiscoverRow } from '../../components/discover/DiscoverRow';
import { FromAlert } from '../../components/discover/FromAlert';
import { type FacetOption } from '../../components/discover/FacetList';
import { DatePickerSheet } from '../../components/DateField';
import { FiltersButton, FilterSheet } from '../../components/discover/FilterSheet';
import { DayStrip } from '../../components/discover/DayStrip';
import { FollowingPanel } from '../../components/discover/FollowingPanel';
import { RenameVenueSheet } from '../../components/RenameVenueSheet';
import { ContentColumn } from '../../components/design-system/ContentColumn';
import { Search, X } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useContentColumnStyle, useLayout } from '@/lib/responsive';
import { useAuth } from '@/lib/auth';
import { useNetwork } from '@/lib/network';
import { hapticSelection } from '@/lib/haptics';
import { useQueryClient } from '@tanstack/react-query';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useCachedQuery, invalidateDiscoverFeeds } from '@/lib/cache';
import { filterUpcomingAnnouncements } from '@/lib/discover/upcoming';
import { useIngestPolling } from '@/lib/discover/useIngestPolling';
import { formatShortDay, localIsoDay } from '@/lib/discover/day-sections';
import {
  WATCHED_IDS_CACHE_KEY,
  useSavedShows,
  useToggleWatch,
} from '@/lib/discover-watch';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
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
  const router = useRouter();
  const unfollow = useUnfollow();
  // What the filters ask for. Picks the user no longer follows are dropped
  // below, once the follow lists are in.
  const [requested, setRequested] = React.useState<DiscoverSelection>(EMPTY_SELECTION);
  // The day picked in the strip; null for all dates.
  const [picked, setPicked] = React.useState<string | null>(null);
  // A notification about several things at once opens what is new.
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  React.useEffect(() => {
    if (tab !== 'new') return;
    setRequested({ ...EMPTY_SELECTION, newOnly: true });
    setPicked(null);
    router.setParams({ tab: undefined });
  }, [tab, router]);
  // The tablet panel's section.
  const [menu, setMenu] = React.useState<FacetKey>('venues');
  const [filtersOpen, setFiltersOpen] = React.useState(false);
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
  // watchable kinds narrow the list. Picked in the filter sheet.
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');
  // Filters the feed in place. A phone opens the field from the header; the
  // tablet has room to keep it open.
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchOpen, setSearchOpen] = React.useState(false);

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

  const savedShows = useSavedShows(Boolean(token));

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

  // Today as a string: the memos below only recompute when the date rolls.
  const today = localIsoDay(new Date());
  const day = pickedDay(picked, today);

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

  // Each menu lists everything followed, a just-followed entry included, so
  // it shows up (at 0) before its first ingest lands.
  // With a day picked, they count only what is on then.
  const countedFeed = React.useMemo(
    () => (day === null ? scopedFeed : scopedFeed.filter((item) => isOnDay(item, day))),
    [scopedFeed, day],
  );
  const menus = React.useMemo<Record<FacetKey, { any: number; options: FacetOption[] }>>(() => {
    const countsFor = (key: FacetKey) =>
      facetCounts(countedFeed, selection, key, regionMemberships, cutoffs, today);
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
    countedFeed,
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
  const sections = React.useMemo(
    () => feedSections(filteredItems, today, day),
    [filteredItems, today, day],
  );
  const filterCount = sections.reduce((sum, section) => sum + section.items.length, 0);

  // True once we're past the loading / empty / error / offline gates and
  // actually rendering the feed. Drives the fixed summary bar (rendered
  // outside the ScrollView so the "N upcoming" count stays pinned) and the
  // sticky subheaders inside it.
  const showContent = !showOfflineEmpty && !isLoading && !isErrored && !isEmpty;

  const days = React.useMemo(
    () => stripDays(filteredItems, today, day, 4),
    [filteredItems, today, day],
  );
  const [allProductions, setAllProductions] = React.useState(false);
  // The sections as far as the render budget reaches. Productions past the
  // first few wait behind their own button and don't count towards it.
  const shownSections = React.useMemo(() => {
    let left = visibleCount;
    return sections.flatMap((section) => {
      const all = section.items;
      const hidden =
        section.key === PRODUCTIONS && !allProductions
          ? Math.max(0, all.length - PRODUCTIONS_SHOWN)
          : 0;
      const items = all.slice(0, Math.min(all.length - hidden, left));
      left -= items.length;
      return items.length > 0 ? [{ ...section, items, hidden }] : [];
    });
  }, [sections, visibleCount, allProductions]);
  const remainingCount =
    filterCount - shownSections.reduce((sum, s) => sum + s.items.length + s.hidden, 0);
  const hasMore = remainingCount > 0;
  const cutoff = selectionCutoff(selection, cutoffs);
  const cutoffDate = cutoff.date;
  const note = cutoffNote(cutoff, formatShortDay);

  const [calendarOpen, setCalendarOpen] = React.useState(false);
  // Another day is another list: back to its top.
  const pickDay = (next: string | null): void => {
    setPicked(next);
    setVisibleCount(PAGE_SIZE);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  // Build the scrollable feed body as a flat sequence of direct ScrollView
  // children — [header, rows, header, rows, …] — so the day
  // subheaders can be pinned via `stickyHeaderIndices`: each header stays
  // put until the next one scrolls up to take its place.
  // "Nothing new at Punch Line": what the filters narrowed the list to.
  const scope = [selection.newOnly ? 'new' : '', describeSelection(selection, nameOf)]
    .filter(Boolean)
    .join(' ');
  const clearFilters = (): void => {
    setRequested(EMPTY_SELECTION);
    setKindFilter('all');
  };
  let scrollBody: React.ReactNode = null;
  let stickyHeaderIndices: number[] | undefined;
  if (showContent) {
    if (day !== null && filterCount === 0 && filteredItems.length > 0) {
      scrollBody = (
        <View style={styles.inlineEmpty}>
          <Text style={[styles.inlineEmptyText, { color: colors.muted }]}>
            {`Nothing in this list on ${feedDayHeading(day)}.${
              note && cutoffDate && day > cutoffDate ? ` ${note}` : ''
            }`}
          </Text>
          <Pressable
            onPress={() => pickDay(null)}
            accessibilityRole="button"
            testID="discover-show-all-dates"
            style={({ pressed }) => [
              styles.inlineEmptyButton,
              { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
            ]}
          >
            <Text style={[styles.loadMoreLabel, { color: colors.ink }]}>Show all dates</Text>
          </Pressable>
        </View>
      );
    } else if (filterCount === 0) {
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
          {searchQuery.trim() !== '' ? (
            <Pressable
              onPress={() => router.push('/search')}
              accessibilityRole="button"
              testID="discover-search-everything"
              style={({ pressed }) => [
                styles.inlineEmptyButton,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
            >
              <Text style={[styles.loadMoreLabel, { color: colors.ink }]}>Search all of Showbook</Text>
            </Pressable>
          ) : null}
          {filtered || kindFilter !== 'all' ? (
            <Pressable
              onPress={clearFilters}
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
      shownSections.forEach((section, i) => {
        sticky.push(nodes.length);
        nodes.push(
          <View
            key={`day-${section.key}`}
            testID={`discover-day-section-${i}`}
            style={[styles.sectionHeader, { backgroundColor: colors.bg }]}
          >
            <Text
              style={[styles.sectionHeading, { color: colors.accentStrong }]}
              accessibilityRole="header"
            >
              {section.key === PRODUCTIONS ? 'Productions' : feedDayHeading(section.key)}
            </Text>
            {section.key === PRODUCTIONS ? (
              <Text style={[styles.sectionMeta, { color: colors.muted }]}>Multiple dates</Text>
            ) : null}
          </View>,
        );
        nodes.push(
          <View key={`day-rows-${section.key}`} style={styles.list}>
            {section.items.map((item, index) => (
              <DiscoverRow
                key={item.id}
                item={item}
                first={index === 0}
                isWatching={watchedSet.has(item.id)}
                savedShow={savedShows.get(item.id)}
                onToggleWatch={onToggleWatch}
                compact={compact}
                showCity={!item.reasons.includes('region')}
              />
            ))}
            {section.hidden > 0 ? (
              <Pressable
                onPress={() => {
                  void hapticSelection();
                  setAllProductions(true);
                }}
                accessibilityRole="button"
                testID="discover-all-productions"
                style={styles.showAll}
              >
                <Text style={[styles.loadMoreLabel, styles.showAllLabel, { color: colors.ink }]}>
                  {`Show all ${section.items.length + section.hidden} productions`}
                </Text>
              </Pressable>
            ) : null}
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
    await unfollow(target, id, name);
  };

  const showChrome = !showOfflineEmpty && !isLoading;
  // Tablet: the menus' lists move into the Following panel beside the feed.
  const showPanel = isTablet && showChrome && !isEmpty;
  const openActions = (kind: FacetKey, option: FacetOption): void =>
    setActionsFor({ kind, id: option.id, name: option.label });
  const canSearch = showContent && feed.length > 0;
  const showSearch = canSearch && (isTablet || searchOpen || searchQuery !== '');
  const busy = ingestPolling.isPolling
    ? 'discovering more shows…'
    : failedQuery && !isBackgroundRefetching
      ? "some shows didn't load, pull to retry"
      : null;
  const actions = (
    <View style={styles.actions}>
      {isTablet || !canSearch ? (
        <SearchTopBarAction testID="discover-search-button" />
      ) : (
        <Pressable
          onPress={() => {
            void hapticSelection();
            setSearchQuery('');
            setSearchOpen(!showSearch);
          }}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={showSearch ? 'Close search' : 'Search Discover'}
          testID="discover-search-button"
        >
          {showSearch ? (
            <X size={20} color={colors.ink} strokeWidth={2} />
          ) : (
            <Search size={20} color={colors.ink} strokeWidth={2} />
          )}
        </Pressable>
      )}
      {showChrome ? (
        <FiltersButton
          count={activeFilterCount(selection) + (kindFilter === 'all' ? 0 : 1)}
          onPress={() => setFiltersOpen(true)}
        />
      ) : null}
      <MeTopBarAction />
    </View>
  );

  return (
    <>
    <ScreenWrapper
      title="Discover"
      rightAction={actions}
      large
    >
      <View style={styles.body}>
      <View style={styles.main}>
      <ContentColumn kind="list">
      {showSearch ? (
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search Discover"
          testID="discover-search-input"
          tone="filled"
          autoFocus={!isTablet}
          style={styles.search}
        />
      ) : null}

      {token ? <FromAlert watched={watchedSet} saved={savedShows} onToggleWatch={onToggleWatch} /> : null}

      {showContent && (filteredItems.length > 0 || day !== null) ? (
        <View style={styles.stripWrap}>
          <DayStrip
            today={today}
            days={days}
            selected={day}
            onPick={pickDay}
            onOpenCalendar={() => setCalendarOpen(true)}
            spread={breakpoint === 'phone'}
          />
        </View>
      ) : null}

      {/* What the filters add up to, or that the list isn't complete yet.
          Outside the ScrollView, so it stays while the feed scrolls. */}
      {showContent && (filtered || busy) ? (
        <View style={styles.summaryRow}>
          <Text style={[styles.summaryText, { color: colors.muted }]} testID="discover-summary">
            {[
              filtered
                ? selectionSummary(filterCount, selection, nameOf)
                : upcomingCount(filterCount, cutoffDate),
              busy,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {ingestPolling.isPolling ? (
            <ActivityIndicator
              size="small"
              color={colors.muted}
              style={styles.summarySpinner}
              testID="discover-ingest-spinner"
              accessibilityLabel="Discovering more shows"
            />
          ) : null}
        </View>
      ) : null}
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
              body="Discover lists upcoming shows from the venues, artists and regions you follow. Start with a venue here, or pick an artist or a region under Filters."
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
          onActions={(option) => openActions(menu, option)}
          onFollow={() => openFollow(menu)}
        />
      ) : null}
      </View>
    </ScreenWrapper>
    <FilterSheet
      open={filtersOpen}
      onClose={() => setFiltersOpen(false)}
      selection={selection}
      onChange={setRequested}
      kind={kindFilter}
      onKindChange={setKindFilter}
      menus={menus}
      resultCount={filterCount}
      onActions={openActions}
      onFollow={openFollow}
    />
    <DatePickerSheet
      open={calendarOpen}
      title="Pick a date"
      value={day ?? today}
      min={today}
      onClose={() => setCalendarOpen(false)}
      onPick={(iso) => {
        setCalendarOpen(false);
        pickDay(iso);
      }}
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
        setPicked(null);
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
    gap: 14,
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
  search: {
    marginHorizontal: 16,
  },
  stripWrap: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  list: {
    paddingHorizontal: 16,
    paddingBottom: 6,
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
    paddingTop: 8,
    paddingBottom: 4,
  },
  sectionHeading: {
    ...TYPE_RAMP.bodySmall,
    flex: 1,
    fontFamily: 'Figtree 700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  showAll: {
    minHeight: 44,
    justifyContent: 'center',
  },
  showAllLabel: {
    textDecorationLine: 'underline',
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
});
