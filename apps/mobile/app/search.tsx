/**
 * Search — omnisearch screen.
 *
 * Pushed from Discover, Artists list, Venues list, and (optionally) the
 * Me tab. The screen takes a query, debounces it 250 ms via
 * `useDebouncedValue` (Wave A), calls `search.global`, and groups
 * results by entity type.
 *
 * No server hit fires while the query is empty (`isEmptyQuery` returns
 * `true`), which is verified in the helper unit tests.
 *
 * Pure helpers (group / highlight / empty-query check) live in
 * `apps/mobile/lib/search.ts` so they are testable without React
 * Native; this file is the thin RN wrapper around them.
 */

import React from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Image,
  Linking,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useRouter, Link, Stack } from 'expo-router';
import {
  Search as SearchIcon,
  X,
  MapPin,
  Plus,
  Check,
  ChevronRight,
  ArrowUpRight,
} from '@/lib/icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '../components/EmptyState';
import { OfflineEmptyState } from '../components/OfflineEmptyState';
import { ContentColumn, DateTile } from '../components/design-system';
import { BackPill, CatalogSection } from '../components/catalog/CatalogParts';
import { TicketmasterMark } from '../components/BrandIcons';
import { useTheme, type Kind } from '@/lib/theme';
import { LIST_ROW_GAP, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { initials, pluralShows } from '@/lib/catalog-display';
import { useAuth } from '@/lib/auth';
import { useNetwork } from '@/lib/network';
import { useFeedback } from '@/lib/feedback';
import { FollowLimitSheet } from '@/components/alerts/FollowLimitSheet';
import { askFollowLimit } from '@/lib/follow-limit';
import { hapticSelection } from '@/lib/haptics';
import { trpc } from '@/lib/trpc';
import { invalidateDiscoverFeeds } from '@/lib/cache';
import { keepSameSearch } from '@showbook/shared';
import { useDebouncedValue } from '@showbook/shared/hooks';
import {
  dedupeDiscoverArtists,
  dedupeDiscoverVenues,
  extractHighlight,
  futureShowToFormParams,
  groupResults,
  searchShowSubtitle,
  isEmptyQuery,
  type DiscoverArtist,
  type DiscoverVenue,
  type FutureShow,
  type GroupedSearchResults,
  type RawGlobalResults,
  type SearchPerformer,
  type SearchShow,
  type SearchVenue,
} from '@/lib/search';

const SEARCH_DEBOUNCE_MS = 250;

/** Ticketmaster's brand blue, the fill behind the swipe-left Tickets action. */
const TICKETMASTER_BLUE = '#026CDF';
const TICKETS_ACTION_WIDTH = 96;

// Hoisted so the `options` reference passed to `<Stack.Screen>` is
// stable across renders. See the same constant in `apps/mobile/app/add/form.tsx`
// for the iOS re-mount cascade this prevents.
const SCREEN_OPTIONS = { presentation: 'modal', gestureEnabled: true } as const;

export default function SearchScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const { token } = useAuth();
  const network = useNetwork();
  const insets = useSafeAreaInsets();

  const [query, setQuery] = React.useState('');
  const debounced = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const trimmed = debounced.trim();
  const empty = isEmptyQuery(trimmed);

  const searchQuery = trpc.search.global.useQuery(
    { query: trimmed },
    {
      // Skip the request when offline — `search.global` has no cached
      // fallback and would only generate a confusing spinner.
      enabled: Boolean(token) && !empty && network.online,
      staleTime: 30_000,
    },
  );

  // Groups opened with "See all", for this query only.
  const [expanded, setExpanded] = React.useState<{ query: string; groups: RawGroup[] }>({
    query: '',
    groups: [],
  });
  const expandedGroups = expanded.query === trimmed ? expanded.groups : [];
  const fullQuery = trpc.search.global.useQuery(
    { query: trimmed, expand: expandedGroups },
    {
      enabled: Boolean(token) && !empty && network.online && expandedGroups.length > 0,
      staleTime: 30_000,
      placeholderData: keepSameSearch(trimmed),
    },
  );
  const seeAll = (group: RawGroup) => ({
    loading: fullQuery.isFetching && expandedGroups.includes(group),
    onPress: () => {
      // Asked for already: loading, or it failed and this is another try.
      if (expandedGroups.includes(group)) {
        if (!fullQuery.isFetching) void fullQuery.refetch();
        return;
      }
      setExpanded({ query: trimmed, groups: [...expandedGroups, group] });
    },
  });

  const results = (expandedGroups.length > 0 ? fullQuery.data : undefined) ?? searchQuery.data;
  const grouped: GroupedSearchResults = React.useMemo(
    () => groupResults((results as RawGlobalResults | undefined) ?? null),
    [results],
  );

  // Upcoming Ticketmaster shows — its own query (and section) so the
  // user's logbook results render without waiting on the TM round-trip.
  const futureShowsQuery = trpc.search.futureShows.useQuery(
    { query: trimmed },
    {
      enabled:
        Boolean(token) && !empty && network.online && trimmed.length >= 2,
      staleTime: 30_000,
    },
  );
  const futureShows = futureShowsQuery.data ?? [];

  // ── Discoverable (not-yet-followed) results ──────────────────────────
  // The same catalog queries the Discover follow sheets use:
  //   - `discover.searchArtists` (Ticketmaster attractions)
  //   - `venues.search` (venue catalog)
  // Gated to ≥2 chars (like Future shows) and online-only — neither has a
  // cached fallback. Deduped against the user's own results and capped so
  // the discoverable rows stay a short, decorated tail under the log
  // sections rather than crowding them.
  const discoverEnabled =
    Boolean(token) && !empty && network.online && trimmed.length >= 2;

  const discoverArtistsQuery = trpc.discover.searchArtists.useQuery(
    { keyword: trimmed },
    { enabled: discoverEnabled, staleTime: 60_000 },
  );
  const discoverVenuesQuery = trpc.venues.search.useQuery(
    { query: trimmed },
    { enabled: discoverEnabled, staleTime: 60_000 },
  );

  const discoverArtists = React.useMemo(
    () => dedupeDiscoverArtists(discoverArtistsQuery.data, grouped.artists.items),
    [discoverArtistsQuery.data, grouped.artists.items],
  );
  const discoverVenues = React.useMemo(
    () => dedupeDiscoverVenues(discoverVenuesQuery.data, grouped.venues.items),
    [discoverVenuesQuery.data, grouped.venues.items],
  );

  // Inline artist follow — mirrors the Discover follow-artist sheet
  // (`performers.followAttraction`). Online-only, no outbox: search is
  // already gated behind a live connection.
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const [followedArtistIds, setFollowedArtistIds] = React.useState<Set<string>>(
    () => new Set(),
  );

  const followAttraction = trpc.performers.followAttraction.useMutation({
    onSuccess: (_data, vars) => {
      void utils.performers.list.invalidate();
      invalidateDiscoverFeeds(queryClient);
      setFollowedArtistIds((prev) => {
        const next = new Set(prev);
        next.add(vars.tmAttractionId);
        return next;
      });
      showToast({ kind: 'success', text: `Following ${vars.name}` });
    },
    onError: async (err, vars) => {
      const asked = await askFollowLimit(err, (replacing) =>
        utils.client.performers.followAttraction.mutate({ ...vars, replacing }),
      );
      if (asked) setFollowedArtistIds((prev) => new Set(prev).add(vars.tmAttractionId));
      if (asked !== null) return;
      showToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not follow artist',
      });
    },
  });

  const onFollowArtist = React.useCallback(
    (artist: DiscoverArtist) => {
      if (followAttraction.isPending) return;
      followAttraction.mutate({
        tmAttractionId: artist.id,
        name: artist.name,
        imageUrl: artist.imageUrl ?? undefined,
        musicbrainzId: artist.mbid ?? undefined,
      });
    },
    [followAttraction],
  );

  const pendingFollowId = followAttraction.isPending
    ? followAttraction.variables?.tmAttractionId
    : undefined;

  // Future-show rows swipe open like Mail: only one stays open, and
  // scrolling the results closes it.
  // Rows report their own ref object, which is stable for the row's life
  // (the methods object inside it is rebuilt on re-renders).
  const openRowRef = React.useRef<SwipeRowRef | null>(null);
  const onRowWillOpen = React.useCallback((row: SwipeRowRef) => {
    if (openRowRef.current && openRowRef.current !== row) openRowRef.current.current?.close();
    openRowRef.current = row;
  }, []);
  const onRowClosed = React.useCallback((row: SwipeRowRef) => {
    if (openRowRef.current === row) openRowRef.current = null;
  }, []);
  const closeOpenRow = React.useCallback(() => {
    openRowRef.current?.current?.close();
    openRowRef.current = null;
  }, []);

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  return (
    <>
      <Stack.Screen options={SCREEN_OPTIONS} />
      <FollowLimitSheet />
      <View style={[styles.screen, { backgroundColor: colors.bg, paddingTop: insets.top + 8 }]}>
        <ContentColumn kind="form" style={styles.column}>
          <View style={styles.header}>
            <BackPill onPress={goBack} accessibilityLabel="Close search" />
            <Text accessibilityRole="header" style={[styles.screenTitle, { color: colors.ink }]}>
              Search
            </Text>
          </View>
          <View style={[styles.searchBar, { backgroundColor: colors.surfaceRaised }]}>
            <SearchIcon size={18} color={colors.muted} strokeWidth={2} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Bleachers, Bowery, 2024…"
              placeholderTextColor={colors.faint}
              autoFocus
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              style={[styles.searchInput, { color: colors.ink }]}
              accessibilityLabel="Search query"
            />
            {query.length > 0 ? (
              <Pressable
                onPress={() => setQuery('')}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                style={styles.clearButton}
              >
                <X size={18} color={colors.muted} strokeWidth={2} />
              </Pressable>
            ) : null}
          </View>
        </ContentColumn>

        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 64 }]}
          keyboardShouldPersistTaps="handled"
          onScrollBeginDrag={closeOpenRow}
        >
          <ContentColumn kind="form" style={[styles.column, styles.results]}>
            {!network.online ? (
              <OfflineEmptyState
                title="Search is offline-only"
                subtitle="Search needs a live connection. Try again when you're back online."
              />
            ) : empty ? (
              <EmptyState
                icon={<SearchIcon size={40} color={colors.faint} strokeWidth={1.5} />}
                title="Search everything"
                subtitle="Find shows, artists, and venues in your log — plus new ones to follow."
              />
            ) : searchQuery.isLoading ? (
              <View style={styles.center}>
                <ActivityIndicator color={colors.muted} />
              </View>
            ) : searchQuery.isError && !searchQuery.data ? (
              <EmptyState
                title="Search failed"
                subtitle={
                  searchQuery.error instanceof Error
                    ? searchQuery.error.message
                    : 'Tap to try again.'
                }
                cta={{
                  label: 'Try again',
                  onPress: () => void searchQuery.refetch(),
                }}
              />
            ) : grouped.total === 0 &&
              futureShows.length === 0 &&
              discoverArtists.length === 0 &&
              discoverVenues.length === 0 &&
              !futureShowsQuery.isLoading &&
              !discoverArtistsQuery.isLoading &&
              !discoverVenuesQuery.isLoading ? (
              <EmptyState
                icon={<SearchIcon size={40} color={colors.faint} strokeWidth={1.5} />}
                title="No matches"
                subtitle={`Nothing matches "${trimmed}". Try a different spelling or fewer words.`}
              />
            ) : (
              <>
                {grouped.shows.count > 0 ? (
                  <Group title="Shows" count={grouped.shows.count} listed={grouped.shows.items.length} seeAll={seeAll('shows')}>
                    {grouped.shows.items.map((s) => (
                      <ShowResultRow key={s.id} show={s} query={trimmed} />
                    ))}
                  </Group>
                ) : null}
                {grouped.artists.count > 0 ? (
                  <Group title="Artists" count={grouped.artists.count} listed={grouped.artists.items.length} seeAll={seeAll('performers')}>
                    {grouped.artists.items.map((p) => (
                      <ArtistResultRow key={p.id} performer={p} query={trimmed} />
                    ))}
                  </Group>
                ) : null}
                {grouped.venues.count > 0 ? (
                  <Group title="Venues" count={grouped.venues.count} listed={grouped.venues.items.length} seeAll={seeAll('venues')}>
                    {grouped.venues.items.map((v) => (
                      <VenueResultRow key={v.id} venue={v} query={trimmed} />
                    ))}
                  </Group>
                ) : null}
                {futureShows.length > 0 ? (
                  <Group title="Future shows">
                    {futureShows.map((s) => (
                      <FutureShowResultRow
                        key={s.tmEventId}
                        show={s}
                        query={trimmed}
                        onWillOpen={onRowWillOpen}
                        onClosed={onRowClosed}
                      />
                    ))}
                  </Group>
                ) : null}
                {discoverArtists.length > 0 ? (
                  <Group title="Artists to follow">
                    {discoverArtists.map((a) => (
                      <DiscoverArtistResultRow
                        key={a.id}
                        artist={a}
                        query={trimmed}
                        followed={followedArtistIds.has(a.id)}
                        pending={pendingFollowId === a.id}
                        onFollow={() => onFollowArtist(a)}
                      />
                    ))}
                  </Group>
                ) : null}
                {discoverVenues.length > 0 ? (
                  <Group title="Venues to follow">
                    {discoverVenues.map((v) => (
                      <DiscoverVenueResultRow key={v.id} venue={v} query={trimmed} />
                    ))}
                  </Group>
                ) : null}
              </>
            )}
          </ContentColumn>
        </ScrollView>
      </View>
    </>
  );
}

type RawGroup = 'shows' | 'performers' | 'venues';

/** A result group: the section heading with its real total, and "See all". */
function Group({
  title,
  count,
  listed = 0,
  seeAll,
  children,
}: {
  title: string;
  /** Every match in the user's own shows; omitted for catalog results. */
  count?: number;
  /** How many of them are listed. */
  listed?: number;
  seeAll?: { loading: boolean; onPress: () => void };
  children: React.ReactNode;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <CatalogSection title={title} count={count}>
      <View style={styles.groupList}>{children}</View>
      {seeAll && count !== undefined && count > listed ? (
        <Pressable
          onPress={seeAll.onPress}
          accessibilityRole="button"
          accessibilityLabel={`See all ${count} ${title.toLowerCase()}`}
          testID={`search-see-all-${title.toLowerCase()}`}
          style={({ pressed }) => [
            styles.seeAll,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Text style={[styles.seeAllText, { color: colors.ink }]}>
            {seeAll.loading ? 'Loading…' : `See all ${count}`}
          </Text>
        </Pressable>
      ) : null}
    </CatalogSection>
  );
}

/**
 * The shared result row: a filled `surface` row (or, for the
 * not-yet-followed results, a dashed outline with no fill), a leading
 * picture or date tile, the highlighted title, a muted second line and a
 * trailing node (chevron by default).
 */
function ResultRow({
  leading,
  title,
  subtitle,
  query,
  trailing,
  dashed = false,
  ...pressable
}: {
  leading: React.ReactNode;
  title: string;
  subtitle: string;
  query: string;
  trailing?: React.ReactNode;
  dashed?: boolean;
} & Omit<React.ComponentProps<typeof Pressable>, 'style' | 'children'>): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      {...pressable}
      style={({ pressed }) => [
        styles.row,
        dashed
          ? [styles.discoverRow, { borderColor: colors.ruleStrong }]
          : { backgroundColor: colors.surface },
        pressed && { backgroundColor: colors.surfaceHover },
      ]}
    >
      {leading}
      <View style={styles.rowContent}>
        <HighlightedText text={title} query={query} style={[styles.rowTitle, { color: colors.ink }]} />
        {subtitle ? (
          <Text style={[styles.rowSubtitle, { color: colors.muted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ?? <ChevronRight size={20} color={colors.muted} strokeWidth={2} />}
    </Pressable>
  );
}

function Avatar({ name, imageUrl }: { name: string; imageUrl: string | null | undefined }): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <View style={[styles.avatar, { backgroundColor: tokens.kindTint('concert') }]}>
      {imageUrl ? (
        <Image source={{ uri: imageUrl }} style={styles.avatarImage} />
      ) : (
        <Text style={[styles.avatarInitial, { color: tokens.kindInk('concert') }]}>
          {initials(name)}
        </Text>
      )}
    </View>
  );
}

function VenueIcon(): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <View style={[styles.venueIcon, { backgroundColor: tokens.kindTint('theatre') }]}>
      <MapPin size={20} color={tokens.kindInk('theatre')} strokeWidth={2} />
    </View>
  );
}

function ShowResultRow({ show, query }: { show: SearchShow; query: string }): React.JSX.Element {
  return (
    <Link href={`/show/${show.id}`} asChild>
      <ResultRow
        leading={<DateTile date={show.date} kind={show.kind as Kind} size="sm" />}
        title={show.title}
        subtitle={searchShowSubtitle(show)}
        query={query}
      />
    </Link>
  );
}

function ArtistResultRow({
  performer,
  query,
}: {
  performer: SearchPerformer;
  query: string;
}): React.JSX.Element {
  return (
    <Link href={`/artists/${performer.id}`} asChild>
      <ResultRow
        leading={<Avatar name={performer.name} imageUrl={performer.imageUrl} />}
        title={performer.name}
        subtitle={pluralShows(performer.showCount)}
        query={query}
      />
    </Link>
  );
}

function VenueResultRow({ venue, query }: { venue: SearchVenue; query: string }): React.JSX.Element {
  return (
    <Link href={`/venues/${venue.id}`} asChild>
      <ResultRow
        leading={<VenueIcon />}
        title={venue.name}
        subtitle={`${venue.city ?? 'Location unknown'}, ${pluralShows(venue.showCount)}`}
        query={query}
      />
    </Link>
  );
}

const TICKETS_ACTION = { name: 'tickets', label: 'Buy tickets on Ticketmaster' };

type SwipeRowRef = React.RefObject<SwipeableMethods | null>;

/**
 * Shows a swipe action only while its own side is open. Gesture Handler 3
 * stopped hiding the closed side, so without this both colours edge the
 * row's rounded corners at rest, and Tickets lies over the Add panel.
 */
function SwipeReveal({
  progress,
  style,
  testID,
  children,
}: {
  progress: SharedValue<number>;
  testID: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}): React.JSX.Element {
  const reveal = useAnimatedStyle(() => ({ opacity: progress.value === 0 ? 0 : 1 }));
  return (
    <Animated.View testID={testID} style={[styles.swipeReveal, style, reveal]}>
      {children}
    </Animated.View>
  );
}

/**
 * An upcoming Ticketmaster show. Tapping the row opens the Add form
 * prefilled with it, and the trailing `+` says so; the round Ticketmaster
 * button beside it opens the event on Ticketmaster (its app when
 * installed, the browser otherwise).
 *
 * The row also swipes: right past half its width adds it (the panel
 * fills as you drag, like Mail), left reveals a Tickets button. Tickets
 * never fires on a full swipe, so a sloppy gesture can't throw the user
 * out of the app. Rows without a primary Ticketmaster link show only the
 * `+` and only swipe right.
 */
function FutureShowResultRow({
  show,
  query,
  onWillOpen,
  onClosed,
}: {
  show: FutureShow;
  query: string;
  onWillOpen: (row: SwipeRowRef) => void;
  onClosed: (row: SwipeRowRef) => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const { showToast } = useFeedback();
  const swipeRef = React.useRef<SwipeableMethods | null>(null);
  // True from the start of a swipe until the row settles open or shut, so
  // releasing a drag never also counts as a tap on the row. Native cancels
  // that press on its own; react-native-web fires it on mouseup.
  const swipingRef = React.useRef(false);
  // True while the Tickets action is revealed: a tap on the row then shuts
  // it rather than adding (react-native-web lets that tap through).
  const ticketsOpenRef = React.useRef(false);
  // A row unmounted by a new query must not stay the screen's open row.
  React.useEffect(() => () => onClosed(swipeRef), [onClosed]);
  const addHref = { pathname: '/add/form', params: futureShowToFormParams(show) } as const;
  const ticketUrl = show.ticketUrl;

  const openTickets = (): void => {
    if (!ticketUrl) return;
    void hapticSelection();
    swipeRef.current?.close();
    Linking.openURL(ticketUrl).catch(() => {
      showToast({ kind: 'error', text: "Couldn't open Ticketmaster." });
    });
  };

  return (
    <ReanimatedSwipeable
      ref={swipeRef}
      friction={1.5}
      overshootLeft={false}
      overshootRight={false}
      rightThreshold={TICKETS_ACTION_WIDTH / 2}
      containerStyle={styles.swipeContainer}
      renderLeftActions={(progress) => (
        <SwipeReveal
          progress={progress}
          style={styles.addReveal}
          testID={`search-future-show-reveal-add-${show.tmEventId}`}
        >
          <View
            style={[styles.addAction, { backgroundColor: colors.accent }]}
            // Screen readers add through the row itself.
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Plus size={20} color={colors.accentText} strokeWidth={2.5} />
            <Text style={[styles.swipeActionLabel, { color: colors.accentText }]}>Add</Text>
          </View>
        </SwipeReveal>
      )}
      renderRightActions={
        ticketUrl
          ? (progress) => (
              <SwipeReveal
                progress={progress}
                testID={`search-future-show-reveal-tickets-${show.tmEventId}`}
              >
                <Pressable
                  onPress={openTickets}
                  // Drawn under the row even when shut; screen readers reach
                  // tickets through the row's accessibility action instead.
                  accessible={false}
                  focusable={false}
                  tabIndex={-1}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  testID={`search-future-show-swipe-tickets-${show.tmEventId}`}
                  style={styles.ticketsAction}
                >
                  <ArrowUpRight size={20} color="#fff" strokeWidth={2.5} />
                  <Text style={[styles.swipeActionLabel, { color: '#fff' }]}>Tickets</Text>
                </Pressable>
              </SwipeReveal>
            )
          : undefined
      }
      onSwipeableOpenStartDrag={() => {
        swipingRef.current = true;
      }}
      onSwipeableCloseStartDrag={() => {
        swipingRef.current = true;
      }}
      onSwipeableWillOpen={() => {
        void hapticSelection();
        onWillOpen(swipeRef);
      }}
      onSwipeableOpen={(direction) => {
        swipingRef.current = false;
        // RIGHT: the row moved right, i.e. the Add panel filled the row.
        if (direction !== SwipeDirection.RIGHT) {
          ticketsOpenRef.current = true;
          return;
        }
        swipeRef.current?.close();
        router.push(addHref);
      }}
      onSwipeableClose={() => {
        swipingRef.current = false;
        ticketsOpenRef.current = false;
        onClosed(swipeRef);
      }}
    >
      {/* Not a <Link>: on web that renders an anchor, and a click on the
          pill would bubble into it and open the Add form as well. */}
      <ResultRow
        onPress={() => {
          if (swipingRef.current) return;
          if (ticketsOpenRef.current) {
            swipeRef.current?.close();
            return;
          }
          router.push(addHref);
        }}
        leading={<DateTile date={show.date} kind={show.kind as Kind} size="sm" />}
        title={show.title}
        subtitle={searchShowSubtitle(show)}
        query={query}
        trailing={
          <View style={styles.futureTrailing}>
            {ticketUrl ? (
              <TicketsPill
                title={show.title}
                onPress={openTickets}
                testID={`search-future-show-tickets-${show.tmEventId}`}
              />
            ) : null}
            <Plus size={20} color={colors.muted} strokeWidth={2} />
          </View>
        }
        accessibilityRole="button"
        accessibilityLabel={`Add ${show.title} to your log`}
        // The Ticketmaster button is inside the row's single accessible
        // element, so screen readers get it as an action instead.
        accessibilityActions={ticketUrl ? [TICKETS_ACTION] : undefined}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === TICKETS_ACTION.name) openTickets();
        }}
        testID={`search-future-show-${show.tmEventId}`}
      />
    </ReanimatedSwipeable>
  );
}

/**
 * The round Ticketmaster button on a future-show row, beside the row's
 * `+` (add). Just the mark, no label, so the venue line keeps its city,
 * which is often all that tells one tour date from the next.
 */
function TicketsPill({
  title,
  onPress,
  testID,
}: {
  title: string;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="link"
      accessibilityLabel={`Buy tickets for ${title} on Ticketmaster`}
      testID={testID}
      style={({ pressed }) => [
        styles.ticketsPill,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
      ]}
    >
      <TicketmasterMark size={20} />
    </Pressable>
  );
}

/**
 * A not-yet-followed artist (Ticketmaster attraction). Drawn with a
 * dashed outline + an accent "Follow" pill so it reads as an add action
 * rather than a log entry. Tapping the row (or the pill) follows inline.
 */
function DiscoverArtistResultRow({
  artist,
  query,
  followed,
  pending,
  onFollow,
}: {
  artist: DiscoverArtist;
  query: string;
  followed: boolean;
  pending: boolean;
  onFollow: () => void;
}): React.JSX.Element {
  return (
    <ResultRow
      onPress={followed || pending ? undefined : onFollow}
      disabled={followed || pending}
      accessibilityRole="button"
      accessibilityLabel={followed ? `Following ${artist.name}` : `Follow ${artist.name}`}
      testID={`search-discover-artist-${artist.id}`}
      dashed
      leading={<Avatar name={artist.name} imageUrl={artist.imageUrl} />}
      title={artist.name}
      subtitle={followed ? 'Following' : 'Not in your log'}
      query={query}
      trailing={<FollowPill followed={followed} pending={pending} />}
    />
  );
}

/**
 * A not-yet-followed venue from the catalog. Drawn like the
 * discoverable artists; links into the venue detail screen (where the
 * follow control lives) rather than following inline.
 */
function DiscoverVenueResultRow({
  venue,
  query,
}: {
  venue: DiscoverVenue;
  query: string;
}): React.JSX.Element {
  return (
    <Link href={`/venues/${venue.id}`} asChild>
      <ResultRow
        accessibilityRole="button"
        accessibilityLabel={`View ${venue.name}`}
        testID={`search-discover-venue-${venue.id}`}
        dashed
        leading={<VenueIcon />}
        title={venue.name}
        subtitle={`${venue.city ?? 'Location unknown'}, not in your log`}
        query={query}
      />
    </Link>
  );
}

/** Follow affordance shared by the discoverable rows. */
function FollowPill({
  followed,
  pending,
}: {
  followed: boolean;
  pending: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  if (pending) {
    return (
      <View style={[styles.followPill, { backgroundColor: colors.surfaceRaised }]}>
        <ActivityIndicator size="small" color={colors.muted} />
      </View>
    );
  }
  if (followed) {
    return (
      <View style={[styles.followPill, { backgroundColor: colors.surfaceRaised }]}>
        <Check size={14} color={colors.ink} strokeWidth={2.5} />
        <Text style={[styles.followPillLabel, { color: colors.ink }]}>Following</Text>
      </View>
    );
  }
  return (
    <View style={[styles.followPill, { backgroundColor: colors.accent }]}>
      <Plus size={14} color={colors.accentText} strokeWidth={2.5} />
      <Text style={[styles.followPillLabel, { color: colors.accentText }]}>Follow</Text>
    </View>
  );
}

function HighlightedText({
  text,
  query,
  style,
}: {
  text: string;
  query: string;
  style: React.ComponentProps<typeof Text>['style'];
}): React.JSX.Element {
  const { tokens } = useTheme();
  const match = extractHighlight(text, query, 24);
  if (!match) {
    return (
      <Text style={style} numberOfLines={1} ellipsizeMode="tail">
        {text}
      </Text>
    );
  }
  return (
    <Text style={style} numberOfLines={1} ellipsizeMode="tail">
      {match.before}
      <Text style={{ color: tokens.colors.accentStrong, fontFamily: 'Figtree 700' }}>
        {match.match}
      </Text>
      {match.after}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  column: {
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: 16,
  },
  header: {
    gap: 12,
    paddingBottom: 12,
  },
  seeAll: {
    minHeight: 44,
    marginTop: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADII.pill,
  },
  seeAllText: {
    ...TYPE_RAMP.body,
    fontFamily: 'Figtree 700',
  },
  screenTitle: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 4,
    borderRadius: RADII.pill,
  },
  searchInput: {
    flex: 1,
    ...TYPE_RAMP.body,
    paddingVertical: 0,
  },
  clearButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingTop: 20,
    flexGrow: 1,
  },
  results: {
    gap: 24,
    flexGrow: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
  },
  groupList: {
    gap: LIST_ROW_GAP,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: RADII.md,
  },
  discoverRow: {
    // Dashed outline + no fill so a not-yet-followed result reads as an
    // "add" affordance, visually distinct from the filled log-result rows.
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  swipeContainer: {
    borderRadius: RADII.md,
    overflow: 'hidden',
  },
  swipeReveal: {
    flexDirection: 'row',
  },
  addReveal: {
    width: '100%',
  },
  addAction: {
    // Fills the row, so the open point (and the add threshold, half of
    // it) is the row's own width: a deliberate, Mail-style full swipe.
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
  },
  ticketsAction: {
    // Reaches under the row's rounded right edge so no background shows
    // through the corners while the action is revealed.
    width: TICKETS_ACTION_WIDTH + RADII.md,
    marginLeft: -RADII.md,
    paddingLeft: RADII.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    backgroundColor: TICKETMASTER_BLUE,
  },
  swipeActionLabel: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  futureTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  ticketsPill: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADII.pill,
  },
  followPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: RADII.pill,
  },
  followPillLabel: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  rowContent: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
  rowSubtitle: {
    ...TYPE_RAMP.bodySmall,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: 44,
    height: 44,
  },
  avatarInitial: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  venueIcon: {
    width: 44,
    height: 44,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
