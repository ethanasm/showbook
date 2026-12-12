/**
 * Home tab — M2.B real implementation.
 *
 * Composition:
 *   - HERO — the next dated upcoming show (ticketed or watching) gets
 *     a full-bleed image treatment via `HeroShowCard`. Today's ticketed
 *     show wins when present.
 *   - UPCOMING — the remaining dated upcoming shows after the hero,
 *     sorted by date regardless of ticketed/watching state. Matches the
 *     "N on deck" count in the header.
 *   - RECENTLY ATTENDED — last 3 past shows by date
 *   - WISHLIST — watching shows without a date (TBD entries) only;
 *     dated watching shows already appear in Upcoming.
 *
 * The greeting + at-a-glance stats live in `HomeHeader`, which
 * replaces the generic `TopBar` for this screen so the personalised
 * "Good morning, Ethan · 3 on deck" line can sit above the title.
 *
 * Data: a single `shows.list` read goes through `useCachedQuery` so the
 * persistent cache hydration set up in M2.A keeps the screen warm
 * across cold starts. The slice/sort happens client-side because the
 * router currently exposes only `list`. Setlist editing on the
 * now-playing card is M3 — we just show the card metadata here.
 *
 * Each ShowCard links to `/show/[id]`. That route lands in M2.F (C-3);
 * Expo Router warns about a missing route at runtime but does not
 * crash, which is intentional.
 */

import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Link, useRouter } from 'expo-router';
import { Calendar, ChevronRight } from 'lucide-react-native';
import { HomeHeader } from '../../components/HomeHeader';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { KindFilterControl } from '../../components/KindFilterControl';
import { kindFilterNoun, type KindFilterValue } from '../../components/KindFilterMenu';
import { EmptyState } from '../../components/EmptyState';
import {
  GetStartedHub,
  useGetStartedDismissed,
  type GetStartedStep,
} from '../../components/GetStartedHub';
import { ShowCard, type ShowCardShow } from '../../components/ShowCard';
import { HeroShowCard } from '../../components/HeroShowCard';
import { ShowCardListSkeleton } from '../../components/skeletons';
import { ShowActionSheet } from '../../components/ShowActionSheet';
import { MarkTicketedSheet } from '../../components/MarkTicketedSheet';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { LIST_ROW_GAP } from '@/lib/theme-utils';
import {
  applyEffectiveShowState,
  hasProductionLabel,
  isNonWatchableKind,
} from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { trpc } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { showCoverImageSource, venueImageSource } from '@/lib/images';

// Derive the per-row shape from the tRPC vanilla client to avoid pulling in
// `@trpc/server` types directly. This stays in lockstep with `shows.list`'s
// actual return type without extra ceremony.
type ShowsListData = Awaited<
  ReturnType<ReturnType<typeof trpc.useUtils>['client']['shows']['list']['query']>
>;
type ShowsListItem = ShowsListData[number];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;
const DOWS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toShowCardShow(row: ShowsListItem, token: string | null): ShowCardShow {
  // Date can be null for watching-without-date entries; fall back to em-dashes.
  let month = '—';
  let day = '—';
  let dow = '—';
  let year = '';
  if (row.date) {
    const [yStr, mStr, dStr] = row.date.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
      const local = new Date(y, m - 1, d);
      month = MONTHS[m - 1] ?? '—';
      day = String(d);
      dow = DOWS[local.getDay()] ?? '—';
      year = String(y);
    }
  }

  // Headliner: prefer productionName for theatre runs, else the
  // headliner role with the lowest sortOrder, else the first performer.
  const headlinerSp = [...row.showPerformers]
    .filter((sp) => sp.role === 'headliner')
    .sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const firstSp = [...row.showPerformers].sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const headliner =
    row.productionName ??
    headlinerSp?.performer.name ??
    firstSp?.performer.name ??
    'Untitled show';
  // Production shows (theatre + festival w/ productionName) reach for the
  // TM-sourced cover image stored on the row when one's been resolved by
  // the daily backfill or first-view lazy-resolve. When `coverImageUrl`
  // is still null the helper returns null and the row falls through to
  // the kind-coloured monogram — same UX as before this wiring landed,
  // so we don't introduce a placeholder for shows TM has no art for.
  //
  // Non-production rows keep the legacy fallback to the headliner's
  // photo. Festivals never borrow a lineup member's face — the row would
  // misrepresent the event ("Bottlerock" with one band's photo) — so
  // their non-production fallback is null (monogram).
  const coverSource = hasProductionLabel(row)
    ? showCoverImageSource({ id: row.id, coverImageUrl: row.coverImageUrl }, token)
    : null;
  const avatarUrl =
    coverSource?.uri ??
    (row.kind === 'festival'
      ? null
      : (headlinerSp?.performer.imageUrl ?? firstSp?.performer.imageUrl ?? null));
  const avatarHeaders = coverSource?.headers;

  // Non-watchable kinds (film / unknown) shouldn't reach the
  // user's saved shows in normal flow — the discover.watch guard rejects
  // them — but if legacy data exists, fall back to 'concert' visually.
  const kind: Kind = isNonWatchableKind(row.kind) ? 'concert' : (row.kind as Kind);

  return {
    id: row.id,
    kind,
    state: row.state as ShowState,
    headliner,
    venue: row.venue.name,
    city: row.venue.city ?? null,
    month,
    day,
    dow,
    year,
    seat: row.seat ?? null,
    price: row.pricePaid ?? null,
    avatarUrl,
    avatarHeaders,
  };
}

/**
 * Resolve the hero image for a show. Headliner photos are absolute URLs
 * (TM / Spotify) so they load directly. Venue photos may be Google
 * Places resource names that have to go through `/api/venue-photo/<id>`
 * with the user's Bearer token attached — `venueImageSource` returns
 * the `{ uri, headers? }` pair for that case.
 */
function heroImageSource(
  row: ShowsListItem,
  token: string | null,
): { uri: string; headers?: Record<string, string> } | null {
  // Production shows (theatre + festival w/ productionName) prefer the
  // TM-sourced cover image — that's the show's identity, and the venue
  // photo would actively confuse the user for a touring production
  // (Ragtime at Vivian Beaumont vs. the same poster at every stop). When
  // `coverImageUrl` is still null the helper returns null and we fall
  // through to the previous behaviour (venue photo, then monogram).
  if (hasProductionLabel(row)) {
    const cover = showCoverImageSource(
      { id: row.id, coverImageUrl: row.coverImageUrl },
      token,
    );
    if (cover) return cover;
  }
  // Festivals span many artists — borrowing a lineup member's photo
  // misrepresents the event. The venue itself carries the right "where"
  // signal (Napa Valley Expo, Golden Gate Park, etc.); fall through to
  // the kind-coloured monogram when no venue photo is linked.
  if (row.kind === 'festival') {
    return venueImageSource(row.venue, token);
  }
  const headlinerSp = [...row.showPerformers]
    .filter((sp) => sp.role === 'headliner')
    .sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const firstSp = [...row.showPerformers].sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const performerImage = headlinerSp?.performer.imageUrl ?? firstSp?.performer.imageUrl;
  if (performerImage) {
    return { uri: performerImage };
  }
  return venueImageSource(row.venue, token);
}

function countThisYear(rows: readonly ShowsListItem[], year: number): number {
  let n = 0;
  for (const r of rows) {
    if (r.state !== 'past') continue;
    if (!r.date) continue;
    const y = Number(r.date.slice(0, 4));
    if (y === year) n += 1;
  }
  return n;
}

function countOnDeck(
  rows: readonly ShowsListItem[],
  todayYmd: string,
): number {
  let n = 0;
  for (const r of rows) {
    if (r.state !== 'ticketed' && r.state !== 'watching') continue;
    if (!r.date) continue;
    if (r.date >= todayYmd) n += 1;
  }
  return n;
}

export default function HomeScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const router = useRouter();
  const [actionSheetFor, setActionSheetFor] = React.useState<{
    id: string;
    state: ShowState;
  } | null>(null);
  const [markTicketedForId, setMarkTicketedForId] = React.useState<string | null>(null);
  // Header kind filter — `all` is the signature hero + sections layout; a
  // specific kind narrows every section to that kind (see `sections`).
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');

  const showsQuery = useCachedQuery<ShowsListItem[]>({
    queryKey: ['mobile', 'home', 'shows.list'],
    queryFn: () => utils.client.shows.list.query({}),
    enabled: Boolean(token),
  });

  // Row density mirrors the Shows tab: driven by the server-synced
  // `preferences.compactMode` so the choice follows the user across
  // surfaces. The hero keeps its full-bleed treatment; only the list
  // rows beneath it collapse to compact. Falls back to comfortable
  // until the query resolves.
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

  const sections = React.useMemo(() => {
    // Effective state first: a ticketed show flips to past 3 h after its
    // doors anchor, so tonight's hero hands off to Recently Attended the
    // same evening instead of waiting for the nightly DB transition.
    const rows = (showsQuery.data ?? []).map((r) => applyEffectiveShowState(r));
    const today = todayIso();
    const isFiltered = kindFilter !== 'all';
    // Scope every section to the active kind. `total` stays on the full
    // set so the onboarding hub only shows for a genuinely empty logbook,
    // not for "no comedy shows".
    const scoped = isFiltered
      ? rows.filter((r) => r.kind === kindFilter)
      : rows;

    const nowPlaying = scoped.find(
      (r) => r.state === 'ticketed' && r.date === today,
    );

    const upcomingAll = scoped
      .filter(
        (r) =>
          (r.state === 'ticketed' || r.state === 'watching') &&
          r.date !== null &&
          // Today's ticketed show is promoted to the hero in every view, so
          // the list stays strictly future-dated and excludes the hero.
          r.date > today &&
          r.id !== nowPlaying?.id,
      )
      .sort((a, b) => (a.date! < b.date! ? -1 : 1));

    // The hero promotes the first ticketed show on deck (or today's, if
    // there is one) into a full-bleed treatment. Everything else in the
    // upcoming bucket renders as rows beneath it. A kind filter scopes the
    // hero to that kind rather than dropping it — the signature treatment
    // survives the filter so the home screen never loses its anchor.
    const hero = nowPlaying ?? upcomingAll[0] ?? null;
    const upcoming =
      hero === nowPlaying
        ? upcomingAll.slice(0, 3)
        : upcomingAll.slice(1, 4);

    const recent = scoped
      .filter((r) => r.state === 'past' && r.date !== null)
      .sort((a, b) => (a.date! < b.date! ? 1 : -1))
      .slice(0, 3);

    // Dated watching shows already render in Upcoming alongside ticketed
    // entries, so the wishlist section is reserved for TBD-date entries
    // (the "I want to go but haven't picked a date" bucket).
    const wishlist = scoped
      .filter((r) => r.state === 'watching' && r.date === null)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 3);

    return {
      hero,
      heroIsToday: hero != null && hero === nowPlaying,
      upcoming,
      recent,
      wishlist,
      total: rows.length,
      isFiltered,
    };
  }, [showsQuery.data, kindFilter]);

  const headerCounts = React.useMemo(() => {
    // Same effective-state mapping as `sections` so "N on deck" drops
    // tonight's show at the moment it moves to Recently Attended.
    const rows = (showsQuery.data ?? []).map((r) => applyEffectiveShowState(r));
    return {
      upcoming: countOnDeck(rows, todayIso()),
      thisYear: countThisYear(rows, new Date().getFullYear()),
    };
  }, [showsQuery.data]);

  // Setup checklist: shown above the dashboard until every step is done
  // (or the user dismisses it). Mirrors the web home's card so the two
  // surfaces agree on what "set up" means.
  const hasFollows =
    (followedVenuesQuery.data?.length ?? 0) > 0 ||
    (followedArtistsQuery.data?.length ?? 0) > 0;
  const hasRegion = (prefsQuery.data?.regions?.length ?? 0) > 0;
  const checklistSteps: GetStartedStep[] = [
    { id: 'add', label: 'Add your first show', done: sections.total > 0, href: '/add' },
    { id: 'follow', label: 'Follow an artist or venue', done: hasFollows, href: '/discover' },
    { id: 'region', label: 'Set a home region', done: hasRegion, href: '/discover' },
  ];
  // Wait for every input before rendering so a cold load doesn't flash
  // unchecked steps at a fully set-up user.
  const checklistReady =
    followedVenuesQuery.data !== undefined &&
    followedArtistsQuery.data !== undefined &&
    prefsQuery.data !== undefined;
  const showChecklist =
    !checklistDismissed &&
    checklistReady &&
    sections.total > 0 &&
    checklistSteps.some((s) => !s.done);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <HomeHeader
        upcomingCount={headerCounts.upcoming}
        thisYearCount={headerCounts.thisYear}
        rightAction={
          <View style={styles.headerActions}>
            <KindFilterControl
              value={kindFilter}
              onChange={setKindFilter}
              testIDPrefix="home"
              topOffset={50}
            />
            <SearchTopBarAction />
            <MeTopBarAction />
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={
          showsQuery.isLoading || sections.total === 0
            ? styles.scrollFlex
            : styles.scrollContent
        }
        refreshControl={refreshControl}
      >
        {showsQuery.isLoading ? (
          <View style={styles.skeletonWrap}>
            <ShowCardListSkeleton count={4} />
          </View>
        ) : showsQuery.isError && !showsQuery.data ? (
          <View style={styles.skeletonWrap}>
            <EmptyState
              title="Couldn't load your shows"
              subtitle={
                showsQuery.error instanceof Error
                  ? showsQuery.error.message
                  : 'Tap to try again.'
              }
              cta={{
                label: 'Try again',
                onPress: () => void showsQuery.refetch(),
              }}
            />
          </View>
        ) : sections.total === 0 ? (
          <GetStartedHub variant="expanded" />
        ) : (
          <>
            {showChecklist ? (
              <View style={styles.checklistWrap}>
                <GetStartedHub
                  variant="card"
                  steps={checklistSteps}
                  onDismiss={dismissChecklist}
                />
              </View>
            ) : null}
            {sections.hero ? (
              <Section
                title={sections.heroIsToday ? 'Tonight' : 'Next up'}
                paddingTop={4}
              >
                <View style={styles.heroWrap}>
                  <HeroShowCard
                    show={toShowCardShow(sections.hero, token)}
                    dateYmd={sections.hero.date}
                    {...(() => {
                      const src = heroImageSource(sections.hero, token);
                      return src
                        ? { imageUrl: src.uri, imageHeaders: src.headers }
                        : {};
                    })()}
                    onPress={() => router.push(`/show/${sections.hero!.id}`)}
                    onLongPress={() =>
                      setActionSheetFor({
                        id: sections.hero!.id,
                        state: sections.hero!.state as ShowState,
                      })
                    }
                  />
                </View>
              </Section>
            ) : null}

            {/* Filtered view: always render Upcoming + Recently attended so
                the user sees a per-section "no shows for this kind" message
                rather than a silently missing section. */}
            {sections.isFiltered ? (
              <>
                {/* Suppress the empty placeholder when a hero is already
                    promoting a show of this kind — "No upcoming X shows"
                    under an X hero reads as a contradiction. The hero is the
                    upcoming bucket in that case. */}
                {sections.upcoming.length > 0 ? (
                  <Section
                    compact={compact}
                    title="Upcoming"
                    paddingTop={4}
                    href={{ pathname: '/(tabs)/shows', params: { bucket: 'upcoming' } }}
                    hrefA11yLabel="See all upcoming shows"
                  >
                    {sections.upcoming.map((s) => (
                      <ShowCardLink key={s.id} show={s} compact={compact} onLongPress={() => setActionSheetFor({ id: s.id, state: s.state as ShowState })} />
                    ))}
                  </Section>
                ) : sections.hero ? null : (
                  <Section
                    compact={compact}
                    title="Upcoming"
                    paddingTop={4}
                    href={{ pathname: '/(tabs)/shows', params: { bucket: 'upcoming' } }}
                    hrefA11yLabel="See all upcoming shows"
                  >
                    <KindSectionEmpty
                      text={`No upcoming ${kindFilterNoun(kindFilter as Kind)} shows.`}
                    />
                  </Section>
                )}

                <Section
                  compact={compact}
                  title="Recently attended"
                  href={{ pathname: '/(tabs)/shows', params: { bucket: 'past' } }}
                  hrefA11yLabel="See all past shows"
                >
                  {sections.recent.length > 0 ? (
                    sections.recent.map((s) => (
                      <ShowCardLink key={s.id} show={s} compact={compact} onLongPress={() => setActionSheetFor({ id: s.id, state: s.state as ShowState })} />
                    ))
                  ) : (
                    <KindSectionEmpty
                      text={`No ${kindFilterNoun(kindFilter as Kind)} shows attended yet.`}
                    />
                  )}
                </Section>

                {sections.wishlist.length > 0 ? (
                  <Section title="Wishlist" compact={compact}>
                    {sections.wishlist.map((s) => (
                      <ShowCardLink key={s.id} show={s} compact={compact} onLongPress={() => setActionSheetFor({ id: s.id, state: s.state as ShowState })} />
                    ))}
                  </Section>
                ) : null}
              </>
            ) : (
              <>
                {sections.upcoming.length > 0 ? (
                  <Section
                    compact={compact}
                    title="Upcoming"
                    href={{ pathname: '/(tabs)/shows', params: { bucket: 'upcoming' } }}
                    hrefA11yLabel="See all upcoming shows"
                  >
                    {sections.upcoming.map((s) => (
                      <ShowCardLink key={s.id} show={s} compact={compact} onLongPress={() => setActionSheetFor({ id: s.id, state: s.state as ShowState })} />
                    ))}
                  </Section>
                ) : null}

                {sections.recent.length > 0 ? (
                  <Section
                    compact={compact}
                    title="Recently attended"
                    href={{ pathname: '/(tabs)/shows', params: { bucket: 'past' } }}
                    hrefA11yLabel="See all past shows"
                  >
                    {sections.recent.map((s) => (
                      <ShowCardLink key={s.id} show={s} compact={compact} onLongPress={() => setActionSheetFor({ id: s.id, state: s.state as ShowState })} />
                    ))}
                  </Section>
                ) : null}

                {sections.wishlist.length > 0 ? (
                  <Section title="Wishlist" compact={compact}>
                    {sections.wishlist.map((s) => (
                      <ShowCardLink key={s.id} show={s} compact={compact} onLongPress={() => setActionSheetFor({ id: s.id, state: s.state as ShowState })} />
                    ))}
                  </Section>
                ) : null}

                {sections.upcoming.length === 0 &&
                sections.recent.length === 0 &&
                sections.wishlist.length === 0 &&
                !sections.hero ? (
                  <EmptyState
                    icon={<Calendar size={40} color={colors.faint} strokeWidth={1.5} />}
                    title="Nothing on deck"
                    subtitle="Add a ticket or wishlist a show to see it here."
                  />
                ) : null}
              </>
            )}
          </>
        )}
      </ScrollView>

      {actionSheetFor ? (
        <ShowActionSheet
          open
          onClose={() => setActionSheetFor(null)}
          showId={actionSheetFor.id}
          state={actionSheetFor.state}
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

function Section({
  title,
  children,
  paddingTop,
  href,
  hrefA11yLabel,
  compact,
}: {
  title: string;
  children: React.ReactNode;
  /** Override the default section top padding (18). The hero block uses
   * a tighter inset so it sits closer to the greeting block above. */
  paddingTop?: number;
  /** When set, renders a chevron next to the title and makes the header
   * tappable, deep-linking into the named route (typically the Shows tab
   * pre-filtered to a specific bucket). */
  href?: React.ComponentProps<typeof Link>['href'];
  hrefA11yLabel?: string;
  /** Compact rows carry their own bottom rule, so drop the row gap. */
  compact?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const router = useRouter();
  const labelStyle = [styles.sectionLabel, { color: tokens.colors.muted }];
  // Drive navigation via `router.push` rather than `<Link asChild>`. On
  // web, Link wraps the Pressable in an `<a>` and strips the
  // Pressable's `flexDirection: 'row'`, which dropped the chevron onto
  // its own line below the label. The Pressable owns the row layout.
  const header = href ? (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={hrefA11yLabel ?? `See all ${title}`}
      hitSlop={8}
      onPress={() => router.push(href)}
      style={({ pressed }) => [styles.sectionHeaderRow, pressed && styles.sectionHeaderPressed]}
    >
      <Text style={[labelStyle, styles.sectionLabelInRow]}>{title.toUpperCase()}</Text>
      <ChevronRight size={14} color={tokens.colors.faint} strokeWidth={2.25} />
    </Pressable>
  ) : (
    <Text style={labelStyle}>{title.toUpperCase()}</Text>
  );
  return (
    <View style={[styles.section, paddingTop !== undefined && { paddingTop }]}>
      {header}
      <View style={[styles.sectionList, compact && styles.sectionListCompact]}>{children}</View>
    </View>
  );
}

/**
 * In-section placeholder shown when a kind filter is active but the section
 * has no shows of that kind. Sits inside the section's list padding so it
 * reads as "this section, filtered, is empty" rather than a full-screen
 * empty state.
 */
function KindSectionEmpty({ text }: { text: string }): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <Text style={[styles.kindSectionEmpty, { color: tokens.colors.faint }]}>
      {text}
    </Text>
  );
}

function ShowCardLink({
  show,
  onLongPress,
  compact,
}: {
  show: ShowsListItem;
  onLongPress: () => void;
  compact?: boolean;
}): React.JSX.Element {
  const { token } = useAuth();
  const card = React.useMemo(() => toShowCardShow(show, token), [show, token]);
  return (
    <Link href={`/show/${show.id}`} asChild>
      <ShowCard show={card} compact={compact} onLongPress={onLongPress} />
    </Link>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingBottom: 32,
  },
  scrollFlex: {
    flexGrow: 1,
    paddingBottom: 32,
  },
  skeletonWrap: {
    paddingTop: 12,
    gap: 16,
  },
  checklistWrap: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  section: {
    paddingTop: 18,
  },
  sectionLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
    textTransform: 'uppercase',
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  sectionLabelInRow: {
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  sectionHeaderPressed: {
    opacity: 0.6,
  },
  sectionList: {
    paddingHorizontal: 16,
    gap: LIST_ROW_GAP,
  },
  sectionListCompact: {
    gap: 0,
  },
  heroWrap: {
    paddingHorizontal: 16,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  kindSectionEmpty: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
});
