/**
 * Shows tab — Timeline / Calendar / Stats.
 *
 * Three modes share a single `shows.list` query (the procedure already
 * returns the venue + performer object graph we need). Per-mode views
 * derive their data client-side from that one list:
 *
 *   - Timeline: a flat, chronological feed grouped by year. Future shows
 *     first (soonest first), then past (most-recent first). Compact
 *     ShowCards reuse the existing component.
 *   - Calendar: month and year sub-views. Month shows a custom 7×6 grid
 *     (CalendarGrid) plus a side list of events for the selected day or
 *     month. Year shows a 3×4 grid of MiniMonth tiles with per-day event
 *     dots; tapping a tile drills into that month. Hand-rolled — no
 *     calendar lib.
 *   - Stats:    headline counts (shows / spent / venues / artists), a
 *     by-kind mix bar, and top-5 lists for performers and venues. Derived
 *     from the same list — no separate `shows.stats` procedure exists yet.
 *
 * Datebook layout per width class (lib/responsive.ts):
 *   - phone: one column, as drawn.
 *   - medium: the content is capped and centred, 720pt for Timeline and
 *     640pt for Calendar and Stats (plan §3.2); stats tiles go four up.
 *     The top bar and controls sit in a ContentColumn, and each scroller
 *     stays full width with its content capped by useContentColumnStyle,
 *     so the side margins scroll with the list.
 *   - tablet: every mode is a two-pane split (SplitViewLayout). The list,
 *     calendar or stats becomes the sidebar, and a tapped show's detail
 *     renders in place beside it.
 *
 * Screen state (bucket, mode, kind filter, search, and the open action
 * sheet) lives in ShowsScreen, so crossing between medium and tablet,
 * which re-parents the pane into the split, keeps it: a sheet open while
 * the iPad rotates stays open.
 */

import React from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  SectionList,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import * as SecureStore from 'expo-secure-store';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { LIST_ROW_GAP, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { ChevronLeft, ChevronRight } from '@/lib/icons';
import { TopBar } from '../../components/TopBar';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { KindFilterControl } from '../../components/KindFilterControl';
import { kindFilterNoun, type KindFilterValue } from '../../components/KindFilterMenu';
import { SegmentedControl } from '../../components/SegmentedControl';
import { FilterChipsRow, type FilterGroup } from '../../components/FilterChipsRow';
import { ShowCard, type ShowCardShow, type ShowCardStatus } from '../../components/ShowCard';
import { EmptyState } from '../../components/EmptyState';
import { EmptyStateHero } from '../../components/design-system';
import { ShowCardListSkeleton } from '../../components/skeletons';
import {
  CalendarGrid,
  MiniMonth,
  type CalendarEvent,
  type CalendarSpan,
} from '../../components/CalendarGrid';
import { CalendarSwipeHint } from '../../components/CalendarSwipeHint';
import { ShowActionSheet, type ShowActionSheetHeader } from '../../components/ShowActionSheet';
import { MarkTicketedSheet } from '../../components/MarkTicketedSheet';
import { SplitViewLayout, useSelectedShow } from '../../components/SplitViewLayout';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { useContentColumnStyle, useLayout, type ContentColumnKind } from '@/lib/responsive';
import { ContentColumn } from '../../components/design-system/ContentColumn';
import {
  buildTimelineSections,
  dayHeading,
  rowStatus,
  runDays,
  showsByMonth,
  showsSummary,
  type TimelineSection,
} from '@/lib/shows-timeline';
import ShowDetailScreen from '../show/[id]';
import { trpc } from '@/lib/trpc';
import { hapticSelection } from '@/lib/haptics';
import { useCachedQuery } from '@/lib/cache';
import { useAuth } from '@/lib/auth';
import { headlinerDisplayName } from '@/lib/show-display';
import { showSheetHeader } from '@/lib/sheet-headers';
import {
  atMaxCursor,
  atMinCursor,
  clampCursor,
  computeMonthBounds,
  stepCursor,
} from '@/lib/calendarBounds';
import { type Attendance, countsAsSeen, effectiveShowState, matchesSearchQuery } from '@showbook/shared';
import { SearchBar } from '../../components/SearchBar';
import { tabBarScrollInset } from '../../components/TabBarSafeArea';

type Mode = 'timeline' | 'calendar' | 'stats';
type CalendarMode = 'month' | 'year';

const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DOW_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const PAD = 20;

/** phone / medium (capped column) / tablet split sidebar. */
type PaneLayout = 'phone' | 'medium' | 'split';

interface ShowRow {
  id: string;
  kind: Kind;
  state: ShowState;
  attendance: Attendance | null;
  ticketStatus: 'sold_out' | 'cancelled' | null;
  date: string | null;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  productionName: string | null;
  coverImageUrl: string | null;
  ticketUrl: string | null;
  venue: { id: string; name: string; city: string | null };
  performers: {
    id: string;
    name: string;
    role: 'headliner' | 'support' | 'cast';
    sortOrder: number;
    imageUrl: string | null;
  }[];
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function headlinerOf(row: ShowRow): string {
  return headlinerDisplayName({
    kind: row.kind,
    productionName: row.productionName,
    performers: row.performers,
    fallback: 'Untitled show',
  });
}

function priceCents(row: ShowRow): number {
  if (!row.pricePaid) return 0;
  const n = Number(row.pricePaid);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/**
 * Parse a YYYY-MM-DD date string as a local-time Date. Avoid `new Date(s)`
 * directly because it parses as UTC and then shifts back in en-US timezones,
 * which would render the day-before in the timeline.
 */
function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/**
 * Datebook rows carry no headliner avatar (web Task 2.3 dropped it too):
 * the kind tints the date tile and the status line names the state.
 */
function toShowCard(row: ShowRow): ShowCardShow {
  const headliner = headlinerOf(row);
  if (row.date) {
    const d = parseLocalDate(row.date);
    return {
      id: row.id,
      kind: row.kind,
      state: row.state,
      headliner,
      venue: row.venue.name,
      city: row.venue.city,
      month: MONTH_SHORT[d.getMonth()],
      day: String(d.getDate()),
      dow: DOW_SHORT[d.getDay()],
      // Shows tab provides year context via the sticky section header
      // (timeline view) and the cursor-year header (month view), so we
      // skip the per-row year to avoid redundant chrome.
      year: '',
      date: row.date,
      seat: row.seat,
      price: row.pricePaid ? `$${row.pricePaid}` : null,
      ticketUrl: row.ticketUrl,
    };
  }
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    headliner,
    venue: row.venue.name,
    city: row.venue.city,
    month: 'TBD',
    day: '?',
    dow: '',
    year: '',
    date: null,
    seat: row.seat,
    price: row.pricePaid ? `$${row.pricePaid}` : null,
    ticketUrl: row.ticketUrl,
  };
}

// Mirror the tRPC vanilla return shape so we don't drop type safety when
// reading via useCachedQuery. The dependency on a tRPC `useUtils` client
// is type-only — Metro does not bundle it.
type ShowsListData = Awaited<
  ReturnType<ReturnType<typeof trpc.useUtils>['client']['shows']['list']['query']>
>;
type ShowsListItem = ShowsListData[number];

interface ShowsScreenState {
  mode: Mode;
  setMode: (m: Mode) => void;
  stateBucket: 'upcoming' | 'past';
  setStateBucket: (b: 'upcoming' | 'past') => void;
  kindFilter: KindFilterValue;
  setKindFilter: (k: KindFilterValue) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  actionSheetFor: ActionSheetTarget | null;
  setActionSheetFor: (t: ActionSheetTarget | null) => void;
  markTicketedForId: string | null;
  setMarkTicketedForId: (id: string | null) => void;
  calendar: CalendarState;
  statsYear: number | null;
  setStatsYear: React.Dispatch<React.SetStateAction<number | null>>;
}

type CalendarCursor = { year: number; month: number };

/** Calendar's month / year, selected day and view, kept above the pane. */
interface CalendarState {
  cursor: CalendarCursor;
  setCursor: React.Dispatch<React.SetStateAction<CalendarCursor>>;
  selected: string | null;
  setSelected: React.Dispatch<React.SetStateAction<string | null>>;
  calendarMode: CalendarMode;
  setCalendarMode: React.Dispatch<React.SetStateAction<CalendarMode>>;
}

interface ActionSheetTarget {
  id: string;
  state: ShowState;
  date: string | null;
  ticketUrl: string | null;
  header: ShowActionSheetHeader;
}

function useShowsScreenState(): ShowsScreenState {
  const [mode, setMode] = React.useState<Mode>('timeline');
  // Top-level state cut: Upcoming (watching/ticketed) vs Past, mirroring
  // the web /upcoming + /logbook split. Mobile keeps the single tab so
  // the 5-tab budget stays intact (per the IA cleanup plan); the
  // segmented control is the in-screen substitute.
  //
  // `?bucket=upcoming|past` lets other screens (home page section
  // arrows) deep-link straight to the right segment. Past stays the
  // default: the Maestro flows tap `show-card-row-0` in it.
  const params = useLocalSearchParams<{ bucket?: string }>();
  const initialBucket: 'upcoming' | 'past' =
    params.bucket === 'upcoming' ? 'upcoming' : 'past';
  const [stateBucket, setStateBucket] = React.useState<'upcoming' | 'past'>(initialBucket);
  React.useEffect(() => {
    if (params.bucket === 'upcoming' || params.bucket === 'past') {
      setStateBucket(params.bucket);
    }
  }, [params.bucket]);
  // Header kind filter, applied on top of the Upcoming/Past bucket. Feeds
  // every mode (timeline / calendar / stats) since they all derive from `rows`.
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  // The open sheets live here, not in the pane: crossing medium -> tablet
  // re-parents the pane into SplitViewLayout, which remounts it.
  const [actionSheetFor, setActionSheetFor] = React.useState<ActionSheetTarget | null>(null);
  const [markTicketedForId, setMarkTicketedForId] = React.useState<string | null>(null);
  // Calendar and Stats state lives here for the same reason: an iPad
  // rotating across 900pt would otherwise reset the month and the year.
  const [cursor, setCursor] = React.useState<CalendarCursor>(() => {
    const d = parseLocalDate(todayISO());
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [selected, setSelected] = React.useState<string | null>(null);
  // A day picked in one bucket means nothing in the other. The calendar is
  // not mounted while the user is on Timeline, so it can't clear this
  // itself on the way Past day > Timeline > Upcoming > Calendar.
  React.useEffect(() => {
    setSelected(null);
  }, [stateBucket]);
  const [calendarMode, setCalendarMode] = React.useState<CalendarMode>('month');
  const [statsYear, setStatsYear] = React.useState<number | null>(null);
  const calendar = React.useMemo<CalendarState>(
    () => ({ cursor, setCursor, selected, setSelected, calendarMode, setCalendarMode }),
    [cursor, selected, calendarMode],
  );

  // Stats only makes sense for Past; landing on Upcoming with stats
  // selected forces back to timeline.
  React.useEffect(() => {
    if (stateBucket === 'upcoming' && mode === 'stats') setMode('timeline');
  }, [stateBucket, mode]);

  return {
    mode,
    setMode,
    stateBucket,
    setStateBucket,
    kindFilter,
    setKindFilter,
    searchQuery,
    setSearchQuery,
    actionSheetFor,
    setActionSheetFor,
    markTicketedForId,
    setMarkTicketedForId,
    calendar,
    statsYear,
    setStatsYear,
  };
}

export default function ShowsScreen(): React.JSX.Element {
  const { breakpoint } = useLayout();
  const state = useShowsScreenState();
  if (breakpoint === 'tablet') {
    return (
      <SplitViewLayout
        list={<ShowsListPane state={state} layout="split" />}
        detail={<ShowsDetailPane />}
      />
    );
  }
  return <ShowsListPane state={state} layout={breakpoint === 'medium' ? 'medium' : 'phone'} />;
}

function ShowsDetailPane(): React.JSX.Element {
  const { showId } = useSelectedShow();
  const { tokens } = useTheme();
  if (!showId) {
    return (
      <View style={{ flex: 1, backgroundColor: tokens.colors.bg }}>
        <EmptyState
          title="Select a show"
          subtitle="Tap a show in the list to see its details here."
        />
      </View>
    );
  }
  return <ShowDetailScreen showIdProp={showId} embeddedInSplitView />;
}

function ShowsListPane({
  state,
  layout,
}: {
  state: ShowsScreenState;
  layout: PaneLayout;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const router = useRouter();
  const {
    mode,
    setMode,
    stateBucket,
    setStateBucket,
    kindFilter,
    setKindFilter,
    searchQuery,
    setSearchQuery,
    actionSheetFor,
    setActionSheetFor,
    markTicketedForId,
    setMarkTicketedForId,
    calendar,
    statsYear,
    setStatsYear,
  } = state;

  const showsQuery = useCachedQuery<ShowsListItem[]>({
    queryKey: ['mobile', 'shows.list'],
    queryFn: () => utils.client.shows.list.query({}),
    enabled: Boolean(token),
  });

  // Normalize the tRPC payload into the small shape our views need. Memoize
  // so re-renders from mode/selection changes don't reshape the list.
  const allRows: ShowRow[] = React.useMemo(() => {
    const data = showsQuery.data;
    if (!data) return [];
    return data.map((s) => ({
      id: s.id,
      kind: s.kind as Kind,
      // Effective state: a ticketed show reads as past from 4 AM
      // the morning after.
      state: effectiveShowState(s.state, s.endDate ?? s.date) as ShowState,
      // Undefined in a list saved by an older version.
      attendance: s.attendance ?? null,
      ticketStatus: s.ticketStatus ?? null,
      date: s.date,
      endDate: s.endDate ?? null,
      seat: s.seat,
      pricePaid: s.pricePaid,
      productionName: s.productionName,
      coverImageUrl: s.coverImageUrl,
      ticketUrl: s.ticketUrl,
      venue: { id: s.venue.id, name: s.venue.name, city: s.venue.city },
      performers: s.showPerformers.map((sp) => ({
        id: sp.performer.id,
        name: sp.performer.name,
        role: sp.role,
        sortOrder: sp.sortOrder,
        imageUrl: sp.performer.imageUrl ?? null,
      })),
    }));
  }, [showsQuery.data]);

  // Apply the Upcoming/Past state filter. Stats only makes sense for
  // Past; if the user lands on Upcoming with stats selected, force back
  // to timeline.
  const bucketRows: ShowRow[] = React.useMemo(() => {
    if (stateBucket === 'upcoming') {
      return allRows.filter((r) => r.state === 'watching' || r.state === 'ticketed');
    }
    return allRows.filter((r) => r.state === 'past');
  }, [allRows, stateBucket]);

  // Layer the header kind filter on top of the bucket. `bucketRows` (kind
  // unfiltered) is kept so the empty state can tell "no shows in this
  // bucket at all" apart from "no shows of this kind".
  const kindRows: ShowRow[] = React.useMemo(() => {
    if (kindFilter === 'all') return bucketRows;
    return bucketRows.filter((r) => r.kind === kindFilter);
  }, [bucketRows, kindFilter]);

  // Pinned search bar: free-text filter across headliner / cast / support
  // names, venue name + city, and show / festival name (`productionName`).
  // Search is a Timeline-only affordance — Calendar and Stats read the
  // unfiltered (kind-filtered) rows.
  const rows: ShowRow[] = React.useMemo(() => {
    if (mode !== 'timeline' || searchQuery.trim() === '') return kindRows;
    return kindRows.filter((r) =>
      matchesSearchQuery(searchQuery, [
        r.productionName,
        r.venue.name,
        r.venue.city,
        ...r.performers.map((p) => p.name),
        r.date?.slice(0, 4),
      ]),
    );
  }, [kindRows, searchQuery, mode]);

  // The muted line under the title counts the whole bucket, whatever the
  // kind filter or search.
  const summary = React.useMemo(() => showsSummary(allRows, stateBucket), [allRows, stateBucket]);

  const refreshControl = useThemedRefreshControl(
    showsQuery.isFetching && !showsQuery.isLoading,
    () => showsQuery.refetch(),
  );

  const onLongPressShow = React.useCallback((row: ShowRow) => {
    setActionSheetFor({
      id: row.id,
      state: row.state,
      date: row.date,
      ticketUrl: row.ticketUrl,
      header: showSheetHeader({
        title: headlinerOf(row),
        venueName: row.venue.name,
        date: row.date,
        kind: row.kind,
      }),
    });
  }, [setActionSheetFor]);

  // In the tablet split view a tap selects the row into the detail pane
  // via the SelectedShow context; on phone we fall back to the existing
  // `<Link>` push to /show/[id]. The branch is local to each row so
  // the same TimelineView / CalendarView code works in both layouts.
  const { showId: selectedShowId, setShowId, isSplitView } = useSelectedShow();

  // The chrome sits in a capped column; each scroller below stays full width
  // and caps its content instead, so the side margins scroll with it.
  const columnKind: ContentColumnKind = mode === 'timeline' ? 'list' : 'form';
  const column = useContentColumnStyle(columnKind);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ContentColumn kind={columnKind}>
      <TopBar
        title="Shows"
        subtitle={summary}
        rightAction={
          <View style={styles.headerActions}>
            <KindFilterControl
              value={kindFilter}
              onChange={setKindFilter}
              testIDPrefix="shows"
            />
            <SearchTopBarAction />
            <MeTopBarAction />
          </View>
        }
        large
      />

      <View style={styles.controls}>
        <SegmentedControl<'upcoming' | 'past'>
          value={stateBucket}
          onChange={setStateBucket}
          options={[
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'past', label: 'Past' },
          ]}
        />
        <ModePills
          value={mode}
          onChange={setMode}
          options={
            stateBucket === 'upcoming'
              ? [
                  { value: 'timeline', label: 'Timeline' },
                  { value: 'calendar', label: 'Calendar' },
                ]
              : [
                  { value: 'timeline', label: 'Timeline' },
                  { value: 'calendar', label: 'Calendar' },
                  { value: 'stats', label: 'Stats' },
                ]
          }
        />
      </View>

      {allRows.length > 0 && mode === 'timeline' ? (
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search shows, artists, venues…"
          testID="shows-search-input"
        />
      ) : null}
      </ContentColumn>

      {showsQuery.isLoading ? (
        <ContentColumn kind={columnKind}>
          <ShowCardListSkeleton count={6} />
        </ContentColumn>
      ) : showsQuery.isError ? (
        <ScrollView
          contentContainerStyle={[column, { flexGrow: 1, justifyContent: 'center' }]}
          refreshControl={refreshControl}
        >
          <EmptyState
            title="Couldn't load shows"
            subtitle={showsQuery.error.message}
            cta={{ label: 'Try again', onPress: () => void showsQuery.refetch() }}
          />
        </ScrollView>
      ) : rows.length === 0 && searchQuery.trim() !== '' && mode === 'timeline' ? (
        // A search is active and nothing matched — a search-specific empty
        // state with a one-tap clear rather than the onboarding hero.
        <ScrollView
          contentContainerStyle={[column, { flexGrow: 1, justifyContent: 'center' }]}
          refreshControl={refreshControl}
        >
          <EmptyState
            title="No matches"
            subtitle={`Nothing in ${
              stateBucket === 'upcoming' ? 'your upcoming shows' : 'your logbook'
            } matches "${searchQuery.trim()}".`}
            cta={{ label: 'Clear search', onPress: () => setSearchQuery('') }}
          />
        </ScrollView>
      ) : rows.length === 0 && kindFilter !== 'all' ? (
        // A kind filter is active and nothing in this bucket matches it —
        // surface a kind-specific empty state with a one-tap clear rather
        // than the onboarding hero (which would wrongly imply an empty log).
        <ScrollView
          contentContainerStyle={[column, { flexGrow: 1, justifyContent: 'center' }]}
          refreshControl={refreshControl}
        >
          <EmptyState
            title={`No ${kindFilterNoun(kindFilter as Kind)} shows ${
              stateBucket === 'upcoming' ? 'coming up' : 'logged'
            }`}
            subtitle={
              bucketRows.length > 0
                ? 'Try a different kind, or clear the filter to see everything.'
                : undefined
            }
            cta={{ label: 'Clear filter', onPress: () => setKindFilter('all') }}
          />
        </ScrollView>
      ) : rows.length === 0 ? (
        <ScrollView
          contentContainerStyle={[column, { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 12 }]}
          refreshControl={refreshControl}
        >
          <EmptyStateHero
            kind="shows"
            title={stateBucket === 'upcoming' ? 'Nothing on the calendar' : 'Log your first show'}
            body={
              stateBucket === 'upcoming'
                ? 'Tickets in hand or a date on hold? Add it here and we’ll keep it visible until it’s over.'
                : 'Concerts, theatre, comedy, festivals — the things you saw live, all in one place.'
            }
            action={{ label: 'Add a show', onPress: () => router.push('/add') }}
            secondaryAction={{
              label: 'Find in Discover',
              onPress: () => router.push('/discover'),
            }}
          />
        </ScrollView>
      ) : mode === 'timeline' ? (
        <TimelineView
          rows={rows}
          refreshControl={refreshControl}
          onLongPressShow={onLongPressShow}
          isSplitView={isSplitView}
          selectedShowId={selectedShowId}
          onSelect={setShowId}
        />
      ) : mode === 'calendar' ? (
        <CalendarView
          rows={rows}
          stateBucket={stateBucket}
          refreshControl={refreshControl}
          onLongPressShow={onLongPressShow}
          isSplitView={isSplitView}
          selectedShowId={selectedShowId}
          onSelect={setShowId}
          layout={layout}
          calendar={calendar}
        />
      ) : (
        <StatsView
          rows={rows}
          refreshControl={refreshControl}
          layout={layout}
          selectedYear={statsYear}
          setSelectedYear={setStatsYear}
        />
      )}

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
          // In the split view, deleting the show that's open in the
          // detail pane must clear the selection so the pane doesn't
          // keep rendering a dead show.
          onDeleted={
            isSplitView && actionSheetFor.id === selectedShowId
              ? () => setShowId(null)
              : undefined
          }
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

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

/** "Have tickets in 45 days"; a multi-day run adds its length ("· 3 days"). */
function statusFor(row: ShowRow): ShowCardStatus {
  const status = rowStatus(row.state, row.date, undefined, row.endDate, row);
  const days = runDays(row.date, row.endDate);
  if (!days) return status;
  return { ...status, detail: [status.detail, `${days} days`].filter(Boolean).join(' · ') };
}

function TimelineView({
  rows,
  refreshControl,
  onLongPressShow,
  isSplitView,
  selectedShowId,
  onSelect,
}: {
  rows: ShowRow[];
  refreshControl: React.ReactElement<import('react-native').RefreshControlProps>;
  onLongPressShow: (row: ShowRow) => void;
  isSplitView: boolean;
  selectedShowId: string | null;
  onSelect: (id: string) => void;
}): React.JSX.Element {
  const column = useContentColumnStyle('list');
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { token } = useAuth();
  const sections = React.useMemo(() => buildTimelineSections(rows, todayISO()), [rows]);

  // Flat, section-order index per row id so Maestro flows can target the
  // first row deterministically as `show-card-row-0` (the SectionList's
  // own renderItem index resets per section, which would yield duplicate
  // ids across sections).
  const rowIndexById = React.useMemo(() => {
    const map = new Map<string, number>();
    let i = 0;
    for (const section of sections) {
      for (const r of section.rows) map.set(r.id, i++);
    }
    return map;
  }, [sections]);

  // Row density mirrors web: driven by the server-synced
  // `preferences.compactMode` so the choice follows the user across
  // devices (web's ShowsListView reads the same field). Until the
  // query resolves we fall back to the comfortable card style.
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: Boolean(token),
  });
  const compact = prefsQuery.data?.preferences?.compactMode ?? false;

  // SectionList virtualises rows, so a power user with hundreds of past
  // shows doesn't pay a per-row mount on first render. Sticky headers
  // keep the year / "Upcoming" label visible while scrolling.
  //
  // Perf props: initial render covers the typical first screen (a
  // section header + the upcoming/recent rail's first eight rows on a
  // 390×844 viewport). windowSize=11 means ~5 viewports above + 5
  // below stay mounted — generous enough to avoid white flashes
  // mid-fling, tight enough to bound memory on heavy logs. The
  // batch-render cap keeps each JS frame under ~16ms on mid-tier
  // Android by feeding rows in waves rather than one giant pass.
  //
  // `removeClippedSubviews` is deliberately off: React Native warns it
  // "may have bugs (missing content)" and the combination with sticky
  // section headers reliably reproduced a stuck/blank list after tab or
  // segmented-control switches in this screen. The window/batch tuning
  // above is enough virtualisation for the typical log size.
  return (
    <SectionList<ShowRow, TimelineSection<ShowRow>>
      contentInsetAdjustmentBehavior={tabBarScrollInset}
      sections={sections.map((s) => ({ ...s, data: s.rows }))}
      keyExtractor={(item) => item.id}
      stickySectionHeadersEnabled
      contentContainerStyle={[column, { paddingBottom: 32 }]}
      testID="shows-timeline"
      refreshControl={refreshControl}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={11}
      // LIST_ROW_GAP between rows and after each month's last row;
      // compact mode packs them.
      ItemSeparatorComponent={compact ? undefined : RowGap}
      renderSectionFooter={compact ? undefined : () => <RowGap />}
      renderSectionHeader={({ section }) => (
        <View
          style={[styles.sectionHeader, { backgroundColor: colors.bg }]}
          accessibilityRole="header"
        >
          <Text style={[styles.sectionLabel, { color: colors.ink }]}>{section.label}</Text>
          <Text style={[styles.sectionCount, { color: colors.muted }]}>
            {section.rows.length === 1 ? '1 show' : `${section.rows.length} shows`}
          </Text>
        </View>
      )}
      renderItem={({ item }) => (
        <View style={{ paddingHorizontal: PAD }}>
          <RowCard
            row={item}
            isSplitView={isSplitView}
            selected={selectedShowId === item.id}
            onSelect={onSelect}
            onLongPress={() => onLongPressShow(item)}
            compact={compact}
            testID={`show-card-row-${rowIndexById.get(item.id) ?? 0}`}
          />
        </View>
      )}
    />
  );
}

function RowGap(): React.JSX.Element {
  return <View style={{ height: LIST_ROW_GAP }} />;
}

/**
 * Single row that branches navigation based on whether we're inside the
 * tablet split view. Split view: tap → context selection, row renders a
 * highlight instead of a push chevron. Phone: tap → push the /show/[id]
 * route via expo-router's Link.
 */
function RowCard({
  row,
  isSplitView,
  selected,
  onSelect,
  onLongPress,
  compact,
  testID,
}: {
  row: ShowRow;
  isSplitView: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
  onLongPress: () => void;
  compact?: boolean;
  testID?: string;
}): React.JSX.Element {
  const card = toShowCard(row);
  const status = statusFor(row);
  if (isSplitView) {
    return (
      <ShowCard
        show={card}
        status={status}
        compact={compact}
        selected={selected}
        onPress={() => onSelect(row.id)}
        onLongPress={onLongPress}
        testID={testID}
      />
    );
  }
  // Suppress the unused-selected warning on phone — selection is tablet-only.
  void selected;
  return (
    <Link href={`/show/${row.id}`} asChild>
      <ShowCard
        show={card}
        status={status}
        compact={compact}
        onLongPress={onLongPress}
        testID={testID}
      />
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Calendar (Month + Year)
// ---------------------------------------------------------------------------

function CalendarView({
  rows,
  stateBucket,
  refreshControl,
  onLongPressShow,
  isSplitView,
  selectedShowId,
  onSelect,
  layout,
  calendar,
}: {
  rows: ShowRow[];
  stateBucket: 'upcoming' | 'past';
  refreshControl: React.ReactElement<import('react-native').RefreshControlProps>;
  onLongPressShow: (row: ShowRow) => void;
  isSplitView: boolean;
  selectedShowId: string | null;
  onSelect: (id: string) => void;
  layout: PaneLayout;
  calendar: CalendarState;
}): React.JSX.Element {
  const column = useContentColumnStyle('form');
  const { tokens } = useTheme();
  const { colors } = tokens;
  const today = todayISO();
  const todayDate = parseLocalDate(today);
  const todayCursor = React.useMemo(
    () => ({ year: todayDate.getFullYear(), month: todayDate.getMonth() }),
    [todayDate],
  );
  const { cursor, setCursor, selected, setSelected, calendarMode, setCalendarMode } = calendar;

  const eventsByDay = React.useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    for (const r of rows) {
      if (!r.date) continue;
      // Multi-day events render as a spanning bar (see `spanEvents` below)
      // instead of repeating a dot on every day of the run.
      if (r.endDate && r.endDate > r.date) continue;
      const list = map[r.date] ?? (map[r.date] = []);
      list.push({ kind: r.kind, state: r.state });
    }
    return map;
  }, [rows]);

  const spanEvents = React.useMemo<CalendarSpan[]>(() => {
    const out: CalendarSpan[] = [];
    for (const r of rows) {
      if (!r.date || !r.endDate || r.endDate <= r.date) continue;
      out.push({
        id: r.id,
        startISO: r.date,
        endISO: r.endDate,
        kind: r.kind,
        state: r.state,
      });
    }
    return out;
  }, [rows]);

  const monthPrefix = `${cursor.year}-${pad2(cursor.month + 1)}-`;
  const yearPrefix = `${cursor.year}-`;
  const rowsInMonth = React.useMemo(
    () =>
      rows
        .filter((r) => r.date && r.date.startsWith(monthPrefix))
        .sort((a, b) => (a.date! < b.date! ? -1 : 1)),
    [rows, monthPrefix],
  );
  const rowsInYear = React.useMemo(
    () =>
      rows
        .filter((r) => r.date && r.date.startsWith(yearPrefix))
        .sort((a, b) => (a.date! < b.date! ? -1 : 1)),
    [rows, yearPrefix],
  );

  const visibleRows = selected
    ? rowsInMonth.filter((r) => {
        if (!r.date) return false;
        if (r.date === selected) return true;
        if (r.endDate && r.date <= selected && selected <= r.endDate) return true;
        return false;
      })
    : rowsInMonth;

  const scopeRows = calendarMode === 'year' ? rowsInYear : rowsInMonth;
  const counts = React.useMemo(() => {
    let past = 0, ticketed = 0, watching = 0;
    for (const r of scopeRows) {
      if (r.state === 'past') past += countsAsSeen(r) ? 1 : 0;
      else if (r.state === 'ticketed') ticketed += 1;
      else watching += 1;
    }
    return { past, ticketed, watching };
  }, [scopeRows]);

  // Bounds: Jan of earliest show year through Dec of latest show year,
  // clamped so navigation can't cross the "today" boundary in the
  // wrong direction — Upcoming stops at the current month going back,
  // Past stops at the current month going forward.
  const bounds = React.useMemo(
    () =>
      computeMonthBounds({
        showDates: rows.map((r) => r.date),
        stateBucket,
        today: todayCursor,
      }),
    [rows, stateBucket, todayCursor],
  );

  // Snap the cursor back inside bounds when the bucket flips (e.g. user
  // is viewing Aug 2027 in Upcoming, switches to Past — that month is
  // now beyond the Past max). A selected day belongs to the old month, so
  // it goes too; otherwise the list filters to a day the grid isn't showing.
  React.useEffect(() => {
    const next = clampCursor(cursor, bounds);
    if (next === cursor) return;
    setCursor(next);
    setSelected(null);
  }, [bounds, cursor, setCursor, setSelected]);

  const atMinMonth = atMinCursor(cursor, bounds);
  const atMaxMonth = atMaxCursor(cursor, bounds);
  const atMinYear = cursor.year <= bounds.min.year;
  const atMaxYear = cursor.year >= bounds.max.year;
  const atMin = calendarMode === 'year' ? atMinYear : atMinMonth;
  const atMax = calendarMode === 'year' ? atMaxYear : atMaxMonth;

  const step = React.useCallback(
    (delta: number) => {
      setSelected(null);
      if (calendarMode === 'year') {
        setCursor((c) => {
          const next = c.year + delta;
          if (next < bounds.min.year || next > bounds.max.year) return c;
          return { year: next, month: c.month };
        });
      } else {
        setCursor((c) => stepCursor(c, delta, bounds));
      }
    },
    [calendarMode, bounds, setCursor, setSelected],
  );

  // Horizontal swipe to step between periods (month or year), mirroring the
  // prev/next arrow buttons. The grid follows the finger with a damped drag
  // (extra resistance when a swipe would cross a navigation bound) and a swipe
  // past the threshold commits the step. `activeOffsetX` keeps day-cell taps
  // working, and `failOffsetY` defers vertical drags to the parent ScrollView.
  const dragX = useSharedValue(0);

  // One-time swipe-discovery hint. The Pan gesture is invisible, so a
  // first-time user only ever finds the prev/next arrows. We surface a
  // transient animated caption ("Swipe to change months") and a one-shot
  // grid nudge until the user either swipes or taps the hint away, then
  // persist the flag (expo-secure-store, matching GetStartedHub).
  // `null` = still reading storage — keeps the hint from flashing for
  // users who already saw it.
  const [swipeHintSeen, setSwipeHintSeen] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync('showbook.hint.calendar-swipe')
      .then((v) => {
        if (!cancelled) setSwipeHintSeen(v === '1');
      })
      // Fail "seen": a storage read error shouldn't strand an
      // un-dismissable nag (the matching write would fail too).
      .catch(() => {
        if (!cancelled) setSwipeHintSeen(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const markSwipeHintSeen = React.useCallback(() => {
    setSwipeHintSeen(true);
    SecureStore.setItemAsync('showbook.hint.calendar-swipe', '1').catch(() => {
      // ignore — local state already flipped the hint off
    });
  }, []);

  // Play the grid nudge once, the first time we know the hint is unseen.
  const nudgedRef = React.useRef(false);
  React.useEffect(() => {
    if (swipeHintSeen !== false || nudgedRef.current) return;
    nudgedRef.current = true;
    dragX.value = withDelay(
      450,
      withSequence(
        withTiming(-26, { duration: 340, easing: Easing.out(Easing.quad) }),
        withTiming(0, { duration: 520, easing: Easing.inOut(Easing.quad) }),
      ),
    );
  }, [swipeHintSeen, dragX]);

  const swipeGesture = Gesture.Pan()
    .activeOffsetX([-20, 20])
    .failOffsetY([-16, 16])
    .onUpdate((e) => {
      'worklet';
      const blocked =
        (e.translationX > 0 && atMin) || (e.translationX < 0 && atMax);
      dragX.value = e.translationX * (blocked ? 0.18 : 0.42);
    })
    .onEnd((e) => {
      'worklet';
      // Swipe left → next period, swipe right → previous period.
      const delta = e.translationX < 0 ? 1 : -1;
      const passed =
        Math.abs(e.translationX) > 56 || Math.abs(e.velocityX) > 550;
      const blocked = (delta < 0 && atMin) || (delta > 0 && atMax);
      if (passed) {
        // A committed swipe (even one blocked at a bound) means the user
        // found the gesture — retire the hint.
        runOnJS(markSwipeHintSeen)();
        if (!blocked) runOnJS(step)(delta);
      }
      dragX.value = withTiming(0, { duration: 180 });
    });

  const swipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }],
  }));

  const goToday = () => {
    setSelected(null);
    setCursor(todayCursor);
  };

  const onSelectYearMonth = (month: number) => {
    setSelected(null);
    setCursor({ year: cursor.year, month });
    setCalendarMode('month');
  };

  const isMonthInBounds = (month: number): boolean => {
    if (cursor.year < bounds.min.year || cursor.year > bounds.max.year) return false;
    if (cursor.year === bounds.min.year && month < bounds.min.month) return false;
    if (cursor.year === bounds.max.year && month > bounds.max.month) return false;
    return true;
  };

  const yearColumns = layout === 'phone' || layout === 'split' ? 3 : 4;

  const navButton = (
    label: string,
    onPress: () => void,
    disabled: boolean,
    icon: React.ReactNode,
  ) => (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.navRound,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
        disabled && styles.navDisabled,
      ]}
    >
      {icon}
    </Pressable>
  );

  const gridBlock = (
    <View style={styles.calendarMain}>
      <SegmentedControl<CalendarMode>
        value={calendarMode}
        onChange={(v) => {
          setSelected(null);
          setCalendarMode(v);
        }}
        options={[
          { value: 'month', label: 'Month' },
          { value: 'year', label: 'Year' },
        ]}
      />

      <View style={styles.monthBar}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.monthTitle, { color: colors.ink }]} accessibilityRole="header">
            {calendarMode === 'year' ? String(cursor.year) : `${MONTH_LONG[cursor.month]} ${cursor.year}`}
          </Text>
          <Text style={[styles.monthCount, { color: colors.muted }]}>
            {counts.past} attended · {counts.ticketed} have tickets · {counts.watching} watching
          </Text>
        </View>
        {navButton(
          calendarMode === 'year' ? 'Previous year' : 'Previous month',
          () => step(-1),
          atMin,
          <ChevronLeft size={20} color={colors.ink} strokeWidth={2} />,
        )}
        <Pressable
          onPress={goToday}
          accessibilityRole="button"
          accessibilityLabel="Today"
          style={({ pressed }) => [
            styles.navToday,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Text style={[styles.navTodayLabel, { color: colors.ink }]}>Today</Text>
        </Pressable>
        {navButton(
          calendarMode === 'year' ? 'Next year' : 'Next month',
          () => step(1),
          atMax,
          <ChevronRight size={20} color={colors.ink} strokeWidth={2} />,
        )}
      </View>

      <CalendarSwipeHint
        visible={swipeHintSeen === false}
        period={calendarMode === 'year' ? 'year' : 'month'}
        onDismiss={markSwipeHintSeen}
      />

      <GestureDetector gesture={swipeGesture}>
        <Animated.View style={swipeStyle}>
          {calendarMode === 'year' ? (
            <View style={styles.yearGrid}>
              {Array.from({ length: 12 }, (_, m) => (
                <View key={m} style={[styles.yearTileWrap, { width: `${100 / yearColumns}%` }]}>
                  <MiniMonth
                    year={cursor.year}
                    month={m}
                    events={eventsByDay}
                    spans={spanEvents}
                    todayISO={today}
                    onPress={() => onSelectYearMonth(m)}
                    disabled={!isMonthInBounds(m)}
                  />
                </View>
              ))}
            </View>
          ) : (
            <CalendarGrid
              year={cursor.year}
              month={cursor.month}
              events={eventsByDay}
              spans={spanEvents}
              todayISO={today}
              selectedISO={selected}
              onSelectDay={(iso) => setSelected((cur) => (cur === iso ? null : iso))}
            />
          )}
        </Animated.View>
      </GestureDetector>
    </View>
  );

  const listBlock =
    calendarMode === 'month' ? (
      <View
        style={styles.dayList}
        testID="calendar-day-list"
      >
        <Text
          style={[styles.dayHeading, { color: colors.ink }]}
          accessibilityRole="header"
          testID="calendar-day-heading"
        >
          {selected ? dayHeading(selected) : `This month · ${rowsInMonth.length}`}
        </Text>
        {visibleRows.length === 0 ? (
          <Text style={[styles.emptyLine, { color: colors.muted }]}>
            {selected ? 'No shows on this day.' : 'No shows this month.'}
          </Text>
        ) : (
          visibleRows.map((row) => (
            <RowCard
              key={row.id}
              row={row}
              isSplitView={isSplitView}
              selected={selectedShowId === row.id}
              onSelect={onSelect}
              onLongPress={() => onLongPressShow(row)}
            />
          ))
        )}
      </View>
    ) : rowsInYear.length === 0 ? (
      <Text style={[styles.emptyLine, { color: colors.muted }]}>No shows this year.</Text>
    ) : null;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior={tabBarScrollInset}
      contentContainerStyle={[column, { paddingHorizontal: PAD, paddingBottom: 32 }]}
      refreshControl={refreshControl}
    >
      <View style={styles.calendarStack}>
        {gridBlock}
        {listBlock}
      </View>
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

interface Stats {
  total: number;
  spent: number;
  venueCount: number;
  artistCount: number;
  byKind: { kind: Kind; count: number }[];
  topPerformers: { id: string; name: string; count: number; kind: Kind }[];
  topVenues: { id: string; name: string; city: string | null; count: number }[];
}

function buildStats(rows: ShowRow[]): Stats {
  let spent = 0;
  let total = 0;
  const venueCounts = new Map<string, { id: string; name: string; city: string | null; count: number }>();
  const performerCounts = new Map<string, { id: string; name: string; count: number; kind: Kind }>();
  const kindCounts = new Map<Kind, number>();

  for (const r of rows) {
    spent += priceCents(r);
    // What a missed or sold show cost is still spent, and it isn't one they saw.
    if (!countsAsSeen(r)) continue;
    total += 1;
    const v = venueCounts.get(r.venue.id);
    if (v) v.count += 1;
    else venueCounts.set(r.venue.id, { id: r.venue.id, name: r.venue.name, city: r.venue.city, count: 1 });

    kindCounts.set(r.kind, (kindCounts.get(r.kind) ?? 0) + 1);

    for (const p of r.performers) {
      if (p.role !== 'headliner') continue;
      const cur = performerCounts.get(p.id);
      if (cur) cur.count += 1;
      else performerCounts.set(p.id, { id: p.id, name: p.name, count: 1, kind: r.kind });
    }
  }

  const byKind: { kind: Kind; count: number }[] = [...kindCounts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);

  return {
    total,
    spent: Math.round(spent / 100),
    venueCount: venueCounts.size,
    artistCount: performerCounts.size,
    byKind,
    topPerformers: [...performerCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    topVenues: [...venueCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
  };
}

function formatMoney(dollars: number): string {
  return `$${dollars.toLocaleString('en-US')}`;
}

function StatsView({
  rows,
  refreshControl,
  layout,
  selectedYear,
  setSelectedYear,
}: {
  rows: ShowRow[];
  refreshControl: React.ReactElement<import('react-native').RefreshControlProps>;
  layout: PaneLayout;
  /** Kept in the screen state so a rotation doesn't reset it. */
  selectedYear: number | null;
  setSelectedYear: React.Dispatch<React.SetStateAction<number | null>>;
}): React.JSX.Element {
  const column = useContentColumnStyle('form');
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();

  const yearGroups = React.useMemo<FilterGroup[]>(() => {
    const counts = new Map<number, number>();
    for (const r of rows) {
      if (!r.date) continue;
      const y = Number(r.date.slice(0, 4));
      if (!Number.isFinite(y)) continue;
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([year, count]) => ({
        id: String(year),
        name: String(year),
        count,
      }));
  }, [rows]);

  React.useEffect(() => {
    if (selectedYear !== null && !yearGroups.some((g) => g.id === String(selectedYear))) {
      setSelectedYear(null);
    }
  }, [yearGroups, selectedYear, setSelectedYear]);

  const yearRows = React.useMemo(() => {
    if (selectedYear === null) return rows;
    const prefix = `${selectedYear}-`;
    return rows.filter((r) => r.date != null && r.date.startsWith(prefix));
  }, [rows, selectedYear]);

  const filteredRows = React.useMemo(() => yearRows.filter(countsAsSeen), [yearRows]);
  const stats = React.useMemo(() => buildStats(yearRows), [yearRows]);
  const months = React.useMemo(
    () => showsByMonth(filteredRows, selectedYear),
    [filteredRows, selectedYear],
  );
  const maxMonth = Math.max(1, ...months.map((m) => m.count));
  const maxKind = stats.byKind[0]?.count ?? 1;
  const repeatVenues = React.useMemo(() => {
    const seen = new Map<string, number>();
    for (const r of filteredRows) seen.set(r.venue.id, (seen.get(r.venue.id) ?? 0) + 1);
    return [...seen.values()].filter((n) => n > 1).length;
  }, [filteredRows]);
  const scope = selectedYear === null ? 'all time' : `in ${selectedYear}`;
  const avg = stats.total > 0 ? Math.round(filteredRows.reduce((sum, r) => sum + priceCents(r), 0) / 100 / stats.total) : 0;
  const tilesFourUp = layout === 'medium';

  const rankRow = (
    key: string,
    rank: number,
    name: string,
    sub: string | null,
    count: number,
    onPress: () => void,
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`Open ${name}`}
      style={({ pressed }) => [styles.rankRow, pressed && { backgroundColor: colors.surfaceHover }]}
    >
      <Text style={[styles.rankNum, { color: colors.muted }]}>{rank}</Text>
      <Text style={[styles.rankName, { color: colors.ink }]} numberOfLines={1}>
        {name}
        {sub ? <Text style={[styles.rankSub, { color: colors.muted }]}>{`  ${sub}`}</Text> : null}
      </Text>
      <Text style={[styles.rankCount, { color: colors.ink }]}>{count}</Text>
    </Pressable>
  );

  const byMonthCard = (
    <View style={[styles.card, { backgroundColor: colors.surface }]} testID="stats-card-by-month">
      <Text style={[styles.cardTitle, { color: colors.ink }]} accessibilityRole="header">
        Shows by month
      </Text>
      <View style={styles.chart}>
        {months.map((m) => (
          <View
            key={m.month}
            style={styles.chartCol}
            accessible
            accessibilityLabel={`${MONTH_LONG[m.month]}: ${m.count} ${m.count === 1 ? 'show' : 'shows'}`}
          >
            <Text style={[styles.chartCount, { color: colors.ink }]}>{m.count > 0 ? m.count : ''}</Text>
            <View
              style={[
                styles.chartBar,
                m.count > 0
                  ? { height: Math.max(6, (m.count / maxMonth) * CHART_HEIGHT), backgroundColor: colors.ink }
                  : { height: 3, backgroundColor: colors.ruleStrong },
              ]}
            />
            <Text style={[styles.chartLabel, { color: colors.muted }]}>{m.initial}</Text>
          </View>
        ))}
      </View>
    </View>
  );

  const byKindCard = (
    <View style={[styles.card, { backgroundColor: colors.surface }]} testID="stats-card-by-kind">
      <Text style={[styles.cardTitle, { color: colors.ink }]} accessibilityRole="header">
        By kind
      </Text>
      {stats.byKind.length === 0 ? (
        <Text style={[styles.emptyLine, { color: colors.muted }]}>No shows yet.</Text>
      ) : (
        stats.byKind.map((row) => {
          const pct = stats.total > 0 ? Math.round((row.count / stats.total) * 100) : 0;
          return (
            <View
              key={row.kind}
              style={styles.kindRow}
              accessible
              accessibilityLabel={`${kindName(row.kind)}: ${row.count}, ${pct}%`}
            >
              <Text style={[styles.kindLabel, { color: colors.ink }]} numberOfLines={1}>
                {kindName(row.kind)}
              </Text>
              <View style={[styles.barTrack, { backgroundColor: colors.surfaceRaised }]}>
                <View
                  style={{
                    width: `${(row.count / maxKind) * 100}%`,
                    height: '100%',
                    borderRadius: RADII.pill,
                    backgroundColor: tokens.kindInk(row.kind),
                  }}
                />
              </View>
              <Text style={[styles.kindCount, { color: colors.ink }]}>
                {row.count}
                <Text style={{ color: colors.muted }}>{`  ${pct}%`}</Text>
              </Text>
            </View>
          );
        })
      )}
    </View>
  );

  const seenCard = (
    <View style={[styles.card, { backgroundColor: colors.surface }]} testID="stats-card-most-seen">
      <Text style={[styles.cardTitle, { color: colors.ink }]} accessibilityRole="header">
        Most seen
      </Text>
      {stats.topPerformers.length === 0 ? (
        <Text style={[styles.emptyLine, { color: colors.muted }]}>No headliners recorded yet.</Text>
      ) : (
        stats.topPerformers.map((p, i) =>
          rankRow(p.id, i + 1, p.name, kindName(p.kind), p.count, () =>
            router.push(`/artists/${p.id}`),
          ),
        )
      )}
    </View>
  );

  const venuesCard = (
    <View
      style={[styles.card, { backgroundColor: colors.surface }]}
      testID="stats-card-most-frequented"
    >
      <Text style={[styles.cardTitle, { color: colors.ink }]} accessibilityRole="header">
        Most frequented
      </Text>
      {stats.topVenues.length === 0 ? (
        <Text style={[styles.emptyLine, { color: colors.muted }]}>No venues recorded yet.</Text>
      ) : (
        stats.topVenues.map((v, i) =>
          rankRow(v.id, i + 1, v.name, v.city || null, v.count, () => router.push(`/venues/${v.id}`)),
        )
      )}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {yearGroups.length > 1 ? (
        <ContentColumn kind="form">
          <FilterChipsRow
            groups={yearGroups}
            selected={selectedYear !== null ? String(selectedYear) : null}
            onSelect={(id) => setSelectedYear(id === null ? null : Number(id))}
            totalCount={rows.length}
            allLabel="All time"
            variant="sub"
            testIdPrefix="stats-year-chip"
          />
        </ContentColumn>
      ) : null}
      <ScrollView
        contentInsetAdjustmentBehavior={tabBarScrollInset}
        contentContainerStyle={[column, { paddingHorizontal: PAD, paddingBottom: 32, gap: 12 }]}
        refreshControl={refreshControl}
      >
        <View style={styles.statGrid}>
          <StatTile label="Shows" value={String(stats.total)} sub={scope} fourUp={tilesFourUp} />
          <StatTile
            label="Spent"
            value={formatMoney(stats.spent)}
            sub={stats.total > 0 ? `avg ${formatMoney(avg)} a show` : scope}
            fourUp={tilesFourUp}
          />
          <StatTile
            label="Venues"
            value={String(stats.venueCount)}
            sub={`${repeatVenues} more than once`}
            fourUp={tilesFourUp}
          />
          <StatTile label="Artists" value={String(stats.artistCount)} sub="headliners" fourUp={tilesFourUp} />
        </View>
        {byMonthCard}
        {byKindCard}
        {seenCard}
        {venuesCard}
      </ScrollView>
    </View>
  );
}

const CHART_HEIGHT = 96;

const KIND_NAMES: Record<string, string> = {
  concert: 'Concert',
  theatre: 'Theatre',
  comedy: 'Comedy',
  festival: 'Festival',
  film: 'Film',
  unknown: 'Other',
};

function kindName(kind: Kind): string {
  return KIND_NAMES[kind] ?? kind;
}

function StatTile({
  label,
  value,
  sub,
  fourUp,
}: {
  label: string;
  value: string;
  sub: string;
  fourUp: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      style={[
        styles.statTile,
        { backgroundColor: colors.surface, flexBasis: fourUp ? '22%' : '45%' },
      ]}
    >
      <Text style={[styles.statLabel, { color: colors.muted }]}>{label}</Text>
      <Text style={[styles.statValue, { color: colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={[styles.statSub, { color: colors.muted }]} numberOfLines={1}>
        {sub}
      </Text>
    </View>
  );
}

/**
 * Timeline / Calendar / Stats: Datebook `.pill` chips. 36pt tall with 4pt
 * of hit slop above and below, so each is a 44pt target.
 */
function ModePills({
  options,
  value,
  onChange,
}: {
  options: { value: Mode; label: string }[];
  value: Mode;
  onChange: (m: Mode) => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={styles.pills}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => {
              if (!active) void hapticSelection();
              onChange(opt.value);
            }}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected: active }}
            hitSlop={PILL_HIT_SLOP}
            style={({ pressed }) => [
              styles.pill,
              {
                backgroundColor: active
                  ? colors.ink
                  : pressed
                    ? colors.surfaceHover
                    : colors.surfaceRaised,
              },
            ]}
          >
            <Text style={[styles.pillLabel, { color: active ? colors.bg : colors.ink }]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const PILL_HIT_SLOP = { top: 4, bottom: 4 } as const;

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  controls: {
    paddingHorizontal: PAD,
    paddingBottom: 12,
    gap: 12,
  },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    minHeight: 36,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  sectionHeader: {
    paddingHorizontal: PAD,
    paddingTop: 12,
    paddingBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  sectionLabel: {
    ...TYPE_RAMP.sectionTitle,
    fontFamily: 'Figtree 800',
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
    flexShrink: 1,
  },
  sectionCount: {
    ...TYPE_RAMP.bodySmall,
  },
  calendarStack: {
    gap: 16,
    alignItems: 'center',
  },
  calendarMain: {
    flex: 1,
    width: '100%',
    gap: 12,
  },
  dayList: {
    width: '100%',
    gap: 8,
  },
  dayHeading: {
    ...TYPE_RAMP.sectionTitle,
    fontFamily: 'Figtree 800',
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
  },
  emptyLine: {
    ...TYPE_RAMP.bodySmall,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  monthTitle: {
    ...TYPE_RAMP.sectionTitle,
    fontFamily: 'Figtree 800',
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
  },
  monthCount: {
    ...TYPE_RAMP.bodySmall,
    marginTop: 2,
  },
  navRound: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navDisabled: {
    opacity: 0.4,
  },
  navToday: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navTodayLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  yearGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -4,
  },
  yearTileWrap: {
    padding: 4,
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statTile: {
    flexGrow: 1,
    minWidth: 0,
    borderRadius: RADII.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  statLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  statValue: {
    ...TYPE_RAMP.stat,
    fontFamily: 'Figtree 800',
    letterSpacing: TYPE_RAMP.stat.fontSize * -0.03,
  },
  statSub: {
    ...TYPE_RAMP.bodySmall,
  },
  card: {
    flexGrow: 1,
    borderRadius: RADII.lg,
    padding: 16,
    gap: 4,
  },
  cardTitle: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
    marginBottom: 6,
  },
  chart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
    minHeight: CHART_HEIGHT + 36,
  },
  chartCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
  },
  chartCount: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.caption.fontSize,
    lineHeight: TYPE_RAMP.caption.lineHeight,
    fontVariant: ['tabular-nums'],
  },
  chartBar: {
    width: '100%',
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  chartLabel: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.caption.fontSize,
    lineHeight: TYPE_RAMP.caption.lineHeight,
  },
  kindRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 32,
  },
  kindLabel: {
    width: 72,
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  kindCount: {
    minWidth: 56,
    textAlign: 'right',
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    flex: 1,
    height: 12,
    borderRadius: RADII.pill,
    overflow: 'hidden',
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    borderRadius: RADII.xs,
  },
  rankNum: {
    width: 16,
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    fontVariant: ['tabular-nums'],
  },
  rankName: {
    flex: 1,
    minWidth: 0,
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  rankSub: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  rankCount: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
    fontVariant: ['tabular-nums'],
  },
});
