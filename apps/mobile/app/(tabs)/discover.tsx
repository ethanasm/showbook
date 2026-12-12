/**
 * Discover — bottom-nav tab.
 *
 * Mirrors the web Discover page (apps/web/app/(app)/discover/View.client.tsx):
 * a SegmentedControl across three feeds (Venues / Artists / Regions) plus a
 * horizontal chip rail with "All" + one chip per followed venue / artist /
 * region (the mobile-web parity that was missing pre-2026-05-19). Clicking a
 * chip filters the announcement list to that group; the active chip clears
 * on second tap.
 *
 * Data: each tab uses `useCachedQuery` against the same procedures the web
 * shell calls — `discover.followedFeed`, `discover.followedArtistsFeed`,
 * `discover.nearbyFeed` — plus the followed-list / preferences queries so
 * the chip row is seeded with freshly-followed entries (count 0) the same
 * way the web rail is. Pull-to-refresh re-syncs whichever tab is active.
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
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Linking,
  type LayoutChangeEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { useRouter, useFocusEffect } from 'expo-router';
import {
  Calendar,
  ChevronRight,
  MapPin,
  Users,
} from 'lucide-react-native';
import { useFeedback } from '@/lib/feedback';
import { formatDateParts, isNonWatchableKind, matchesSearchQuery } from '@showbook/shared';
import { ScreenWrapper } from '../../components/ScreenWrapper';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SearchBar } from '../../components/SearchBar';
import { EmptyState } from '../../components/EmptyState';
import { EmptyStateHero } from '../../components/design-system';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { KindBadge } from '../../components/KindBadge';
import { RemoteImage } from '../../components/design-system/RemoteImage';
import { TicketmasterMark } from '../../components/BrandIcons';
import { UpcomingAnnouncementActionSheet } from '../../components/UpcomingAnnouncementActionSheet';
import { FilterChipsRow, type FilterGroup } from '../../components/FilterChipsRow';
import {
  AddToDiscoverSheet,
  type AddDiscoverTab,
} from '../../components/discover/AddToDiscoverSheet';
import { UnfollowChipSheet } from '../../components/discover/UnfollowChipSheet';
import { RenameVenueSheet } from '../../components/RenameVenueSheet';
import { useTheme, type Kind } from '@/lib/theme';
import { LIST_ROW_GAP, RADII } from '@/lib/theme-utils';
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
  DIGEST_REASON_HEADERS,
  groupDigestByReason,
} from '@/lib/discover/digest-grouping';
import {
  WATCHED_IDS_CACHE_KEY,
  useToggleWatch,
  type WatchToggle,
} from '@/lib/discover-watch';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { PickPerformanceDateSheet } from '../../components/PickPerformanceDateSheet';
import { KindFilterControl } from '../../components/KindFilterControl';
import { type KindFilterValue } from '../../components/KindFilterMenu';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type FollowedFeed = RouterOutput<UtilsClient['discover']['followedFeed']['query']>;
type NearbyFeed = RouterOutput<UtilsClient['discover']['nearbyFeed']['query']>;
type FollowedVenues = RouterOutput<UtilsClient['venues']['followed']['query']>;
type FollowedPerformers = RouterOutput<UtilsClient['performers']['followed']['query']>;
type PreferencesPayload = RouterOutput<UtilsClient['preferences']['get']['query']>;
type WatchedIds = RouterOutput<UtilsClient['discover']['watchedAnnouncementIds']['query']>;
type DigestFeed = RouterOutput<UtilsClient['discover']['digestFeed']['query']>;
type AnnouncementItem = FollowedFeed['items'][number];
type NearbyAnnouncementItem = NearbyFeed['items'][number];
type DigestAnnouncementItem = DigestFeed['items'][number];

type DiscoverTab = 'venues' | 'artists' | 'regions' | 'digest';

// Cap rendered rows per feed. The chip row and "N upcoming" summary still
// reflect the full filtered set; only the AnnouncementRow tree is sliced.
// With 800+ Region announcements rendered into a non-virtualized ScrollView
// the tab swap stalled for several seconds — paginating the render keeps
// the totals honest without paying that cost. Flat views (a selected
// region/venue chip, the Venues/Artists tabs) slice globally at PAGE_SIZE;
// the grouped All-regions view pages each region independently at the
// smaller REGION_GROUP_PAGE_SIZE so several regions' first pages fit on
// screen without one region dominating (see `buildRegionGroupedNodes`).
const PAGE_SIZE = 50;
const REGION_GROUP_PAGE_SIZE = 25;

/**
 * Multi-night runs (e.g. Phantom of the Opera at the Orpheum) carry a
 * `runStartDate` / `runEndDate` window and a full `performanceDates`
 * array. Single-night events have start === end. Mirrors the web
 * `isRun` predicate in `apps/web/app/(app)/discover/types.ts`.
 */
function isRun(item: AnnouncementItem | NearbyAnnouncementItem): boolean {
  return (
    !!item.runStartDate &&
    !!item.runEndDate &&
    item.runStartDate !== item.runEndDate
  );
}

/**
 * Compact run-end label for the narrow left date column. The start date
 * renders in the same stacked MONTH / DAY format a single-date row uses;
 * this line sits under the day to close the range — e.g. "– JUN 27".
 * The en-dash is load-bearing for the discover-runs web-test assertion.
 */
function formatRunEnd(end: string): string {
  const b = formatDateParts(end);
  return `– ${b.month} ${b.day}`;
}

function formatOnSale(value: string | Date | null): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = formatDateParts(d);
  return `${parts.month} ${parts.day}`;
}

const ON_SALE_LABEL: Record<AnnouncementItem['onSaleStatus'], string> = {
  announced: 'Announced',
  presale: 'Presale',
  on_sale: 'On sale',
  sold_out: 'Sold out',
  cancelled: 'Cancelled',
};

/**
 * Group-key resolver, mirroring `apps/web/app/(app)/discover/grouping.ts`.
 * A single announcement may belong to multiple followed-artist groups (the
 * headliner plus any followed support acts); venue / region tabs have one
 * group key per item.
 */
// The add / unfollow sheets only exist for the follow-backed tabs. The
// "New for you" tab never opens them, but the JSX fallbacks (`addSheetTab ??
// tab`) can be typed as `digest`, so coerce to a harmless follow tab.
function asAddTab(tab: DiscoverTab): AddDiscoverTab {
  return tab === 'digest' ? 'venues' : tab;
}

function getGroupKeys(
  item: AnnouncementItem | NearbyAnnouncementItem,
  tab: DiscoverTab,
  followedArtistIds: Set<string> | null,
): string[] {
  // The "New for you" tab has no follow chips — it groups by reason, not by a
  // followed entity — so it never participates in the chip/group machinery.
  if (tab === 'digest') {
    return [];
  }
  if (tab === 'venues') {
    return item.venue.id ? [item.venue.id] : [];
  }
  if (tab === 'regions') {
    const nearby = item as NearbyAnnouncementItem;
    return nearby.regionId ? [nearby.regionId] : [];
  }
  // artists
  const ids = new Set<string>();
  if (item.headlinerPerformerId) ids.add(item.headlinerPerformerId);
  if (item.supportPerformerIds) {
    for (const id of item.supportPerformerIds) ids.add(id);
  }
  if (followedArtistIds) {
    return [...ids].filter((id) => followedArtistIds.has(id));
  }
  return [...ids];
}

export default function DiscoverScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { token } = useAuth();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  // Tab state is split in two so a tab tap responds instantly. `tab` drives
  // everything heavy (the active query, chip rail, and the 50-row feed
  // render) and is updated inside a React transition; `displayTab` drives
  // only the SegmentedControl pill and updates at urgent priority. Without
  // the split, tapping a tab queued the pill flip behind the synchronous
  // render of the next tab's full feed — on a dense Regions feed that froze
  // the whole screen (pill included) for a couple of seconds. Now the pill
  // flips immediately and the feed body shows the loading spinner
  // (`isTabSwitching` below) until the transition render lands.
  const [tab, setTab] = React.useState<DiscoverTab>('venues');
  const [displayTab, setDisplayTab] = React.useState<DiscoverTab>('venues');
  const [isTabSwitching, startTabTransition] = React.useTransition();
  const handleTabChange = React.useCallback((next: DiscoverTab) => {
    setDisplayTab(next);
    startTabTransition(() => {
      setTab(next);
    });
  }, []);
  const [selectedGroupId, setSelectedGroupId] = React.useState<string | null>(null);
  // Controls the inline add-typeahead sheet that mirrors web's
  // VenueSearchModal / FollowArtistSearch / RegionSearchModal. Stored
  // as the target tab (or null) so the sheet body can stay rendered
  // through the close animation against whichever tab opened it.
  const [addSheetTab, setAddSheetTab] = React.useState<DiscoverTab | null>(null);
  // Long-press target for the unfollow action sheet. Captures the tab the
  // chip belonged to so the sheet stays correct through its close
  // animation even if the user switches tabs underneath it.
  const [unfollowChip, setUnfollowChip] = React.useState<{
    tab: DiscoverTab;
    id: string;
    name: string;
    // Venue chips (Venues tab + Regions venue sub-rail) can be renamed.
    canRename: boolean;
    // Region-scoped venue sub-rail chips aren't followed → no unfollow.
    canUnfollow: boolean;
  } | null>(null);
  // Long-press → rename target. A venueId + its current (possibly aliased)
  // display name, fed into the shared `RenameVenueSheet`.
  const [renameVenue, setRenameVenue] = React.useState<{
    venueId: string;
    name: string;
  } | null>(null);
  // Secondary venue filter for the Regions tab — mirrors the web rail's
  // region → venue drill-down. Always reset when switching tabs or
  // regions so the chip row stays predictable.
  const [selectedRegionVenueId, setSelectedRegionVenueId] = React.useState<
    string | null
  >(null);

  // Kind filter — `all` shows everything the feed surfaces; the four
  // watchable kinds narrow the list. Driven by the dropdown opened from the
  // filter button next to search.
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');
  // Pinned search bar query — filters the active feed in place.
  const [searchQuery, setSearchQuery] = React.useState('');

  // Render budget for the current feed. Reset whenever the tab or any
  // chip filter changes so a freshly-selected scope always starts at
  // page 1 rather than carrying the previous tab's expanded budget.
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);

  // Per-region render budgets for the grouped (All-regions) view. A single
  // global slice let the densest region eat the whole first page, so the
  // other regions looked like a subset of their real feed. Each region now
  // paginates independently: first REGION_GROUP_PAGE_SIZE rows, then a
  // per-section "load more" that reveals that region's next page. Keyed by
  // region id; an absent entry means the default first page.
  const [regionVisibleCounts, setRegionVisibleCounts] = React.useState<
    Record<string, number>
  >({});

  // Clear filter when switching tabs — chips reset per-tab.
  React.useEffect(() => {
    setSelectedGroupId(null);
    setSelectedRegionVenueId(null);
  }, [tab]);

  // Scrollable feed body. When the visible list changes wholesale — a new
  // tab, a different chip (venue / artist / region), the venue sub-filter,
  // or the kind filter — reset both the render budget and the scroll
  // position. Without the scroll reset, picking a new entity while scrolled
  // to the bottom of the previous list leaves the user parked at the bottom
  // of the new (shorter or equal) list instead of at its top.
  const scrollRef = React.useRef<ScrollView>(null);
  React.useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setRegionVisibleCounts({});
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [tab, selectedGroupId, selectedRegionVenueId, kindFilter, searchQuery]);

  // Clear the venue sub-filter whenever the user changes the region
  // selection above it; otherwise a stale venue id could leave the
  // result list empty after the user thought they had widened it.
  React.useEffect(() => {
    setSelectedRegionVenueId(null);
  }, [selectedGroupId]);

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
  // followedFeed / followedArtistsFeed page at 100, nearbyFeed takes the
  // server default. Mobile previously capped these much tighter (50 / 50 / 25)
  // which made Regions in particular look thin against the web equivalent.
  //
  // `refetchOnMount: 'always'` is load-bearing: the offline warm-up
  // (`lib/cache/warmup.ts`) pre-seeds these exact query keys with a
  // deliberately tiny snapshot (followedFeed `limit: 12`, nearbyFeed
  // `perRegionLimit: 8`) so a cold offline open renders something. That
  // `setQueryData` write is marked fresh, so without forcing a mount
  // refetch the default 30s `staleTime` would leave the screen pinned to
  // the warm-up placeholder — "8 venues" until the user pulled to refresh.
  // Forcing the refetch loads the full `limit: 100` / `perRegionLimit:
  // 2500` set automatically (the warm-up rows render instantly as a
  // placeholder while the background fetch runs).
  const followedVenuesQuery = useCachedQuery<FollowedFeed>({
    queryKey: ['mobile', 'discover', 'followedFeed'],
    queryFn: () => utils.client.discover.followedFeed.query({ limit: 100 }),
    enabled: Boolean(token),
    refetchOnMount: 'always',
    refetchInterval: ingestPolling.intervals.venues,
  });

  const followedArtistsQuery = useCachedQuery<FollowedFeed>({
    queryKey: ['mobile', 'discover', 'followedArtistsFeed'],
    queryFn: () => utils.client.discover.followedArtistsFeed.query({ limit: 100 }),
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

  // "New for you" tab — the persisted daily-digest snapshot. Read-only and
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

  const activeQuery =
    tab === 'venues'
      ? followedVenuesQuery
      : tab === 'artists'
        ? followedArtistsQuery
        : tab === 'digest'
          ? digestQuery
          : nearbyQuery;

  // Auto-refresh on focus. Tab screens mount once and stay mounted, so
  // `refetchOnMount: 'always'` only fires on the very first visit — and even
  // that first fetch raced the offline warm-up, which could clobber the full
  // feed back down to its tiny snapshot (now blocked by `seedDiscoverFeed` in
  // warmup.ts). Refetching the active feed every time the tab regains focus
  // guarantees the full set loads in over the warm-up placeholder without a
  // manual pull-to-refresh — the behaviour the user expects and the same
  // pattern the Map tab uses. A "latest ref" (updated in a commit effect, not
  // during render) keeps the focus callback stable on `[token]` so it fires
  // on focus / sign-in rather than on every query-identity change.
  const activeQueryRef = React.useRef(activeQuery);
  React.useEffect(() => {
    activeQueryRef.current = activeQuery;
  });
  useFocusEffect(
    React.useCallback(() => {
      if (!token) return;
      void activeQueryRef.current.refetch();
    }, [token]),
  );

  // True while the active feed is refetching in the background with rows
  // already on screen — the warm-up-placeholder → full-feed focus refetch,
  // a pull-to-refresh, or a feed re-fetch the ingest poll triggered. Drives
  // the inline "updating…" status so the count isn't silently stale while
  // the full set loads in over the small warm-up snapshot.
  const isBackgroundRefetching =
    activeQuery.isFetching && !activeQuery.isLoading;

  const refreshControl = useThemedRefreshControl(
    isBackgroundRefetching,
    () => activeQuery.refetch(),
  );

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

  // Stale-cache guard: the offline-first cache can serve a weeks-old
  // payload (e.g. an expired session silently 401-ing every refetch),
  // so re-apply the server's upcoming window client-side before
  // anything derives from the rows — list, chip counts, header count.
  const items = React.useMemo(
    () => filterUpcomingAnnouncements(activeQuery.data?.items ?? []),
    [activeQuery.data?.items],
  );
  const nearbyHasRegions =
    tab === 'regions'
      ? (nearbyQuery.data as NearbyFeed | undefined)?.hasRegions ?? null
      : null;

  const followedArtistIdSet = React.useMemo(() => {
    if (!followedArtistsList.data) return null;
    return new Set(followedArtistsList.data.map((a) => a.id));
  }, [followedArtistsList.data]);

  // Build the chip list. Seed from the followed-list so unannounced entries
  // still get a chip with count=0, then add any announcement-only groups
  // (e.g. a Spotify-imported artist whose follow row hasn't synced yet).
  const groupList = React.useMemo<FilterGroup[]>(() => {
    const seen = new Map<string, FilterGroup>();

    if (tab === 'venues' && followedVenuesList.data) {
      for (const v of followedVenuesList.data) {
        seen.set(v.id, { id: v.id, name: v.name, sublabel: v.city, count: 0 });
      }
    }
    if (tab === 'artists' && followedArtistsList.data) {
      for (const a of followedArtistsList.data) {
        seen.set(a.id, { id: a.id, name: a.name, count: 0 });
      }
    }
    if (tab === 'regions') {
      const regions = preferencesQuery.data?.regions ?? [];
      for (const r of regions) {
        if (r.active === false) continue;
        seen.set(r.id, {
          id: r.id,
          name: r.cityName,
          // Radius is suppressed on the inline pills (hideInlineSublabel)
          // but kept here so the overflow "All regions" sheet still shows
          // each region's search radius.
          sublabel: `${r.radiusMiles}mi`,
          count: 0,
        });
      }
    }

    for (const item of items) {
      const keys = getGroupKeys(item, tab, followedArtistIdSet);
      for (const key of keys) {
        if (!seen.has(key)) {
          const fallbackName =
            tab === 'artists'
              ? item.headliner
              : tab === 'regions'
                ? (item as NearbyAnnouncementItem).regionCityName ?? 'Region'
                : item.venue.name;
          const fallbackSub =
            tab === 'venues'
              ? item.venue.city
              : tab === 'regions'
                ? `${(item as NearbyAnnouncementItem).regionRadiusMiles ?? '?'}mi`
                : undefined;
          seen.set(key, {
            id: key,
            name: fallbackName,
            sublabel: fallbackSub ?? undefined,
            count: 0,
          });
        }
        seen.get(key)!.count++;
      }
    }

    return Array.from(seen.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
  }, [
    items,
    tab,
    followedVenuesList.data,
    followedArtistsList.data,
    preferencesQuery.data,
    followedArtistIdSet,
  ]);

  // Region-scoped venue chip list. Only meaningful on the Regions tab —
  // when a region is selected we scope to that region's venues; with no
  // region selected the chip row reflects every venue surfaced in the
  // nearby feed so the user can still drill down without picking a
  // region first. Mirrors the web `VenueRail` rail-under-region
  // behaviour.
  const regionVenueList = React.useMemo<FilterGroup[]>(() => {
    if (tab !== 'regions') return [];
    const nearbyItems = items as NearbyAnnouncementItem[];
    const inScope = selectedGroupId
      ? nearbyItems.filter((item) => item.regionId === selectedGroupId)
      : nearbyItems;
    const byVenue = new Map<string, FilterGroup>();
    for (const item of inScope) {
      const id = item.venue.id;
      if (!id) continue;
      const existing = byVenue.get(id);
      if (existing) {
        existing.count++;
      } else {
        // Region-scoped venue chips: omit the city sublabel — it's redundant
        // under a region chip that already names the city, and the
        // "Cobb's Comedy Club · San Francis…" truncation looked worse than
        // the bare venue name does.
        byVenue.set(id, {
          id,
          name: item.venue.name,
          count: 1,
        });
      }
    }
    return Array.from(byVenue.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
  }, [items, selectedGroupId, tab]);

  const filteredItems = React.useMemo(() => {
    let result = items;
    if (selectedGroupId) {
      result = result.filter((item) =>
        getGroupKeys(item, tab, followedArtistIdSet).includes(selectedGroupId),
      );
    }
    if (tab === 'regions' && selectedRegionVenueId) {
      result = result.filter(
        (item) => item.venue.id === selectedRegionVenueId,
      );
    }
    if (kindFilter !== 'all') {
      result = result.filter((item) => item.kind === kindFilter);
    }
    if (searchQuery.trim() !== '') {
      // Free-text filter across headliner / support / show name /
      // festival name (`productionName`) / venue name + city. Mirrors
      // the Shows tab's pinned filter so search behaves identically on
      // both surfaces.
      result = result.filter((item) =>
        matchesSearchQuery(searchQuery, [
          item.headliner,
          item.productionName,
          item.venue.name,
          item.venue.city,
          ...(item.support ?? []),
        ]),
      );
    }
    return result;
  }, [
    items,
    selectedGroupId,
    selectedRegionVenueId,
    tab,
    followedArtistIdSet,
    kindFilter,
    searchQuery,
  ]);

  // Does the user follow anything on this tab yet? Seeds the decision to
  // keep the onboarding hero vs. drop into the chip-rail + "discovering
  // more shows…" state. A freshly-followed entity (venue/artist/region)
  // has a chip with count 0 before its first ingest lands, so we want the
  // rail + status row rather than the first-run hero in that window.
  const hasFollowedEntities =
    tab === 'venues'
      ? (followedVenuesList.data?.length ?? 0) > 0
      : tab === 'artists'
        ? (followedArtistsList.data?.length ?? 0) > 0
        : tab === 'digest'
          ? // No "followed entity" concept — an empty snapshot should fall
            // through to the EmptyForTab "check back" hero, not the chip rail.
            false
          : (preferencesQuery.data?.regions?.filter((r) => r.active !== false)
              .length ?? 0) > 0;

  const showOfflineEmpty = !network.online && !activeQuery.data;
  // `isTabSwitching` joins the loading gate so the urgent render right
  // after a tab tap swaps the old tab's feed for the centered spinner —
  // the heavy new-tab render then happens at transition priority behind it.
  const isLoading = activeQuery.isLoading || isTabSwitching;
  const isErrored = !isLoading && activeQuery.isError && !activeQuery.data;
  // Reserve the full-bleed onboarding hero for true first-run: no
  // announcements AND nothing followed on this tab AND no ingest job
  // actually pending. Once the user follows something (chip seeded) or
  // an ingest is reported in flight, we render the chip rail + summary so
  // the just-added entity and the "discovering more shows…" status are
  // visible immediately. We key off `isAnyPending` (a reported pending
  // job) rather than `isPolling` (which is also true during the initial
  // ingestStatus round-trip) so the hero doesn't flicker on cold open.
  const isEmpty =
    !isLoading &&
    !isErrored &&
    items.length === 0 &&
    !hasFollowedEntities &&
    !ingestPolling.isAnyPending;
  const filterCount = filteredItems.length;

  const visibleItems = React.useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const remainingCount = Math.max(0, filterCount - visibleItems.length);
  const hasMore = remainingCount > 0;

  // True once we're past the loading / empty / error / offline gates and
  // actually rendering the feed. Drives the fixed summary bar (rendered
  // outside the ScrollView so the "N upcoming" count stays pinned) and the
  // sticky region subheaders inside it.
  const showContent = !showOfflineEmpty && !isLoading && !isErrored && !isEmpty;

  // Whether the regions feed is showing its grouped (all-regions) view —
  // the only place sticky subheaders apply. A selected region / venue or a
  // non-regions tab renders the flat list with no per-group headers.
  const isRegionGrouped =
    showContent && tab === 'regions' && !selectedGroupId && filterCount > 0;

  // Build the scrollable feed body. The regions-grouped view emits a flat
  // sequence of [header, rows, header, rows, …] so the region subheaders can
  // be pinned via the ScrollView's `stickyHeaderIndices`: each header stays
  // put until the next one scrolls up to take its place (the iOS
  // section-header behaviour the user asked for). Every other view renders a
  // single body node with no sticky headers.
  let scrollBody: React.ReactNode = null;
  let stickyHeaderIndices: number[] | undefined;
  if (showContent) {
    if (filterCount === 0) {
      scrollBody = (
        <View style={styles.inlineEmpty}>
          <Text style={[styles.inlineEmptyText, { color: colors.muted }]}>
            {searchQuery.trim() !== ''
              ? `No announcements match "${searchQuery.trim()}".`
              : ingestPolling.isPolling
                ? 'Hang tight — pulling in shows for what you just followed.'
                : 'No upcoming announcements yet. New ones land here automatically.'}
          </Text>
        </View>
      );
    } else if (isRegionGrouped) {
      // The grouped view paginates per region (not via the global
      // `visibleItems` slice): every region renders its real total in the
      // sticky header, its first REGION_GROUP_PAGE_SIZE rows, and its own
      // "load more" button for the next page.
      const built = buildRegionGroupedNodes({
        items: filteredItems as NearbyAnnouncementItem[],
        groups: groupList,
        watchedSet,
        onToggleWatch,
        compact,
        pageSize: REGION_GROUP_PAGE_SIZE,
        visibleCounts: regionVisibleCounts,
        onShowMore: (regionId) => {
          hapticSelection();
          setRegionVisibleCounts((prev) => ({
            ...prev,
            [regionId]:
              (prev[regionId] ?? REGION_GROUP_PAGE_SIZE) +
              REGION_GROUP_PAGE_SIZE,
          }));
        },
        bg: colors.bg,
        ink: colors.ink,
        muted: colors.muted,
        rule: colors.rule,
      });
      scrollBody = built.nodes;
      stickyHeaderIndices = built.stickyIndices;
    } else if (tab === 'digest') {
      // "New for you": group the snapshot rows by reason into labeled
      // sections (At venues you follow / By artists you follow / Near you),
      // preserving the server's position order within each. No chips, no
      // pagination — the snapshot is already capped.
      scrollBody = (
        <View style={[styles.list, compact && styles.listCompact]}>
          {groupDigestByReason(
            filteredItems as DigestAnnouncementItem[],
          ).map((section) => (
            <View key={section.reason}>
              <Text
                style={[styles.digestSectionHeader, { color: colors.muted }]}
              >
                {DIGEST_REASON_HEADERS[section.reason]}
              </Text>
              {/* Rows get their own gap wrapper: the outer list's gap only
                  spaces the sections, so without this they butt together. */}
              <View style={[styles.digestRows, compact && styles.listCompact]}>
                {section.items.map((item) => (
                  <AnnouncementRow
                    key={item.id}
                    item={item}
                    isWatching={watchedSet.has(item.id)}
                    onToggleWatch={onToggleWatch}
                    compact={compact}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      );
    } else {
      scrollBody = (
        <>
          <View style={[styles.list, compact && styles.listCompact]}>
            {visibleItems.map((item) => (
              <AnnouncementRow
                key={item.id}
                item={item}
                isWatching={watchedSet.has(item.id)}
                onToggleWatch={onToggleWatch}
                compact={compact}
              />
            ))}
          </View>
          {hasMore && (
            <LoadMoreButton
              remaining={remainingCount}
              pageSize={PAGE_SIZE}
              onPress={() => {
                hapticSelection();
                setVisibleCount((c) => c + PAGE_SIZE);
              }}
            />
          )}
        </>
      );
    }
  }

  // Long-press a chip → open the action sheet for that group. The "All"
  // chip and the leading "+" action don't get this affordance (handled in
  // FilterChipsRow, which only wires onLongPress to per-group chips).
  // Venue chips additionally offer "Rename venue".
  const handleChipLongPress = (id: string): void => {
    const group = groupList.find((g) => g.id === id);
    void hapticSelection();
    setUnfollowChip({
      tab,
      id,
      name: group?.name ?? '',
      canRename: tab === 'venues',
      canUnfollow: true,
    });
  };

  // Long-press a Regions-tab venue sub-rail chip → rename only. These
  // venues aren't followed (they're surfaced by the region feed), so the
  // sheet skips the destructive action and just offers "Rename venue".
  const handleRegionVenueLongPress = (id: string): void => {
    const group = regionVenueList.find((g) => g.id === id);
    void hapticSelection();
    setUnfollowChip({
      tab: 'regions',
      id,
      name: group?.name ?? '',
      canRename: true,
      canUnfollow: false,
    });
  };

  // Unfollow / remove a single Discover entity, scoped to the tab it
  // belongs to. Shared by the long-press confirm sheet and the overflow
  // picker's trash affordance (which removes directly, no confirm sheet).
  const performUnfollow = async (
    target: DiscoverTab,
    id: string,
    name: string,
  ): Promise<void> => {
    // Drop the filter if it pointed at the chip we're removing so the feed
    // doesn't get stuck filtered to a now-gone group.
    setSelectedGroupId((prev) => (prev === id ? null : prev));
    if (target === 'regions') {
      setSelectedRegionVenueId(null);
    }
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
            // Snapshot + prune the feed alongside the followed list: the
            // chip rail re-seeds groups from the cached feed items, so
            // dropping the follow row alone leaves the chip (and its rows)
            // lingering until the background refetch. Each announcement
            // belongs to exactly one venue, so pruning by venue id is
            // unambiguous — the chip and its rows vanish on confirm.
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
            // Feed left untouched on purpose: the artist chip already
            // vanishes immediately (the rail filters artist chips through
            // the followed-set we prune here), and an announcement can
            // still belong to the followed-artists feed via a headliner
            // you follow when only a support act was unfollowed — pruning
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
            // As with venues: prune the nearby feed too so the region
            // chip and its grouped rows clear on confirm rather than
            // lingering until the refetch. Each nearby announcement
            // carries a single owning regionId, so the prune is exact.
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
              queryClient.setQueryData<NearbyFeed>(feedKey, (prev) =>
                prev
                  ? { ...prev, items: prev.items.filter((it) => it.regionId !== id) }
                  : prev,
              );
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

  return (
    <>
    <ScreenWrapper
      title="Discover"
      eyebrow="WHAT'S COMING UP"
      rightAction={searchAction}
      large
    >
      <View style={styles.segmentWrap}>
        <SegmentedControl<DiscoverTab>
          value={displayTab}
          onChange={handleTabChange}
          options={[
            { value: 'digest', label: 'For You' },
            { value: 'venues', label: 'Venues' },
            { value: 'artists', label: 'Artists' },
            { value: 'regions', label: 'Regions' },
          ]}
        />
      </View>

      {showContent && items.length > 0 ? (
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search shows, artists, venues…"
          testID="discover-search-input"
        />
      ) : null}

      {!showOfflineEmpty && !isLoading && !isEmpty && groupList.length > 0 && (
        <FilterChipsRow
          groups={groupList}
          selected={selectedGroupId}
          onSelect={setSelectedGroupId}
          onLongPress={handleChipLongPress}
          onRemove={(id) => {
            const group = groupList.find((g) => g.id === id);
            void performUnfollow(tab, id, group?.name ?? '');
          }}
          totalCount={items.length}
          hideCounts
          hideInlineSublabel
          testIdPrefix="discover-group"
          pickerTitle={groupPickerTitle(tab)}
          pickerSearchable
          pickerSearchPlaceholder={groupSearchPlaceholder(tab)}
          leadingAction={{
            label: addChipLabel(tab),
            onPress: () => setAddSheetTab(tab),
            testID: `discover-add-chip-${tab}`,
            accessibilityLabel: addChipAccessibilityLabel(tab),
          }}
        />
      )}

      {/* Regions tab gets a second-tier venue chip row under the region
          row so the user can drill region → venue without leaving the
          tab. Matches web's `VenueRail` rail-under-region behaviour;
          the "All venues" chip clears the venue sub-filter. Suppressed
          when fewer than two venues exist (a single-venue chip row
          adds clutter for no filter value). */}
      {!showOfflineEmpty &&
        !isLoading &&
        !isEmpty &&
        tab === 'regions' &&
        regionVenueList.length > 1 && (
          <FilterChipsRow
            groups={regionVenueList}
            selected={selectedRegionVenueId}
            onSelect={setSelectedRegionVenueId}
            onLongPress={handleRegionVenueLongPress}
            totalCount={regionVenueList.reduce((n, g) => n + g.count, 0)}
            allLabel="All venues"
            variant="sub"
            hideCounts
            pickerTitle="All venues"
            pickerSearchable
            pickerSearchPlaceholder="Search venues…"
            testIdPrefix="discover-venue-chip"
          />
        )}

      {/* Fixed summary bar. Lives outside the ScrollView so the "N
          upcoming" count + refresh status stay pinned in place while the
          feed scrolls underneath. */}
      {showContent && (
        <View style={styles.summaryRow}>
          <SummaryIcon tab={tab} color={colors.muted} />
          <Text style={[styles.summaryText, { color: colors.muted }]}>
            {filterCount} upcoming ·{' '}
            {ingestPolling.isPolling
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

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={
          isLoading || isEmpty || showOfflineEmpty
            ? styles.scrollFlex
            : styles.scrollContent
        }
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
                activeQuery.error instanceof Error
                  ? activeQuery.error.message
                  : 'Tap to try again.'
              }
              cta={{
                label: 'Try again',
                onPress: () => void activeQuery.refetch(),
              }}
            />
          </View>
        ) : isEmpty ? (
          <EmptyForTab
            tab={tab}
            hasRegions={nearbyHasRegions}
            onOpenAdd={(t) => setAddSheetTab(t)}
          />
        ) : (
          scrollBody
        )}
      </ScrollView>
    </ScreenWrapper>
    <AddToDiscoverSheet
      tab={asAddTab(addSheetTab ?? tab)}
      open={addSheetTab !== null}
      onClose={() => setAddSheetTab(null)}
      onAdded={(id) => {
        // The just-added entity becomes the selected chip so the feed
        // scopes to it immediately (its ingest-pending state up front).
        // Guarded on the sheet's tab still being the active one so a
        // selection can't land on the wrong tab's chip row.
        if (addSheetTab === null || addSheetTab === tab) {
          setSelectedGroupId(id);
        }
      }}
    />
    <UnfollowChipSheet
      open={unfollowChip !== null}
      onClose={() => setUnfollowChip(null)}
      tab={asAddTab(unfollowChip?.tab ?? tab)}
      name={unfollowChip?.name ?? null}
      canRename={unfollowChip?.canRename ?? false}
      showUnfollow={unfollowChip?.canUnfollow ?? true}
      onRename={() => {
        if (unfollowChip) {
          setRenameVenue({ venueId: unfollowChip.id, name: unfollowChip.name });
        }
      }}
      onConfirm={() => {
        if (unfollowChip) {
          void performUnfollow(unfollowChip.tab, unfollowChip.id, unfollowChip.name);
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
  testID = 'discover-load-more',
}: {
  remaining: number;
  pageSize: number;
  onPress: () => void;
  testID?: string;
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
        testID={testID}
        style={({ pressed }) => [
          styles.loadMoreButton,
          { borderColor: colors.rule, backgroundColor: colors.surface },
          pressed && { opacity: 0.7 },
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

/**
 * Build the regions-grouped feed as a flat sequence of direct ScrollView
 * children — `[header, rows, header, rows, …]` — alongside the indices of
 * the header nodes. The caller hands those indices to the ScrollView's
 * `stickyHeaderIndices` so each region subheader pins to the top of the
 * feed and stays there until the next subheader scrolls up to replace it.
 *
 * Returning flat nodes (rather than the nested `<View>` per group the
 * earlier `RegionGroupedList` used) is load-bearing: `stickyHeaderIndices`
 * only sees the ScrollView's *direct* children, so the headers can't be
 * wrapped in a per-group container if they're to stick.
 */
function buildRegionGroupedNodes({
  items,
  groups,
  watchedSet,
  onToggleWatch,
  compact,
  pageSize,
  visibleCounts,
  onShowMore,
  bg,
  ink,
  muted,
  rule,
}: {
  items: NearbyAnnouncementItem[];
  groups: FilterGroup[];
  watchedSet: Set<string>;
  onToggleWatch: WatchToggle;
  compact?: boolean;
  pageSize: number;
  visibleCounts: Record<string, number>;
  onShowMore: (regionId: string) => void;
  bg: string;
  ink: string;
  muted: string;
  rule: string;
}): { nodes: React.ReactNode[]; stickyIndices: number[] } {
  // Bucket items by region id; preserve the group order from the chip list
  // (which is count-desc) so the densest region floats to the top.
  const buckets = new Map<string, NearbyAnnouncementItem[]>();
  for (const item of items) {
    const key = item.regionId ?? '__unknown';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(item);
  }

  const orderedGroups = groups.filter((g) => buckets.has(g.id));
  const nodes: React.ReactNode[] = [];
  const stickyIndices: number[] = [];

  for (const g of orderedGroups) {
    const groupItems = buckets.get(g.id) ?? [];
    // Each region paginates on its own budget. The header keeps the real
    // total ("814 upcoming") while only the visible slice is rendered —
    // the per-region button below reveals the next page for this region
    // without touching the others.
    const visible = visibleCounts[g.id] ?? pageSize;
    const shownItems = groupItems.slice(0, visible);
    const remaining = groupItems.length - shownItems.length;
    // The header's index in the flat node list is what makes it sticky.
    stickyIndices.push(nodes.length);
    nodes.push(
      <View
        key={`region-header-${g.id}`}
        style={[
          styles.regionHeaderSticky,
          { backgroundColor: bg, borderBottomColor: rule },
        ]}
        testID={`discover-region-header-${g.id}`}
      >
        <Text style={[styles.regionHeaderName, { color: ink }]}>{g.name}</Text>
        <Text style={[styles.regionHeaderMeta, { color: muted }]}>
          {g.sublabel ? `${g.sublabel} · ` : ''}
          {groupItems.length} upcoming
        </Text>
      </View>,
    );
    nodes.push(
      <View
        key={`region-rows-${g.id}`}
        style={[styles.regionRows, compact && styles.regionRowsCompact]}
      >
        {shownItems.map((item) => (
          <AnnouncementRow
            key={item.id}
            item={item}
            isWatching={watchedSet.has(item.id)}
            onToggleWatch={onToggleWatch}
            compact={compact}
          />
        ))}
      </View>,
    );
    if (remaining > 0) {
      nodes.push(
        <LoadMoreButton
          key={`region-load-more-${g.id}`}
          remaining={remaining}
          pageSize={pageSize}
          testID={`discover-load-more-${g.id}`}
          onPress={() => onShowMore(g.id)}
        />,
      );
    }
  }

  return { nodes, stickyIndices };
}

function SummaryIcon({
  tab,
  color,
}: {
  tab: DiscoverTab;
  color: string;
}): React.JSX.Element {
  if (tab === 'venues') return <MapPin size={13} color={color} strokeWidth={2} />;
  if (tab === 'artists') return <Users size={13} color={color} strokeWidth={2} />;
  return <Calendar size={13} color={color} strokeWidth={2} />;
}

/**
 * Editorial empty state for the Discover tabs — mirrors the hero that
 * Home / Shows / Venues / Artists already use. EmptyStateHero is safe
 * to mount under iOS now that its title no longer hosts a `MaskedView`
 * inside a parent `<Text>` (see `EmptyStateHero.tsx` docblock).
 *
 * Falls back to the compact `EmptyState` for the "Quiet week" copy —
 * that one fires when the user already has regions configured but the
 * nearby feed is empty, so the editorial-onboarding visual would be
 * out of place (no setup action to drive towards).
 */
function EmptyForTab({
  tab,
  hasRegions,
  onOpenAdd,
}: {
  tab: DiscoverTab;
  hasRegions: boolean | null;
  onOpenAdd: (tab: DiscoverTab) => void;
}): React.JSX.Element {
  if (tab === 'digest') {
    return (
      <View style={styles.emptyHeroWrap}>
        <EmptyStateHero
          kind="discover"
          title="Nothing new for you yet"
          body="Your personalized feed refreshes each morning. Check back after the 08:00 ET digest — new shows at the venues, artists, and regions you follow will show up here."
          action={{ label: 'Follow venues', onPress: () => onOpenAdd('venues') }}
        />
      </View>
    );
  }
  if (tab === 'venues') {
    return (
      <View style={styles.emptyHeroWrap}>
        <EmptyStateHero
          kind="venues"
          title="Follow a venue"
          body="Search a hall, theatre, or dive bar and follow it — upcoming announcements land here as soon as they go on sale."
          action={{ label: 'Search venues', onPress: () => onOpenAdd('venues') }}
        />
      </View>
    );
  }
  if (tab === 'artists') {
    return (
      <View style={styles.emptyHeroWrap}>
        <EmptyStateHero
          kind="artists"
          title="Follow an artist"
          body="Search for an artist and follow them to see their tour announcements the moment they go on sale."
          action={{ label: 'Search artists', onPress: () => onOpenAdd('artists') }}
        />
      </View>
    );
  }
  if (hasRegions === false) {
    return (
      <View style={styles.emptyHeroWrap}>
        <EmptyStateHero
          kind="discover"
          title="Add a region"
          body="Pick a city + radius to surface nearby announcements and power your daily email digest. Up to five fit; start with the city you live in."
          action={{ label: 'Pick a city', onPress: () => onOpenAdd('regions') }}
        />
      </View>
    );
  }
  return (
    <EmptyState
      title="Quiet week"
      subtitle="No new announcements in your saved regions yet. Check back after the next ingest."
    />
  );
}

function addChipLabel(tab: DiscoverTab): string {
  if (tab === 'venues') return 'Follow venue';
  if (tab === 'artists') return 'Follow artist';
  return 'Add region';
}

function groupPickerTitle(tab: DiscoverTab): string {
  if (tab === 'venues') return 'All venues';
  if (tab === 'artists') return 'All artists';
  return 'All regions';
}

function groupSearchPlaceholder(tab: DiscoverTab): string {
  if (tab === 'venues') return 'Search venues…';
  if (tab === 'artists') return 'Search artists…';
  return 'Search regions…';
}

function addChipAccessibilityLabel(tab: DiscoverTab): string {
  if (tab === 'venues') return 'Follow a venue';
  if (tab === 'artists') return 'Follow an artist';
  return 'Add a region';
}

/**
 * Renders -45° diagonal stripes scaled to the parent card's measured
 * dimensions. Used as a background layer on sold-out and cancelled
 * announcements so the row is recognisably struck through without obscuring
 * the text. The comment in this file's header (iOS #263) explains why SVG
 * Pattern/Mask is off the table — we draw explicit <Line> elements instead.
 *
 * The stripes are deliberately pronounced: tighter spacing, thicker strokes
 * and higher opacity than a hairline so the struck-through treatment reads at
 * a glance.
 */
function SoldOutStripes({
  color,
  width,
  height,
}: {
  color: string;
  width: number;
  height: number;
}): React.JSX.Element | null {
  if (width <= 0 || height <= 0) return null;
  const spacing = 6;
  const lines: React.ReactElement[] = [];
  for (let x = -height; x < width; x += spacing) {
    lines.push(
      <Line
        key={x}
        x1={x}
        y1={0}
        x2={x + height}
        y2={height}
        stroke={color}
        strokeWidth={1.5}
        opacity={0.7}
      />,
    );
  }
  return (
    <Svg
      width={width}
      height={height}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {lines}
    </Svg>
  );
}

// Memoized: the feed renders up to PAGE_SIZE (50) of these, and the
// Discover screen re-renders on every ingest-poll tick / watched-set
// update / refetch `isFetching` toggle. Without memo all 50 rows
// reconciled on each of those — the bulk of the scroll/tab lag. Props
// are stable (`item` from the query cache, `onToggleWatch` a stable
// `useCallback`); only the toggled row's `isWatching` changes.
const AnnouncementRow = React.memo(function AnnouncementRow({
  item,
  isWatching,
  onToggleWatch,
  compact = false,
}: {
  // `onSaleSoon` is only present on digest-feed ("New for you") rows; the
  // other tabs pass plain announcement items where it's absent.
  item: AnnouncementItem & { onSaleSoon?: boolean };
  isWatching: boolean;
  onToggleWatch: WatchToggle;
  compact?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const { showToast } = useFeedback();
  const { month, day, year, dow } = formatDateParts(item.showDate);
  const accent = tokens.kindColor(item.kind as Kind);
  const onSale = formatOnSale(item.onSaleDate);
  const onSaleLabel = ON_SALE_LABEL[item.onSaleStatus];
  const ticketUrl = item.ticketUrl;
  const isSoldOut = item.onSaleStatus === 'sold_out';
  const isCancelled = item.onSaleStatus === 'cancelled';
  // Both sold-out and cancelled rows get the struck-through stripe treatment.
  const isStruck = isSoldOut || isCancelled;
  const runMode = isRun(item);
  const runEndLabel =
    runMode && item.runEndDate ? formatRunEnd(item.runEndDate) : null;
  // Festivals are a single experience over a date range; multi-night
  // theatre / comedy / concert runs are N separate performances and
  // need a date pick. Mirrors `discover.watchlist`'s `isDatePickingRun`
  // server-side check.
  const isDatePickingRun = runMode && item.kind !== 'festival';
  const performanceDates = item.performanceDates ?? [];
  const performanceCount = performanceDates.length;
  const [pickDateOpen, setPickDateOpen] = React.useState(false);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [cardSize, setCardSize] = React.useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const onCardLayout = React.useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCardSize((prev) =>
      prev.w === width && prev.h === height ? prev : { w: width, h: height },
    );
  }, []);
  const title = item.productionName ?? item.headliner;

  const navigateToAddForm = React.useCallback(
    (dateHint: string): void => {
      router.push({
        pathname: '/add/form',
        params: {
          kindHint: item.kind,
          headliner: item.productionName ?? item.headliner,
          venueHint: item.venue.name,
          dateHint,
        },
      });
    },
    [router, item.kind, item.productionName, item.headliner, item.venue.name],
  );
  const venueLabel = [item.venue.name, item.venue.city].filter(Boolean).join(' · ');
  const support =
    item.support && item.support.length > 0
      ? `+ ${item.support.join(', ')}`
      : null;
  // Theatre productions use the productionName as the title and don't
  // carry a meaningful headlinerPerformerId for navigation — match the
  // web row which only links when a real performer id is present.
  const headlinerLinkId =
    !item.productionName && item.headlinerPerformerId
      ? item.headlinerPerformerId
      : null;

  const canWatch = !isNonWatchableKind(item.kind);

  const onPress = () => {
    void hapticSelection();
    setSheetOpen(true);
  };

  // On struck (sold-out / cancelled) rows the diagonal stripes are drawn
  // across the whole card, so any text that sits directly over them loses
  // contrast. Punch the stripes out behind each text run with an opaque
  // surface field — the same "hollowed out" treatment that already keeps
  // the Ticketmaster pill readable — so the title / venue / date stay legible
  // at a glance. `alignSelf: 'flex-start'` keeps the field hugging the text
  // (not the full content width); the negative margin offsets the padding so
  // the glyphs stay left-aligned with the un-struck rows.
  const struckTextStyle: TextStyle | null = isStruck
    ? {
        backgroundColor: colors.surface,
        alignSelf: 'flex-start',
        borderRadius: 4,
        paddingHorizontal: 5,
        marginLeft: -5,
        overflow: 'hidden',
      }
    : null;
  const struckDateStyle: ViewStyle | null = isStruck
    ? {
        backgroundColor: colors.surface,
        borderRadius: 6,
        paddingVertical: 4,
      }
    : null;
  // The kind / status badges carry only a ~13%-alpha tint, so the stripes
  // bleed straight through them. On struck rows wrap each badge in an opaque
  // surface plate (same pill radius) so the tint sits on a solid base and the
  // badge text reads — `alignSelf: 'flex-start'` keeps the plate hugging the
  // badge instead of stretching the row.
  const struckBadgePlate: ViewStyle | null = isStruck
    ? {
        backgroundColor: colors.surface,
        borderRadius: RADII.pill,
        alignSelf: 'flex-start',
        overflow: 'hidden',
      }
    : null;

  return (
    <>
    <Pressable
      onPress={onPress}
      onLayout={isStruck ? onCardLayout : undefined}
      accessibilityRole="button"
      accessibilityLabel={`${title} — open actions`}
      testID={`discover-row-${item.id}`}
      style={({ pressed }) => [
        styles.card,
        compact ? styles.cardCompact : null,
        { backgroundColor: compact ? 'transparent' : colors.surface },
        compact && { borderBottomColor: colors.rule },
        isStruck && styles.cardSoldOut,
        pressed && { opacity: 0.9 },
      ]}
    >
      {isStruck && (
        <SoldOutStripes
          color={isCancelled ? colors.danger : colors.ruleStrong}
          width={cardSize.w}
          height={cardSize.h}
        />
      )}

      {/* Left edge bar — kind-coloured, mirrors the Shows-tab ShowCard so
          discover rows read as the same row family. */}
      <View style={[styles.stateBar, { backgroundColor: accent }]} />

      {/* Date column — single-date rows stack MONTH / DAY / DOW / YEAR;
          multi-night runs reuse the same narrow column, closing the range
          with a compact "– END" line and an "N dates" count. */}
      {compact ? (
        // Compact mirrors the Shows-tab ShowCard: month + a shrunk day,
        // dropping the day-of-week / year / run-range lines so the row
        // collapses height-wise.
        <View style={[styles.dateBlock, struckDateStyle]}>
          <Text style={[styles.dateMonth, { color: colors.muted }]}>{month}</Text>
          <Text style={[styles.dateDayCompact, { color: colors.ink }]}>{day}</Text>
        </View>
      ) : runMode && runEndLabel ? (
        <View
          style={[styles.dateBlock, struckDateStyle]}
          testID={`discover-row-run-${item.id}`}
        >
          <Text style={[styles.dateMonth, { color: colors.muted }]}>{month}</Text>
          <Text style={[styles.dateDay, { color: colors.ink }]}>{day}</Text>
          <Text style={[styles.dateRunEnd, { color: colors.ink }]}>
            {runEndLabel}
          </Text>
          <Text style={[styles.dateDow, { color: colors.faint }]}>
            {performanceCount > 0 ? `${performanceCount} dates` : year}
          </Text>
        </View>
      ) : (
        <View style={[styles.dateBlock, struckDateStyle]}>
          <Text style={[styles.dateMonth, { color: colors.muted }]}>{month}</Text>
          <Text style={[styles.dateDay, { color: colors.ink }]}>{day}</Text>
          {dow ? (
            <Text style={[styles.dateDow, { color: colors.faint }]}>{dow}</Text>
          ) : null}
          <Text style={[styles.dateYear, { color: colors.faint }]}>{year}</Text>
        </View>
      )}

      {/* Headliner artwork — joined from the performer record. Falls back
          to the kind-coloured monogram when the announcement has no matched
          performer (most theatre / festival productions). Hidden in compact:
          it's the tallest element in the row, so dropping it is what lets the
          row collapse (matches the Shows-tab ShowCard). */}
      {!compact ? (
        <RemoteImage
          uri={item.headlinerImageUrl ?? null}
          name={title}
          kind={item.kind as Kind}
          size="thumb"
          style={styles.avatar}
        />
      ) : null}

      {/* Content column. Compact collapses the comfortable stack (badges →
          title → support → venue → on-sale) to two lines: a kind badge inline
          with the title, then the venue — matching the Shows-tab ShowCard.
          Sold-out / cancelled rows still read via the struck stripe overlay,
          so dropping the status badge in compact loses no signal. */}
      <View style={[styles.content, compact && styles.contentCompact]}>
        {compact ? (
          <>
            <View style={styles.compactHeadlineRow}>
              <View style={struckBadgePlate}>
                <KindBadge kind={item.kind as Kind} size="sm" />
              </View>
              <Text
                style={[styles.cardTitleCompact, { color: colors.ink }]}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {title}
              </Text>
            </View>
            <Text
              style={[styles.cardVenueCompact, { color: colors.muted }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {venueLabel}
            </Text>
          </>
        ) : (
          <>
            <View style={styles.badgeRow}>
              <View style={struckBadgePlate}>
                <KindBadge kind={item.kind as Kind} size="sm" />
              </View>
              <View style={struckBadgePlate}>
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor:
                        (isCancelled ? colors.danger : accent) + '22',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusLabel,
                      { color: isCancelled ? colors.danger : accent },
                    ]}
                  >
                    {onSaleLabel}
                  </Text>
                </View>
              </View>
            </View>

            {headlinerLinkId ? (
          <Text
            onPress={() => router.push(`/artists/${headlinerLinkId}`)}
            accessibilityRole="link"
            accessibilityLabel={`Open ${title}`}
            style={[styles.cardTitle, { color: colors.ink }, struckTextStyle]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
        ) : (
          <Text
            style={[styles.cardTitle, { color: colors.ink }, struckTextStyle]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
        )}

        {support && (
          <Text
            style={[styles.cardSupport, { color: colors.muted }, struckTextStyle]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {support}
          </Text>
        )}

        {item.venue.id ? (
          <Text
            onPress={() => router.push(`/venues/${item.venue.id}`)}
            accessibilityRole="link"
            accessibilityLabel={`Open ${item.venue.name}`}
            style={[styles.cardVenue, { color: colors.muted }, struckTextStyle]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {venueLabel}
          </Text>
        ) : (
          <Text
            style={[styles.cardVenue, { color: colors.muted }, struckTextStyle]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {venueLabel}
          </Text>
        )}

        {onSale && (
          <Text
            style={[styles.onSaleText, { color: colors.faint }, struckTextStyle]}
            numberOfLines={1}
          >
            {item.onSaleStatus === 'on_sale' ? 'On sale since ' : 'On sale '}
            {onSale}
          </Text>
        )}

        {item.onSaleSoon && (
          <Text style={[styles.onSaleSoon, { color: accent }]} numberOfLines={1}>
            On sale soon
          </Text>
        )}
          </>
        )}
      </View>

      {/* Right column — Ticketmaster jump + chevron, mirroring ShowCard. */}
      {ticketUrl ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            void hapticSelection();
            Linking.openURL(ticketUrl).catch(() => {
              showToast({ kind: 'error', text: "Couldn't open Ticketmaster." });
            });
          }}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Open tickets on Ticketmaster"
          testID={`discover-row-tix-${item.id}`}
          style={({ pressed }) => [
            styles.tixPill,
            { borderColor: colors.ruleStrong, backgroundColor: colors.surface },
            pressed && { opacity: 0.6 },
          ]}
        >
          <TicketmasterMark size={16} />
        </Pressable>
      ) : null}

      <View style={styles.chevronContainer}>
        <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
      </View>
    </Pressable>
    <UpcomingAnnouncementActionSheet
      open={sheetOpen}
      onClose={() => setSheetOpen(false)}
      canWatch={canWatch}
      isWatching={isWatching}
      ticketUrl={ticketUrl}
      onToggleWatch={() => {
        void onToggleWatch(item.id, isWatching);
      }}
      onMarkTicketed={() => {
        // Multi-night runs (theatre / comedy / concert) need the user
        // to pick which night they have tickets for before we open the
        // form — otherwise we'd silently default to runStartDate.
        // Festivals are one experience over a date range, so they skip
        // the picker and pre-fill the start date as before.
        if (isDatePickingRun && performanceDates.length > 1) {
          setPickDateOpen(true);
          return;
        }
        navigateToAddForm(item.showDate);
      }}
    />
    {isDatePickingRun && (
      <PickPerformanceDateSheet
        open={pickDateOpen}
        onClose={() => setPickDateOpen(false)}
        title={title}
        performanceDates={performanceDates}
        onPick={(date) => navigateToAddForm(date)}
      />
    )}
    </>
  );
});

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  segmentWrap: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 12,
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
    fontFamily: 'Geist Sans 500',
    fontSize: 11,
    letterSpacing: 11 * 0.06,
    textTransform: 'uppercase',
  },
  // iOS renders ActivityIndicator size="small" at 20pt — scale it down
  // to sit next to the 11pt summary text without dominating the row.
  summarySpinner: {
    transform: [{ scale: 0.7 }],
  },
  list: {
    paddingHorizontal: 16,
    gap: LIST_ROW_GAP,
  },
  digestRows: {
    gap: LIST_ROW_GAP,
  },
  digestSectionHeader: {
    fontFamily: 'Geist Mono',
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 14,
    marginBottom: 8,
  },
  inlineEmpty: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
  },
  inlineEmptyText: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    lineHeight: 19,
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
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  loadMoreLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 13,
    letterSpacing: -0.1,
  },
  loadMoreMeta: {
    fontFamily: 'Geist Mono',
    fontSize: 10.5,
    letterSpacing: 0.4,
  },
  // Sticky region subheader. Needs an opaque background (set inline from
  // the theme) so feed rows scrolling underneath the pinned header don't
  // bleed through, plus a hairline bottom rule so the pinned bar reads as
  // a divider against the rows below it.
  regionHeaderSticky: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  regionRows: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
    gap: LIST_ROW_GAP,
  },
  regionHeaderName: {
    fontFamily: 'Geist Sans 600',
    fontSize: 15,
    letterSpacing: -0.1,
  },
  regionHeaderMeta: {
    fontFamily: 'Geist Mono',
    fontSize: 10.5,
    letterSpacing: 0.4,
    textTransform: 'lowercase',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
    borderRadius: RADII.lg,
    paddingVertical: 12,
    paddingRight: 12,
  },
  cardSoldOut: {
    overflow: 'hidden',
  },
  // Compact row family — mirrors the Shows-tab ShowCard's compact mode:
  // transparent background, a bottom hairline rule, and a shorter row.
  cardCompact: {
    borderRadius: 0,
    paddingVertical: 7,
    paddingRight: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dateDayCompact: {
    fontFamily: 'Geist Sans 700',
    fontSize: 17,
    lineHeight: 19,
  },
  contentCompact: {
    gap: 1,
  },
  compactHeadlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardTitleCompact: {
    fontFamily: 'Geist Sans 700',
    fontSize: 15,
    lineHeight: 19,
    flex: 1,
    minWidth: 0,
  },
  cardVenueCompact: {
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
    lineHeight: 15,
  },
  // Collapse the inter-row gap so compact rows read as one continuous
  // ruled list (the per-row bottom rule supplies the separation).
  listCompact: {
    gap: 0,
  },
  // Compact regions feed: collapse the inter-row gap so rows read as one
  // continuous ruled list (each compact row supplies its own bottom rule).
  regionRowsCompact: {
    paddingTop: 6,
    gap: 0,
  },
  stateBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: RADII.pill,
    marginRight: 12,
  },
  dateBlock: {
    minWidth: 50,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginRight: 12,
  },
  dateMonth: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
    textTransform: 'uppercase',
  },
  dateDay: {
    fontFamily: 'Geist Sans 700',
    fontSize: 22,
    lineHeight: 26,
  },
  dateDow: {
    fontFamily: 'Geist Sans 400',
    fontSize: 10,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  dateYear: {
    fontFamily: 'Geist Sans 400',
    fontSize: 9,
    letterSpacing: 0.3,
    marginTop: 1,
  },
  dateRunEnd: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 0.2,
    textTransform: 'uppercase',
    marginTop: 1,
  },
  avatar: {
    alignSelf: 'center',
    marginRight: 10,
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    justifyContent: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'nowrap',
  },
  tixPill: {
    alignSelf: 'center',
    width: 30,
    height: 30,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  chevronContainer: {
    justifyContent: 'center',
    paddingLeft: 8,
  },
  cardTitle: {
    fontFamily: 'Geist Sans 700',
    fontSize: 16,
    lineHeight: 21,
  },
  cardSupport: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    lineHeight: 18,
  },
  cardVenue: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    lineHeight: 18,
  },
  statusBadge: {
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: RADII.pill,
  },
  statusLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 10.5 * 0.06,
    textTransform: 'uppercase',
  },
  onSaleText: {
    fontFamily: 'Geist Sans 500',
    fontSize: 11.5,
    letterSpacing: 0.3,
  },
  onSaleSoon: {
    fontFamily: 'Geist Mono',
    fontSize: 9.5,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginTop: 2,
  },
});
