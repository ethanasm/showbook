/**
 * Home: the one show that matters now on its ticket, then what is coming up
 * and what was last. Mirrors the website's Home.
 *
 * Which show is on the ticket, the lists and the words come from
 * `homeSections` in `@showbook/shared`; the ticket is the show page's
 * `ShowHero`, so the two can't disagree about the night.
 *
 * One column up to 899pt (the lists' readable width on a tablet), then the
 * ticket across the top with the lists side by side under it.
 *
 * The shows come from one `shows.list` read through `useCachedQuery`, so the
 * screen opens from the phone's own copy on a cold start and offline.
 */

import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, type Href } from 'expo-router';
import {
  getHeadliner,
  hasProductionLabel,
  homeRowDate,
  homeRowDetail,
  homeSections,
  isNonWatchableKind,
  pickHeadliner,
  venueStamp,
  playsAt,
} from '@showbook/shared';
import { useNow } from '@showbook/shared/hooks';
import { Calendar, MapPin, Ticket, WifiOff } from '@/lib/icons';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { useAuth } from '@/lib/auth';
import { trpc } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { useNetwork } from '@/lib/network';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import { showSheetHeader } from '@/lib/sheet-headers';
import { useLayout } from '@/lib/responsive';
import { showCoverImageSource, venueImageSource } from '@/lib/images';
import { useFeedback } from '@/lib/feedback';
import { HomeHeader } from '../../components/HomeHeader';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { EmptyState } from '../../components/EmptyState';
import { ShowCardListSkeleton } from '../../components/skeletons';
import { ShowActionSheet, type ShowActionSheetHeader } from '../../components/ShowActionSheet';
import { MarkTicketedSheet } from '../../components/MarkTicketedSheet';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { ContentColumn } from '../../components/design-system';
import { FirstVisit } from '../../components/home/FirstVisit';
import {
  GetStartedCard,
  useGetStartedDismissed,
  type GetStartedStep,
} from '../../components/home/GetStartedCard';
import { HomeLink } from '../../components/home/HomeLink';
import { HomeShowRow } from '../../components/home/HomeShowRow';
import { ShowHero, type HeroAction } from '../../components/show-page';
import { tabBarScrollInset } from '../../components/TabBarSafeArea';

// Derive the per-row shape from the tRPC vanilla client to avoid pulling in
// `@trpc/server` types directly.
type ShowsListData = Awaited<
  ReturnType<ReturnType<typeof trpc.useUtils>['client']['shows']['list']['query']>
>;
type ShowsListItem = ShowsListData[number];

/** Non-watchable kinds (film / unknown) render as concerts. */
const displayKind = (row: ShowsListItem): Kind =>
  isNonWatchableKind(row.kind) ? 'concert' : (row.kind as Kind);

/**
 * The ticket's picture: the show's own cover for a production, the venue for
 * a festival without one (one act's face would misrepresent it), otherwise
 * the headliner, then the venue.
 */
function ticketPhoto(row: ShowsListItem, token: string | null) {
  if (hasProductionLabel(row)) {
    const cover = showCoverImageSource({ id: row.id, coverImageUrl: row.coverImageUrl }, token);
    if (cover) return cover;
  }
  const headliner = row.kind === 'festival' ? null : pickHeadliner(row)?.performer.imageUrl;
  return headliner ? { uri: headliner } : venueImageSource(row.venue, token);
}

export default function HomeScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const router = useRouter();
  const wide = useLayout().breakpoint === 'tablet';
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const now = useNow();
  const [sheet, setSheet] = React.useState<{
    id: string;
    state: ShowState;
    date: string | null;
    ticketUrl: string | null;
    header: ShowActionSheetHeader;
  } | null>(null);
  const [markTicketedId, setMarkTicketedId] = React.useState<string | null>(null);

  const showsQuery = useCachedQuery<ShowsListItem[]>({
    queryKey: ['mobile', 'home', 'shows.list'],
    queryFn: () => utils.client.shows.list.query({}),
    enabled: Boolean(token),
  });
  // What the setup steps check. The keys match the Discover tab's, so a
  // follow made there ticks the step here without another request.
  const prefsQuery = trpc.preferences.get.useQuery(undefined, { enabled: Boolean(token) });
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
  const { dismissed, dismiss } = useGetStartedDismissed();

  const refreshControl = useThemedRefreshControl(
    showsQuery.isFetching && !showsQuery.isLoading,
    () => showsQuery.refetch(),
  );

  const shows = showsQuery.data;
  const { hero, heading, upcoming, recent, undated } = React.useMemo(
    () => homeSections(shows ?? [], now),
    [shows, now],
  );

  const open = (row: ShowsListItem) => router.push(`/show/${row.id}`);
  const openSheet = (row: ShowsListItem) =>
    setSheet({
      id: row.id,
      state: row.state,
      date: row.date,
      ticketUrl: row.ticketUrl ?? null,
      header: showSheetHeader({
        title: getHeadliner(row),
        venueName: playsAt(row),
        date: row.date,
        kind: displayKind(row),
      }),
    });

  const list = (title: string, testID: string, rows: ShowsListItem[], more?: Href) =>
    rows.length === 0 ? null : (
      <View testID={testID} key={testID}>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={[styles.listTitle, { color: colors.ink }]}>
            {title}
          </Text>
          {more ? (
            <HomeLink label="See all" accessibilityLabel={`See all: ${title}`} onPress={() => router.push(more)} />
          ) : null}
        </View>
        {rows.map((row, i) => (
          <HomeShowRow
            key={row.id}
            id={row.id}
            kind={displayKind(row)}
            state={row.state}
            attendance={row.attendance}
            title={getHeadliner(row)}
            date={homeRowDate(row)}
            detail={homeRowDetail(row)}
            wide={wide}
            ruled={i > 0}
            onPress={() => open(row)}
            onLongPress={() => openSheet(row)}
          />
        ))}
      </View>
    );

  const coming = list('Coming up', 'home-section-upcoming', upcoming, {
    pathname: '/(tabs)/shows',
    params: { bucket: 'upcoming' },
  });
  const lately = list('Recently', 'home-section-recent', recent, {
    pathname: '/(tabs)/shows',
    params: { bucket: 'past' },
  });
  const someday = list('No date yet', 'home-section-undated', undated);

  const night = hero?.night.look === 'night';
  const ticketUrl = night && hero.show.state === 'ticketed' ? hero.show.ticketUrl : null;
  const action: HeroAction | null = !hero
    ? null
    : ticketUrl
      ? {
          label: 'Open tickets',
          external: true,
          testID: 'home-open-tickets',
          onPress: () => {
            void hapticSelection();
            Linking.openURL(ticketUrl).catch(() =>
              showToast({ kind: 'error', text: "Couldn't open the ticket page." }),
            );
          },
        }
      : { label: 'Show details', onward: true, testID: 'home-show-details', onPress: () => open(hero.show) };

  const holdTicket = () => {
    if (!hero) return;
    void hapticImpactMedium();
    openSheet(hero.show);
  };
  const ticket = hero ? (
    <View>
      {online || !night || !showsQuery.dataUpdatedAt ? null : (
        <View testID="home-offline" accessibilityRole="alert" style={[styles.strip, { backgroundColor: colors.accentFaded }]}>
          <WifiOff size={18} color={colors.accentStrong} strokeWidth={2} />
          <Text style={[styles.stripText, { color: colors.accentStrong }]}>
            Offline · Plan saved at {venueStamp(new Date(showsQuery.dataUpdatedAt).toISOString(), hero.show, now)}
          </Text>
        </View>
      )}
      {/* The whole ticket opens the show. Screen readers get the name and the
          button inside it instead, and the actions are on the show's page. */}
      <Pressable
        testID="home-next-up"
        accessible={false}
        onPress={() => open(hero.show)}
        onLongPress={holdTicket}
        delayLongPress={300}
      >
        <ShowHero
          watchStub
          show={{ ...hero.show, kind: displayKind(hero.show) }}
          night={hero.night}
          title={getHeadliner(hero.show)}
          onTitle={() => open(hero.show)}
          titleHint="Opens the show"
          onLongPress={holdTicket}
          onVenue={() => router.push(`/venues/${hero.show.venue.id}`)}
          photo={ticketPhoto(hero.show, token)}
          offline={!online}
          action={action}
        />
      </Pressable>
      {night ? (
        <View style={styles.centred}>
          <HomeLink
            label="Schedule, directions and entry"
            Icon={MapPin}
            onward
            onPress={() => open(hero.show)}
            testID="home-evening"
          />
        </View>
      ) : null}
    </View>
  ) : (
    <EmptyState
      icon={<Calendar size={40} color={colors.faint} strokeWidth={1.5} />}
      title="Nothing coming up"
      subtitle="The next show you watch or have tickets for appears here."
      cta={{ label: 'Explore shows', onPress: () => router.push('/discover') }}
    />
  );

  const steps: GetStartedStep[] = [
    { id: 'add', label: 'Add your first show', done: true, href: '/add' },
    {
      id: 'follow',
      label: 'Follow an artist or venue',
      done: Boolean(followedVenuesQuery.data?.length || followedArtistsQuery.data?.length),
      href: '/discover',
    },
    { id: 'region', label: 'Set a home region', done: Boolean(prefsQuery.data?.regions?.length), href: '/discover' },
  ];
  const stepsKnown =
    followedVenuesQuery.data !== undefined &&
    followedArtistsQuery.data !== undefined &&
    prefsQuery.data !== undefined;

  let body: React.ReactNode;
  if (showsQuery.isLoading || (!shows && !showsQuery.isError)) {
    body = <ShowCardListSkeleton count={4} />;
  } else if (showsQuery.isError && !shows) {
    body = (
      <EmptyState
        title="Couldn't load your shows"
        subtitle="Your saved shows are safe. Check your connection and try again."
        cta={{ label: 'Try again', onPress: () => void showsQuery.refetch() }}
      />
    );
  } else if (!shows?.length) {
    body = <FirstVisit onAdd={() => router.push('/add')} onExplore={() => router.push('/discover')} />;
  } else {
    body = (
      <>
        <View>
          <View style={[styles.head, wide && styles.headWide]}>
            <Text accessibilityRole="header" testID="home-heading" style={[styles.heading, wide && styles.headingWide, { color: colors.ink }]}>
              {heading}
            </Text>
            <HomeLink label="All shows" Icon={Ticket} onPress={() => router.push('/(tabs)/shows')} testID="home-all-shows" />
          </View>
          {ticket}
        </View>
        {wide ? (
          <View style={styles.columns}>
            <View style={styles.column}>
              {coming}
              {someday}
            </View>
            <View style={styles.column}>{lately}</View>
          </View>
        ) : (
          <>
            {coming}
            {lately}
            {someday}
          </>
        )}
        {!dismissed && stepsKnown && steps.some((step) => !step.done) ? (
          <GetStartedCard steps={steps} onDismiss={dismiss} />
        ) : null}
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScrollView
        contentInsetAdjustmentBehavior={tabBarScrollInset}
        contentContainerStyle={styles.scroll}
        refreshControl={refreshControl}
      >
        <ContentColumn kind="list" style={[styles.frame, wide && styles.frameWide]}>
          <HomeHeader actions={[<SearchTopBarAction key="search" />, <MeTopBarAction key="me" />]} />
          {body}
        </ContentColumn>
      </ScrollView>

      {sheet ? (
        <ShowActionSheet
          open
          onClose={() => setSheet(null)}
          showId={sheet.id}
          state={sheet.state}
          date={sheet.date}
          ticketUrl={sheet.ticketUrl}
          header={sheet.header}
          onMarkTicketed={() => setMarkTicketedId(sheet.id)}
        />
      ) : null}
      {markTicketedId ? (
        <MarkTicketedSheet open onClose={() => setMarkTicketedId(null)} showId={markTicketedId} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 32 },
  frame: { paddingTop: 12, paddingHorizontal: 16, gap: 10 },
  frameWide: { maxWidth: 1160, paddingTop: 24, paddingHorizontal: 32, gap: 18 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 16, minHeight: 44 },
  headWide: { marginBottom: 8 },
  heading: { fontFamily: 'Figtree 800', fontSize: 22, lineHeight: 28, letterSpacing: -0.6 },
  headingWide: { fontSize: 32, lineHeight: 38, letterSpacing: -1.1 },
  listTitle: { fontFamily: 'Figtree 800', fontSize: 20, lineHeight: 26, letterSpacing: -0.4 },
  centred: { alignItems: 'center' },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 40 },
  column: { flex: 1, minWidth: 0, gap: 18 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 12, paddingHorizontal: 15, borderRadius: 15, marginBottom: 10 },
  stripText: { flex: 1, fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 20 },
});
