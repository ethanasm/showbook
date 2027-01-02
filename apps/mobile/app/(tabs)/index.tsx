/**
 * Home tab — Datebook (plan Task 4.1, screen M2).
 *
 * Composition:
 *   - Header: brand wordmark, stat line, Search and Me.
 *   - Kind chips: All, Concerts, Comedy, Theatre, Festivals. A kind scopes
 *     every section.
 *   - Get started checklist, until every step is done or it is dismissed.
 *   - Next up: the next dated upcoming show (today's ticketed show wins,
 *     as "Tonight") as the accent `Ticket`.
 *   - Upcoming, Recently, Watching: stub rows, each with a More
 *     button that opens the same action sheet long-press opens.
 * The section rules live in `lib/home-format.ts` (`buildHomeSections`).
 *
 * Width classes (plan §3.2): phone is one column, with the header, chips
 * and ticket pinned to the top while the lists scroll under them; medium caps the content
 * at 720 with the ticket full width and the lists two up; tablet puts the
 * chips, checklist and ticket in a left column and the lists in a right
 * one, capped at 1200.
 *
 * Data: one `shows.list` read through `useCachedQuery`, so the persisted
 * cache keeps the screen warm across cold starts and offline.
 */

import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, type Href } from 'expo-router';
import { Calendar } from '@/lib/icons';
import { HomeHeader } from '../../components/HomeHeader';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { kindFilterNoun, type KindFilterValue } from '../../components/KindFilterMenu';
import { EmptyState } from '../../components/EmptyState';
import {
  GetStartedHub,
  useGetStartedDismissed,
  type GetStartedStep,
} from '../../components/GetStartedHub';
import { ShowCardListSkeleton } from '../../components/skeletons';
import { ShowActionSheet, type ShowActionSheetHeader } from '../../components/ShowActionSheet';
import { MarkTicketedSheet } from '../../components/MarkTicketedSheet';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { ContentColumn } from '../../components/design-system';
import { HomeKindChips } from '../../components/home/HomeKindChips';
import { NextUpTicket } from '../../components/home/NextUpTicket';
import { HomeShowRow } from '../../components/home/HomeShowRow';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { LIST_ROW_GAP, TYPE_RAMP } from '@/lib/theme-utils';
import { applyEffectiveShowState, hasProductionLabel, isNonWatchableKind } from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { trpc } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { showSheetHeader } from '@/lib/sheet-headers';
import { useLayout } from '@/lib/responsive';
import { showCoverImageSource, venueImageSource } from '@/lib/images';
import { tabBarScrollInset } from '../../components/TabBarSafeArea';
import {
  buildHomeSections,
  countOnDeck,
  countThisYear,
  daysAwayLabel,
  headlinerImageUrl,
  homeHeadliner,
  homeLayout,
  localYmd,
  HOME_SPLIT_MAX_WIDTH,
  type HomeLayout,
} from '@/lib/home-format';

// Derive the per-row shape from the tRPC vanilla client to avoid pulling in
// `@trpc/server` types directly.
type ShowsListData = Awaited<
  ReturnType<ReturnType<typeof trpc.useUtils>['client']['shows']['list']['query']>
>;
type ShowsListItem = ShowsListData[number];

/** Non-watchable kinds (film / unknown) render as concerts, as before. */
function displayKind(row: ShowsListItem): Kind {
  return isNonWatchableKind(row.kind) ? 'concert' : (row.kind as Kind);
}

/**
 * The ticket picture. Production shows (theatre, named festivals) use the
 * show's cover; festivals otherwise use the venue photo (a lineup member's
 * face would misrepresent the event); everything else the headliner's
 * photo, then the venue photo. Null falls through to the kind monogram.
 */
function ticketImageSource(
  row: ShowsListItem,
  token: string | null,
): { uri: string; headers?: Record<string, string> } | null {
  if (hasProductionLabel(row)) {
    const cover = showCoverImageSource({ id: row.id, coverImageUrl: row.coverImageUrl }, token);
    if (cover) return cover;
  }
  if (row.kind === 'festival') return venueImageSource(row.venue, token);
  const performerImage = headlinerImageUrl(row);
  if (performerImage) return { uri: performerImage };
  return venueImageSource(row.venue, token);
}

export default function HomeScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  // Whether this account gets the music-service doors in Get started.
  // Home stays mounted under the tabs, so this also keeps the persisted
  // answer warm for an offline launch.
  const access = useAccountAccess();
  const utils = trpc.useUtils();
  const router = useRouter();
  const { breakpoint } = useLayout();
  const layout = homeLayout(breakpoint);
  const [actionSheetFor, setActionSheetFor] = React.useState<{
    id: string;
    state: ShowState;
    date: string | null;
    ticketUrl: string | null;
    header: ShowActionSheetHeader;
  } | null>(null);
  const [markTicketedForId, setMarkTicketedForId] = React.useState<string | null>(null);
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');

  const showsQuery = useCachedQuery<ShowsListItem[]>({
    queryKey: ['mobile', 'home', 'shows.list'],
    queryFn: () => utils.client.shows.list.query({}),
    enabled: Boolean(token),
  });

  // Row density follows the server-synced `preferences.compactMode`, like
  // the Shows tab. The ticket keeps its full treatment.
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: Boolean(token),
  });
  const compact = prefsQuery.data?.preferences?.compactMode ?? false;

  // Setup-checklist inputs. Cache keys match the Discover tab's so a
  // follow made there checks the step off here without a refetch.
  const followedVenuesQuery = useCachedQuery<{ id: string }[]>({
    queryKey: ['mobile', 'venues', 'followed'],
    queryFn: () => utils.client.venues.followed.query(),
    enabled: Boolean(token),
  });
  const followedArtistsQuery = useCachedQuery<{ id: string }[]>({
    queryKey: ['mobile', 'artists', 'followed'],
    queryFn: () => utils.client.performers.followed.query(),
    enabled: Boolean(token),
  });
  const { dismissed: checklistDismissed, dismiss: dismissChecklist } =
    useGetStartedDismissed();

  const refreshControl = useThemedRefreshControl(
    showsQuery.isFetching && !showsQuery.isLoading,
    () => showsQuery.refetch(),
  );

  // Effective state first: a show you have tickets for turns into one you
  // went to when its day is over, at 4 AM.
  const rows = React.useMemo(
    () => (showsQuery.data ?? []).map((r) => applyEffectiveShowState(r)),
    [showsQuery.data],
  );
  const today = localYmd();
  // Tonight's show leaves the top at 4 AM, so the sections depend on the clock.
  const now = useMinuteClock();
  const sections = React.useMemo(
    () => buildHomeSections(rows, kindFilter, now),
    [rows, kindFilter, now],
  );
  const headerCounts = React.useMemo(
    () => ({
      upcoming: countOnDeck(rows, today),
      thisYear: countThisYear(rows, new Date().getFullYear()),
    }),
    [rows, today],
  );

  const hasFollows =
    (followedVenuesQuery.data?.length ?? 0) > 0 ||
    (followedArtistsQuery.data?.length ?? 0) > 0;
  const hasRegion = (prefsQuery.data?.regions?.length ?? 0) > 0;
  const checklistSteps: GetStartedStep[] = [
    { id: 'add', label: 'Add your first show', done: sections.total > 0, href: '/add' },
    { id: 'follow', label: 'Follow an artist or venue', done: hasFollows, href: '/discover' },
    { id: 'region', label: 'Set a home region', done: hasRegion, href: '/discover' },
  ];
  // Wait for every input so a cold load doesn't flash unchecked steps.
  const checklistReady =
    followedVenuesQuery.data !== undefined &&
    followedArtistsQuery.data !== undefined &&
    prefsQuery.data !== undefined;
  const showChecklist =
    !checklistDismissed &&
    checklistReady &&
    sections.total > 0 &&
    checklistSteps.some((s) => !s.done);

  // Same header and ticket row as the Shows tab's sheet for this show.
  const openSheet = (row: ShowsListItem) =>
    setActionSheetFor({
      id: row.id,
      state: row.state as ShowState,
      date: row.date,
      ticketUrl: row.ticketUrl ?? null,
      header: showSheetHeader({
        title: homeHeadliner(row),
        venueName: row.venue.name,
        date: row.date,
        kind: displayKind(row),
      }),
    });

  const renderRow = (row: ShowsListItem) => (
    <HomeShowRow
      key={row.id}
      show={{
        id: row.id,
        kind: displayKind(row),
        state: row.state as ShowState,
        headliner: homeHeadliner(row),
        venue: row.venue.name,
        city: row.venue.city ?? null,
        date: row.date,
      }}
      daysAway={daysAwayLabel(row.date, today, row.endDate)}
      compact={compact}
      onPress={() => router.push(`/show/${row.id}`)}
      onLongPress={() => openSheet(row)}
    />
  );

  const noun = kindFilter === 'all' ? '' : kindFilterNoun(kindFilter as Kind);

  // ── Blocks ──────────────────────────────────────────────────────────────

  const chips = (
    <HomeKindChips
      value={kindFilter}
      onChange={setKindFilter}
      trailingInset={layout === 'stack' ? 16 : 0}
    />
  );

  const checklist = showChecklist ? (
    <GetStartedHub variant="card" steps={checklistSteps} onDismiss={dismissChecklist} />
  ) : null;

  const hero = sections.hero;
  const ticket = hero ? (
    <NextUpTicket
      show={{
        id: hero.id,
        kind: displayKind(hero),
        state: hero.state as ShowState,
        attendance: hero.attendance,
        ticketStatus: hero.ticketStatus,
        headliner: homeHeadliner(hero),
        venue: hero.venue.name,
        city: hero.venue.city ?? null,
        date: hero.date,
        endDate: hero.endDate,
      }}
      isTonight={sections.heroIsToday}
      {...(() => {
        const src = ticketImageSource(hero, token);
        return src ? { imageUrl: src.uri, imageHeaders: src.headers } : {};
      })()}
      onPress={() => router.push(`/show/${hero.id}`)}
      onLongPress={() => openSheet(hero)}
    />
  ) : null;

  // Filtered: Upcoming and Recently always render, with a per-
  // section "no shows for this kind" line, except an empty Upcoming under a
  // ticket of that kind (the ticket is the upcoming bucket then).
  const upcomingSection =
    sections.upcoming.length > 0 || (sections.isFiltered && !hero) ? (
      <Section
        testID="home-section-upcoming"
        compact={compact}
        title="Upcoming"
        seeAll={{
          count: sections.upcomingTotal,
          href: { pathname: '/(tabs)/shows', params: { bucket: 'upcoming' } },
          a11yLabel: 'See all upcoming shows',
        }}
      >
        {sections.upcoming.length > 0 ? (
          sections.upcoming.map(renderRow)
        ) : (
          <SectionEmpty text={`No upcoming ${noun} shows.`} />
        )}
      </Section>
    ) : null;

  const recentSection =
    sections.recent.length > 0 || sections.isFiltered ? (
      <Section
        testID="home-section-recent"
        compact={compact}
        title="Recently"
        seeAll={{
          count: sections.pastTotal,
          href: { pathname: '/(tabs)/shows', params: { bucket: 'past' } },
          a11yLabel: 'See all past shows',
        }}
      >
        {sections.recent.length > 0 ? (
          sections.recent.map(renderRow)
        ) : (
          <SectionEmpty text={`No past ${noun} shows yet.`} />
        )}
      </Section>
    ) : null;

  const wishlistSection =
    sections.wishlist.length > 0 ? (
      <Section testID="home-section-wishlist" title="Watching, no date yet" compact={compact}>
        {sections.wishlist.map(renderRow)}
      </Section>
    ) : null;

  const nothingOnDeck =
    !sections.isFiltered &&
    !hero &&
    sections.upcoming.length === 0 &&
    sections.recent.length === 0 &&
    sections.wishlist.length === 0 ? (
      <EmptyState
        icon={<Calendar size={40} color={colors.faint} strokeWidth={1.5} />}
        title="Nothing on deck"
        subtitle="Add a show, or watch one in Discover, to see it here."
      />
    ) : null;

  const lists =
    layout === 'twoUp' ? (
      <View style={styles.twoUp}>
        <View style={styles.col}>
          {upcomingSection}
          {wishlistSection}
        </View>
        <View style={styles.col}>{recentSection}</View>
      </View>
    ) : (
      <>
        {upcomingSection}
        {recentSection}
        {wishlistSection}
      </>
    );

  const header = (
    <HomeHeader
      upcomingCount={headerCounts.upcoming}
      thisYearCount={headerCounts.thisYear}
      actions={[<SearchTopBarAction key="search" />, <MeTopBarAction key="me" />]}
    />
  );

  // Phone only: the header, chips and ticket stay pinned while the rest
  // scrolls. Loading, error and the empty hub have nothing to pin, and
  // wider layouts have the room to scroll the header away.
  const pinned =
    layout === 'stack' &&
    !showsQuery.isLoading &&
    !(showsQuery.isError && !showsQuery.data) &&
    sections.total > 0;

  let body: React.ReactNode;
  if (showsQuery.isLoading) {
    body = <ShowCardListSkeleton count={4} />;
  } else if (showsQuery.isError && !showsQuery.data) {
    body = (
      <EmptyState
        title="Couldn't load your shows"
        subtitle={
          showsQuery.error instanceof Error ? showsQuery.error.message : 'Tap to try again.'
        }
        cta={{ label: 'Try again', onPress: () => void showsQuery.refetch() }}
      />
    );
  } else if (sections.total === 0) {
    body = <GetStartedHub variant="expanded" access={access} />;
  } else if (layout === 'split') {
    body = (
      <View style={styles.split}>
        <View style={[styles.col, styles.splitLead]}>
          {chips}
          {checklist}
          {ticket}
        </View>
        <View style={styles.col}>
          {lists}
          {nothingOnDeck}
        </View>
      </View>
    );
  } else if (pinned) {
    // The pinned block above holds the chips and ticket; the checklist moves
    // under it so it scrolls with the lists instead of eating pinned height.
    body = (
      <>
        {checklist}
        {lists}
        {nothingOnDeck}
      </>
    );
  } else {
    body = (
      <>
        {chips}
        {checklist}
        {ticket}
        {lists}
        {nothingOnDeck}
      </>
    );
  }

  const hub = !showsQuery.isLoading && !showsQuery.isError && sections.total === 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScrollView
        contentInsetAdjustmentBehavior={tabBarScrollInset}
        contentContainerStyle={[styles.scroll, hub && styles.scrollFlex]}
        refreshControl={refreshControl}
        stickyHeaderIndices={pinned ? [0] : undefined}
      >
        {pinned ? (
          // A keyed array, not a Fragment: stickyHeaderIndices counts the
          // ScrollView's direct children and a Fragment is one child.
          [
            // Opaque, so rows scrolling underneath don't show through.
            <View key="pinned" style={[styles.pinned, { backgroundColor: colors.bg }]}>
              {header}
              {chips}
              {ticket}
            </View>,
            <View key="body" style={[styles.frame, styles.pinnedBody]}>
              {body}
            </View>,
          ]
        ) : (
          <Frame layout={layout}>
            {header}
            {body}
          </Frame>
        )}
      </ScrollView>

      {actionSheetFor ? (
        <ShowActionSheet
          open
          onClose={() => setActionSheetFor(null)}
          showId={actionSheetFor.id}
          state={actionSheetFor.state}
          date={actionSheetFor.date}
          ticketUrl={actionSheetFor.ticketUrl}
          header={actionSheetFor.header}
          onMarkTicketed={() => setMarkTicketedForId(actionSheetFor.id)}
        />
      ) : null}
      {markTicketedForId ? (
        <MarkTicketedSheet
          open
          onClose={() => setMarkTicketedForId(null)}
          showId={markTicketedForId}
        />
      ) : null}
    </View>
  );
}

/** The screen's column for the width class (see the header comment). */
function Frame({ layout, children }: { layout: HomeLayout; children: React.ReactNode }) {
  if (layout === 'twoUp') {
    return (
      <ContentColumn kind="list" style={[styles.frame, styles.frameMedium]}>
        {children}
      </ContentColumn>
    );
  }
  if (layout === 'split') {
    return <View style={[styles.frame, styles.frameTablet]}>{children}</View>;
  }
  return <View style={[styles.frame, styles.framePhone]}>{children}</View>;
}

function Section({
  title,
  children,
  seeAll,
  testID,
  compact = false,
}: {
  compact?: boolean;
  title: string;
  children: React.ReactNode;
  /** "See all N": opens the Shows tab on the matching bucket. */
  seeAll?: { count: number; href: Href; a11yLabel: string };
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const router = useRouter();
  return (
    <View testID={testID} style={styles.section}>
      <View style={styles.sectionHead}>
        <Text
          accessibilityRole="header"
          style={[styles.sectionTitle, { color: tokens.colors.ink }]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {seeAll ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={seeAll.a11yLabel}
            hitSlop={12}
            onPress={() => router.push(seeAll.href)}
            style={({ pressed }) => [styles.seeAll, pressed && styles.pressed]}
          >
            <Text style={[styles.seeAllText, { color: tokens.colors.muted }]}>
              {seeAll.count > 0 ? `See all ${seeAll.count}` : 'See all'}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <View style={[styles.sectionList, compact && styles.sectionListCompact]}>{children}</View>
    </View>
  );
}

/** A filtered section with no shows of that kind. */
function SectionEmpty({ text }: { text: string }): React.JSX.Element {
  const { tokens } = useTheme();
  return <Text style={[styles.sectionEmpty, { color: tokens.colors.muted }]}>{text}</Text>;
}

const styles = StyleSheet.create({
  scroll: {
    paddingBottom: 32,
  },
  scrollFlex: {
    flexGrow: 1,
  },
  frame: {
    gap: 16,
    flexGrow: 1,
  },
  framePhone: {
    paddingTop: 12,
    paddingHorizontal: 16,
  },
  // Pinned phone layout: the block holds what framePhone gives the whole
  // column, and the body below it takes the horizontal inset.
  pinned: {
    gap: 16,
    paddingTop: 12,
    paddingBottom: 12,
    paddingHorizontal: 16,
  },
  pinnedBody: {
    paddingHorizontal: 16,
  },
  frameMedium: {
    paddingTop: 28,
    paddingHorizontal: 24,
  },
  frameTablet: {
    width: '100%',
    maxWidth: HOME_SPLIT_MAX_WIDTH,
    alignSelf: 'center',
    paddingTop: 36,
    paddingHorizontal: 36,
  },
  split: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 28,
  },
  splitLead: {
    flex: 1.1,
  },
  twoUp: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  col: {
    flex: 1,
    minWidth: 0,
    gap: 16,
  },
  section: {
    gap: 8,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTitle: {
    flexShrink: 1,
    fontFamily: TYPE_RAMP.screenTitle.fontFamily,
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: 20 * -0.02,
  },
  seeAll: {
    minHeight: 24,
    justifyContent: 'center',
  },
  seeAllText: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.6,
  },
  sectionList: {
    gap: LIST_ROW_GAP,
  },
  sectionListCompact: {
    gap: 0,
  },
  sectionEmpty: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: 14,
    lineHeight: 19,
    paddingVertical: 6,
  },
});
