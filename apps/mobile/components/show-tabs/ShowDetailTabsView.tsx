/**
 * ShowDetailTabsView (mobile) — the 4-tab show detail in the Datebook
 * design (Task 4.3).
 *
 *  - Overview opens on the yellow ticket (`ShowTicketHeader`); Setlist,
 *    Media and Notes use the collapsed yellow bar. Pill tabs stick to the
 *    top of the scroll view.
 *  - The state action, Tickets and Edit sit in a bottom action bar on
 *    Overview.
 *  - Layout follows the width the view is given (`showDetailLayout`):
 *    stacked under 600pt, a centred 720pt column to 899pt, and from 900pt
 *    two columns with the ticket and actions on the left. Measuring the
 *    view rather than the window makes the Shows split-view pane pick the
 *    right layout.
 *  - One tRPC fetch per data dependency (prediction, hype gate, badges,
 *    previews) so the tabs share data and don't double-fetch.
 */

import React from 'react';
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { hapticSelection } from '@/lib/haptics';
import { useFeedback } from '@/lib/feedback';

import { useTheme, type Kind } from '@/lib/theme';
import {
  SHOW_DETAIL_TICKET_COLUMN,
  headerIsExpanded,
  overviewCellColumns,
  paidCell,
  showDetailLayout,
  stateLabel,
  ticketCountLabel,
} from '@/lib/show-detail-layout';
import { trpc } from '@/lib/trpc';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { CACHE_DEFAULTS } from '@/lib/cache';
import { useQueryClient } from '@tanstack/react-query';
import { saveOrQueue } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache/db';
import { useOfflineSync } from '@/lib/network';
import { useDeleteShow } from '@/lib/useDeleteShow';
import { useMarkWent } from '@/lib/useMarkWent';
import { useThemedRefreshControl } from '../PullToRefresh';
import { DeliveryReminder, PrivateCalendarRow, ScheduleChange } from '../schedule';
import { ShowTabBar } from './ShowTabBar';
import { MarkTicketedSheet } from '../MarkTicketedSheet';
import { showsWentAction } from '@/lib/show-action-sheet';
import { ShowPassCard } from '../ShowPassCard';
import { OverviewTab, type OverviewLineupEntry } from './OverviewTab';
import { SetlistTab, type ActualSong, type AnyPrediction } from './SetlistTab';
import {
  FestivalSetlistTab,
  type FestivalLineupSetlistEntry,
} from './FestivalSetlistTab';
import { MediaTab } from './MediaTab';
import { NotesTab } from './NotesTab';
import { VenueMapCard } from './VenueMapCard';
import { SaleCard } from '../alerts/SaleCard';
import { MediaGrid, type MediaGridItem } from '../MediaGrid';
import { Button } from '../design-system';
import { ShowActionBar, ShowCollapsedHeader, ShowTicketHeader } from './ShowDetailHeader';
import { ContentColumn } from '../design-system/ContentColumn';
import {
  computeShowTabBadges,
  parseShowTab,
  type ShowTabKey,
} from '@/lib/setlist-intel';
import { useBreakpoint } from '@/lib/responsive';
import {
  buildActualSongsFromSetlist,
  buildFestivalLineupEntries,
  countFestivalActualSongs,
  effectiveShowState,
  formatVenueLocation,
  getHeadliner,
  hasShowDayArrived,
  SHOW_STATE_ACTIONS,
} from '@showbook/shared';

interface ShowPerformer {
  id: string;
  name: string;
  imageUrl?: string | null;
}
interface ShowPerformerEntry {
  role: 'headliner' | 'support' | 'cast';
  sortOrder: number;
  characterName: string | null;
  performer: ShowPerformer;
}
interface ShowVenue {
  id: string;
  name: string;
  city: string;
  stateRegion: string | null;
  photoUrl?: string | null;
  googlePlaceId?: string | null;
  /** Present on the shows.detail payload (full venue row); feeds the
   *  tablet VenueMapCard. Numeric strings tolerated — Drizzle returns
   *  doublePrecision as number but older cached payloads may differ. */
  latitude?: number | string | null;
  longitude?: number | string | null;
}
interface PerformerSetlistSection {
  kind: string;
  songs: { title: string; note?: string | null }[];
}
interface PerformerSetlist {
  sections: PerformerSetlistSection[];
}
export interface ShowDetail {
  id: string;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival' | 'film' | 'unknown';
  state: 'past' | 'ticketed' | 'watching';
  ticketStatus?: 'sold_out' | 'cancelled' | null;
  date: string | null;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
  coverImageUrl: string | null;
  notes: string | null;
  ticketUrl: string | null;
  venue: ShowVenue;
  showPerformers: ShowPerformerEntry[];
  setlists: Record<string, PerformerSetlist> | null;
}

export interface ShowDetailTabsViewProps {
  show: ShowDetail;
  /** Optional initial tab override (deep link). */
  initialTab?: ShowTabKey;
  /** Floating hero chrome callbacks. When provided, `HeaderStrip` renders
   *  glass-pill back / more buttons over the photo so the screen-level
   *  TopBar can be suppressed. */
  onBack?: () => void;
  onMore?: () => void;
}

export function ShowDetailTabsView({
  show,
  initialTab,
  onBack,
  onMore,
}: ShowDetailTabsViewProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const breakpoint = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  // Until the first onLayout, assume the view spans the window.
  const [measuredWidth, setMeasuredWidth] = React.useState<number | null>(null);
  const layout = showDetailLayout(measuredWidth ?? windowWidth);
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  // Effective state: a ticketed show reads as past once its last day is
  // over, without waiting for the nightly DB transition. Uploads open
  // earlier, all day from the first day, since no start time is stored.
  const isPast =
    effectiveShowState(show.state, show.endDate ?? show.date) === 'past';
  const canUploadMedia = isPast || hasShowDayArrived(show.date ?? show.endDate);
  const isFestival = show.kind === 'festival';
  const showTicketAction =
    Boolean(show.ticketUrl) &&
    (show.state === 'watching' || show.state === 'ticketed');

  // Only concerts + festivals have rotating setlist semantics — other
  // kinds drop the Setlist tab entirely (matches the web shell).
  const hiddenTabs = React.useMemo<readonly ShowTabKey[]>(
    () =>
      show.kind === 'concert' || show.kind === 'festival' ? [] : ['setlist'],
    [show.kind],
  );
  const isTabHidden = React.useCallback(
    (key: ShowTabKey) => hiddenTabs.includes(key),
    [hiddenTabs],
  );

  const [active, setActive] = React.useState<ShowTabKey>(() => {
    const parsed = parseShowTab(initialTab ?? null);
    return hiddenTabs.includes(parsed) ? 'overview' : parsed;
  });
  // If the show kind changes such that the active tab gets hidden
  // (e.g. user edits a concert to a theatre), fall back to overview.
  React.useEffect(() => {
    if (hiddenTabs.includes(active)) setActive('overview');
  }, [active, hiddenTabs]);
  const markWent = useMarkWent();
  const [markTicketedOpen, setMarkTicketedOpen] = React.useState(false);

  const headliner = show.showPerformers.find((sp) => sp.role === 'headliner');
  const resolvedHeadliner = getHeadliner(show);
  const headlinerName = resolvedHeadliner === 'Unknown Artist' ? 'Show' : resolvedHeadliner;

  // ──────────────────────────── tRPC queries ────────────────────────────
  // Festivals use the multi-artist procedure; everything else uses the
  // headliner-only one. Mutually-exclusive `enabled` keeps the query
  // pair from double-fetching.
  const predictionQuery = trpc.setlistIntel.predictedSetlist.useQuery(
    { showId: show.id },
    {
      enabled: !isPast && !isFestival,
      staleTime: CACHE_DEFAULTS.staleTime,
    },
  );
  const festivalPredictionsQuery =
    trpc.setlistIntel.predictedFestivalSetlists.useQuery(
      { showId: show.id },
      {
        enabled: !isPast && isFestival,
        staleTime: CACHE_DEFAULTS.staleTime,
      },
    );

  // Playlist export (hype before the show, heard after) needs a
  // music service to be on. Without one, and until the access answer is
  // in, the cards and the "I Heard playlist" row are left out. Track
  // previews and open-in-Spotify links do not depend on it.
  const access = useAccountAccess();
  const hypePlaylistEnabled = access.spotify || access.appleMusic;

  const badgeQuery = trpc.shows.songBadges.useQuery(
    { showId: show.id },
    { enabled: isPast, staleTime: CACHE_DEFAULTS.staleTime },
  );

  const previewsQuery = trpc.setlistIntel.trackPreviewsForShow.useQuery(
    { showId: show.id },
    { staleTime: CACHE_DEFAULTS.staleTime },
  );

  const mediaQuery = trpc.media.listForShow.useQuery(
    { showId: show.id },
    { staleTime: CACHE_DEFAULTS.staleTime },
  );

  // ──────────────────────────── Derived state ────────────────────────────
  const actualSongs: ActualSong[] = React.useMemo(() => {
    if (!isPast || !headliner) return [];
    return buildActualSongsFromSetlist(show.setlists?.[headliner.performer.id]);
  }, [headliner, isPast, show.setlists]);
  const actualSongCount = actualSongs.length;

  // For festivals, build one entry per lineup artist. Past = pull
  // each performer's setlist from the per-performer map. Upcoming =
  // pull each artist's prediction from the festival procedure's
  // entries (keyed by performerId).
  const festivalLineupSetlists: FestivalLineupSetlistEntry[] = React.useMemo(() => {
    if (!isFestival) return [];
    return buildFestivalLineupEntries<AnyPrediction>({
      showPerformers: show.showPerformers,
      isPast,
      predictions:
        !isPast && festivalPredictionsQuery.data?.entries
          ? festivalPredictionsQuery.data.entries.map((e) => ({
              performerId: e.performerId,
              prediction: e.prediction as AnyPrediction,
            }))
          : null,
      setlistsByPerformer: show.setlists ?? {},
    });
  }, [
    festivalPredictionsQuery.data,
    isFestival,
    isPast,
    show.setlists,
    show.showPerformers,
  ]);

  const festivalActualSongCount = React.useMemo(
    () =>
      countFestivalActualSongs({
        isFestival,
        isPast,
        entries: festivalLineupSetlists,
      }),
    [festivalLineupSetlists, isFestival, isPast],
  );

  // Festival predictions are an array. The tab-bar badge is a single
  // confidence number, so reduce to the headliner's confidence when
  // the headliner entry produced a hot prediction; otherwise drop the
  // badge for upcoming festivals.
  const festivalHeadlinerConfidence: number | null = React.useMemo(() => {
    if (!isFestival || isPast) return null;
    const entries = festivalPredictionsQuery.data?.entries;
    if (!entries || entries.length === 0) return null;
    const headlinerEntry = entries.find((e) => e.role === 'headliner');
    const p = headlinerEntry?.prediction;
    if (!p || p.style === 'cold') return null;
    return (p as { confidence?: number }).confidence ?? null;
  }, [festivalPredictionsQuery.data, isFestival, isPast]);

  const badges = React.useMemo(
    () =>
      computeShowTabBadges({
        isPast,
        predictionConfidence: isFestival
          ? festivalHeadlinerConfidence
          : predictionQuery.data && predictionQuery.data.style !== 'cold'
            ? (predictionQuery.data as { confidence: number }).confidence
            : null,
        actualSongCount: isFestival ? festivalActualSongCount : actualSongCount,
        mediaCount: mediaQuery.data?.length ?? 0,
        notesTrimmedLength: (show.notes ?? '').trim().length,
      }),
    [
      actualSongCount,
      festivalActualSongCount,
      festivalHeadlinerConfidence,
      isFestival,
      isPast,
      mediaQuery.data?.length,
      predictionQuery.data,
      show.notes,
    ],
  );

  // ──────────────────────────── Mutations ────────────────────────────
  // setNotes runs through the offline outbox so a typed note survives
  // airplane-mode / app-kill. Optimistic patch updates the cached
  // `shows.detail` so the textarea + tab-bar pencil indicator both
  // reflect the new value immediately.
  const saveNotes = React.useCallback(
    async (next: string) => {
      const detailKey = [
        ['shows', 'detail'],
        { input: { showId: show.id }, type: 'query' },
      ];
      type DetailCache = { notes?: string | null } | undefined;
      return saveOrQueue({
        mutation: 'shows.setNotes',
        input: { showId: show.id, notes: next },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setNotes.mutate(input),
        optimistic: {
          snapshot: () => queryClient.getQueryData<DetailCache>(detailKey),
          apply: (input) => {
            // A refetch that is already running would bring back the older note.
            void queryClient.cancelQueries({ queryKey: detailKey });
            queryClient.setQueryData<DetailCache>(detailKey, (prev) =>
              prev ? { ...prev, notes: input.notes } : prev,
            );
          },
          rollback: (snap) => {
            queryClient.setQueryData(detailKey, snap);
          },
        },
        reconcile: () => {
          void utils.shows.detail.invalidate({ showId: show.id });
        },
      });
    },
    [queryClient, show.id, utils],
  );
  // A note still waiting to sync wins over the server's copy, which a refetch
  // may have put back on screen.
  const pendingNote = useOfflineSync()
    .entries.filter(
      (w) =>
        w.mutation === 'shows.setNotes' &&
        !w.refused &&
        (w.payload as { showId?: string } | null)?.showId === show.id,
    )
    .at(-1);
  const notes = pendingNote
    ? (pendingNote.payload as { notes: string | null }).notes
    : show.notes;

  const deleteShow = useDeleteShow();
  // Delete is irreversible, so the Overview "Delete" pill confirms via
  // Alert.alert before firing — mirroring ShowActionSheet.askDelete (and
  // the web DeleteShowConfirmModal) so both delete entry points on the
  // detail screen get a Cancel / Delete prompt.
  const confirmDelete = React.useCallback(() => {
    Alert.alert(
      'Delete this show?',
      'This removes the show, its setlists, and any tagged media. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteShow(show.id).then((deleted) => {
              if (deleted) router.replace('/(tabs)/shows');
            });
          },
        },
      ],
    );
  }, [deleteShow, router, show.id]);

  // ──────────────────────────── Panels ────────────────────────────
  const overviewCells = React.useMemo(() => {
    const venueSub = formatVenueLocation(show.venue);
    const paid = paidCell(show.pricePaid, show.ticketCount);
    return [
      {
        label: 'Venue',
        value: show.venue.name,
        sub: venueSub || undefined,
        onPress: () => router.push(`/venues/${show.venue.id}`),
      },
      { label: 'State', value: stateLabel(isPast, show.state) },
      { label: 'Paid', value: paid.value, sub: paid.sub },
      { label: 'Seat', value: show.seat ?? '—', sub: ticketCountLabel(show.ticketCount) },
    ];
  }, [isPast, router, show]);

  const lineupEntries: OverviewLineupEntry[] = React.useMemo(() => {
    return [...show.showPerformers]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((sp) => ({
        performerId: sp.performer.id,
        name: sp.performer.name,
        role: sp.role,
        characterName: sp.characterName,
        imageUrl: sp.performer.imageUrl ?? null,
      }));
  }, [show.showPerformers]);

  const mediaItems: MediaGridItem[] = React.useMemo(
    () =>
      (mediaQuery.data ?? []).map((dto) => {
        const urls = (dto.urls ?? {}) as Record<string, string>;
        const thumbnailUri =
          urls.thumb ??
          urls.large ??
          urls.source ??
          Object.values(urls)[0] ??
          '';
        return {
          id: dto.id,
          thumbnailUri,
          caption: dto.caption,
          tagCount: dto.performerIds?.length ?? 0,
        };
      }),
    [mediaQuery.data],
  );

  // State action for the action bar: "I have tickets" on a saved show, "I
  // went" on one with tickets once its day has come. Until then Tickets is
  // the main button.
  const primaryAction =
    show.state === 'watching'
      ? {
          label: SHOW_STATE_ACTIONS.ticketed,
          testID: 'show-detail-mark-ticketed',
          onPress: () => setMarkTicketedOpen(true),
        }
      : showsWentAction(show.state, show.date)
        ? {
            label: SHOW_STATE_ACTIONS.past,
            testID: 'action-mark-went',
            onPress: () => void markWent(show.id),
          }
        : null;

  const openTickets = React.useMemo(() => {
    if (!showTicketAction || !show.ticketUrl) return null;
    const url = show.ticketUrl;
    return () => {
      void hapticSelection();
      Linking.openURL(url).catch(() => {
        showToast({ kind: 'error', text: "Couldn't open Ticketmaster." });
      });
    };
  }, [show.ticketUrl, showTicketAction, showToast]);

  const openEdit = React.useCallback(() => router.push(`/show/${show.id}/edit`), [router, show.id]);

  const overviewPanel = (
    <>
    <ScheduleChange showId={show.id} style={styles.scheduleChange} />
    <OverviewTab
      cells={overviewCells}
      columns={overviewCellColumns(layout)}
      kind={show.kind as Kind}
      lineup={lineupEntries}
      lineupLabel={show.kind === 'theatre' ? 'Cast' : 'Lineup'}
      isPast={isPast}
      onOpenPerformer={(id) => router.push(`/artists/${id}`)}
      saleSlot={show.state === 'watching' && !isPast ? <SaleCard showId={show.id} /> : null}
      // FanLoyaltyRing (Phase 7) plugs in here once it ports to mobile.
      // Until then the slot stays empty rather than teasing the feature
      // with a placeholder card.
      musicLayerSlot={null}
      // iPad widths: inline venue mini-map. The card no-ops when the
      // venue has no coordinates.
      passSlot={<ShowPassCard showId={show.id} date={show.date ?? null} over={isPast || show.ticketStatus === 'cancelled'} />}
      venueMapSlot={
        breakpoint === 'tablet' || layout !== 'stacked' ? (
          <VenueMapCard
            venue={{
              id: show.venue.id,
              name: show.venue.name,
              city: show.venue.city ?? null,
              latitude: show.venue.latitude ?? null,
              longitude: show.venue.longitude ?? null,
            }}
          />
        ) : null
      }
      footerSlot={
        <>
          <View style={styles.scheduleRows}>
            <DeliveryReminder showId={show.id} />
            <PrivateCalendarRow showId={show.id} />
          </View>
          <View style={styles.deleteRow}>
            <Button
              label="Delete show"
              variant="ghost"
              danger
              onPress={confirmDelete}
              testID="action-delete-show"
            />
          </View>
        </>
      }
    />
    </>
  );

  const setlistPanel = isFestival ? (
    <FestivalSetlistTab
      showId={show.id}
      isPast={isPast}
      entries={festivalLineupSetlists}
      predictionsLoading={festivalPredictionsQuery.isLoading}
      badgePayload={badgeQuery.data ?? null}
      trackPreviews={previewsQuery.data?.previews ?? null}
      hypePlaylistEnabled={hypePlaylistEnabled}
    />
  ) : (
    <SetlistTab
      showId={show.id}
      performerId={headliner?.performer.id ?? ''}
      artistName={headlinerName}
      isPast={isPast}
      prediction={(predictionQuery.data as AnyPrediction | undefined) ?? null}
      predictionLoading={predictionQuery.isLoading}
      actualSongs={actualSongs}
      badgePayload={badgeQuery.data ?? null}
      trackPreviews={previewsQuery.data?.previews ?? null}
      hypePlaylistEnabled={hypePlaylistEnabled}
    />
  );

  const mediaPanel = (
    <MediaTab
      isPast={isPast}
      isMusicKind={show.kind === 'concert' || show.kind === 'festival'}
      mediaCount={mediaQuery.data?.length ?? 0}
      photoGrid={
        <MediaGrid
          items={mediaItems}
          showId={show.id}
          canUpload={canUploadMedia}
          loading={mediaQuery.isLoading}
        />
      }
      showId={show.id}
      venueId={show.venue.id}
      setlistSongCount={actualSongCount}
      hypePlaylistEnabled={hypePlaylistEnabled}
      onSwitchToSetlistTab={() => setActive('setlist')}
    />
  );

  const notesPanel = (
    // A draft belongs to one show. The iPad pane swaps shows in place.
    <NotesTab
      key={show.id}
      isPast={isPast}
      notes={notes ?? ''}
      onSave={saveNotes}
    />
  );

  // Pull-to-refresh: refetch the per-show queries that drive each tab
  // plus the canonical shows.detail (so a stale state pill / setlist
  // upstream change picks up). Cheap to over-refetch — every query
  // here is per-show and React Query dedupes in-flight requests.
  // Returns the settled results so the themed RefreshControl can
  // surface a failed refresh (server unreachable / session expired)
  // instead of silently keeping stale data. shows.detail goes through
  // refetch({ throwOnError }) rather than invalidate() — invalidate
  // resolves void even when its refetch errors, which would hide a
  // detail-only failure from the failure inspection.
  const [refreshing, setRefreshing] = React.useState(false);
  const onRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      return await Promise.all([
        utils.shows.detail.refetch({ showId: show.id }, undefined, {
          throwOnError: true,
        }),
        predictionQuery.refetch(),
        badgeQuery.refetch(),
        previewsQuery.refetch(),
        mediaQuery.refetch(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [
    badgeQuery,
    mediaQuery,
    predictionQuery,
    previewsQuery,
    show.id,
    utils,
  ]);
  const refreshControl = useThemedRefreshControl(refreshing, onRefresh);

  const expanded = headerIsExpanded(layout, active);
  const tabBar = (
    <ShowTabBar active={active} badges={badges} onSelect={setActive} hiddenTabs={hiddenTabs} />
  );
  const panel = (
    <>
      {active === 'overview' ? overviewPanel : null}
      {active === 'setlist' && !isTabHidden('setlist') ? setlistPanel : null}
      {active === 'media' ? mediaPanel : null}
      {active === 'notes' ? notesPanel : null}
    </>
  );
  const actionBar = (variant: 'bar' | 'inline') => (
    <ShowActionBar
      variant={variant}
      primary={primaryAction}
      onTickets={openTickets}
      onEdit={openEdit}
      bottomInset={insets.bottom}
    />
  );
  const onRootLayout = (e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    setMeasuredWidth((prev) => (prev === next ? prev : next));
  };

  // One Mark-ticketed sheet, outside the layout branch: a sheet inside each
  // branch remounted when the window crossed 900pt and dropped what the
  // user had typed. It's a Modal, so where it sits in the tree doesn't
  // change how it draws.
  const markTicketedSheet = (
    <MarkTicketedSheet
      open={markTicketedOpen}
      onClose={() => setMarkTicketedOpen(false)}
      showId={show.id}
      initialSeat={show.seat}
      initialPrice={show.pricePaid}
      initialTicketCount={show.ticketCount}
    />
  );

  if (layout === 'split') {
    return (
      <>
        <View
          testID="show-detail-layout-split"
          onLayout={onRootLayout}
          style={[styles.root, styles.splitRoot, { backgroundColor: colors.bg }]}
        >
          <ScrollView
            style={styles.ticketColumn}
            contentContainerStyle={[styles.ticketColumnContent, { paddingTop: insets.top + 16 }]}
            showsVerticalScrollIndicator={false}
          >
            <ShowTicketHeader show={show} isPast={isPast} onBack={onBack} onMore={onMore} shape="card" />
            {actionBar('inline')}
          </ScrollView>
          <View style={styles.splitMain}>
            <ContentColumn kind="list" style={[styles.splitColumn, { paddingTop: insets.top + 4 }]}>
              {tabBar}
            </ContentColumn>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.scroll}
              refreshControl={refreshControl}
            >
              <ContentColumn kind="list" style={styles.splitColumn}>
                {panel}
              </ContentColumn>
            </ScrollView>
          </View>
        </View>
        {markTicketedSheet}
      </>
    );
  }

  return (
    <>
      <View
        testID={layout === 'column' ? 'show-detail-layout-column' : 'show-detail-layout-stacked'}
        onLayout={onRootLayout}
        style={[styles.root, { backgroundColor: colors.bg }]}
      >
        {expanded ? null : (
          <ContentColumn kind="list">
            <ShowCollapsedHeader show={show} onBack={onBack} onMore={onMore} topInset={insets.top} />
          </ContentColumn>
        )}
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scroll}
          refreshControl={refreshControl}
          stickyHeaderIndices={expanded ? [1] : [0]}
        >
          {expanded ? (
            <ContentColumn kind="list">
              <ShowTicketHeader
                show={show}
                isPast={isPast}
                onBack={onBack}
                onMore={onMore}
                topInset={insets.top}
                shape="flush"
              />
            </ContentColumn>
          ) : null}
          <ContentColumn kind="list" style={{ backgroundColor: colors.bg }}>
            {tabBar}
          </ContentColumn>
          <ContentColumn kind="list">{panel}</ContentColumn>
        </ScrollView>
        {active === 'overview' ? <ContentColumn kind="list">{actionBar('bar')}</ContentColumn> : null}
      </View>
      {markTicketedSheet}
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  splitRoot: {
    flexDirection: 'row',
  },
  ticketColumn: {
    width: SHOW_DETAIL_TICKET_COLUMN,
    flexGrow: 0,
    flexShrink: 0,
  },
  ticketColumnContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 16,
  },
  splitMain: {
    flex: 1,
    minWidth: 0,
    paddingRight: 16,
  },
  splitColumn: {
    alignSelf: 'flex-start',
  },
  scroll: {
    paddingBottom: 48,
  },
  scheduleChange: { paddingHorizontal: 16, paddingBottom: 16 },
  scheduleRows: { paddingHorizontal: 16 },
  deleteRow: {
    paddingHorizontal: 16,
    paddingTop: 24,
    alignItems: 'flex-start',
  },
});
