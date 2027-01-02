/**
 * ShowDetailTabsView (mobile): one show, as its ticket and four tabs.
 *
 *  - The ticket (`ShowHero`) heads every tab and changes with the show's life:
 *    yellow before its day, a wide photo on the day, neutral afterwards.
 *  - One thing to do next sits on the ticket's stub. The rest is behind the
 *    three dots ("Show options").
 *  - Layout follows the width the view is given (`showDetailLayout`), so the
 *    Shows split-view pane picks the right one.
 *  - One tRPC fetch per data dependency (prediction, hype gate, badges,
 *    previews) so the tabs share data and don't double-fetch.
 */

import React from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { newsRoute } from '@/lib/email-forwarding';
import { hapticSelection } from '@/lib/haptics';
import { useFeedback } from '@/lib/feedback';

import { useTheme } from '@/lib/theme';
import { SHOW_DETAIL_SPLIT_MAX, showDetailLayout } from '@/lib/show-detail-layout';
import { trpc } from '@/lib/trpc';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { CACHE_DEFAULTS, savedCopy } from '@/lib/cache';
import { useQueryClient } from '@tanstack/react-query';
import { saveOrQueue } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache/db';
import { useOfflineSync, type PendingWrite } from '@/lib/network';
import { useAuth } from '@/lib/auth';
import { showCoverImageSource } from '@/lib/images';
import { ArrowLeft, MoreHorizontal, RefreshCw, WifiOff } from '@/lib/icons';
import { useSelectedShow } from '../SplitViewLayout';
import { ShowActionSheet } from '../ShowActionSheet';
import { AttendanceSheet, withAttendance, EntrySheet, PlanSheet, ShowHero, type HeroAction, type ShowEvening } from '../show-page';
import { useMarkWent } from '@/lib/useMarkWent';
import { useThemedRefreshControl } from '../PullToRefresh';
import { ShowTabBar } from './ShowTabBar';
import { MarkTicketedSheet } from '../MarkTicketedSheet';
import { OverviewTab, type OverviewLineupEntry } from './OverviewTab';
import { SetlistTab, type ActualSong, type AnyPrediction } from './SetlistTab';
import {
  FestivalSetlistTab,
  type FestivalLineupSetlistEntry,
} from './FestivalSetlistTab';
import { MediaTab } from './MediaTab';
import { NotesTab } from './NotesTab';
import { useShowSchedule } from '../schedule';
import { MediaGrid, type MediaGridItem } from '../MediaGrid';
import { ContentColumn } from '../design-system/ContentColumn';
import { parseShowTab, type ShowTabKey } from '@/lib/setlist-intel';
import {
  buildActualSongsFromSetlist,
  buildFestivalLineupEntries,
  getHeadliner,
  getHeadlinerId,
  hasProductionLabel,
  isProductionShow,
  pickHeadliner,
  presenterOf,
  SHOW_STATE_ACTIONS,
  showDayArrived,
  showNight,
  savedCopyLine,
  countsAsSeen,
  withPlan,
  type Attendance,
  type AttendanceChoice,
  type PlanInput,
  runRange,
} from '@showbook/shared';
import { useNow, type CopyState } from '@showbook/shared/hooks';
import { noteWithWaiting, waitingFor } from '@/lib/cache/waiting';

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
  /** Numeric strings tolerated: older cached payloads may hold them. */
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
  attendance?: Attendance | null;
  memoryIds?: string[];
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
  /** The stage, when that isn't the venue itself. */
  place?: ShowEvening['place'];
  clock?: ShowEvening['clock'];
  schedule?: 'postponed' | 'cancelled' | null;
  plan?: ShowEvening['plan'];
  listing?: ShowEvening['listing'];
  venueInfo?: ShowEvening['venueInfo'];
  news?: ShowEvening['news'];
  takesVenueEmail?: boolean;
}

export interface ShowDetailTabsViewProps {
  show: ShowDetail;
  /** Optional initial tab override (deep link). */
  initialTab?: ShowTabKey;
  /** When this copy of the show was last right, for the offline strip. */
  savedAt?: number;
  /** Whether it may be out of date (`useCatchUp`). */
  copy?: CopyState;
  /** Left out in the Shows tab's split view, which has nothing to go back to. */
  onBack?: () => void;
}

/** The show, and its note, with the changes that are still waiting to sync, each on top of the last as the server will take them. */
function withWaiting(saved: ShowDetail, entries: readonly PendingWrite[]): { show: ShowDetail; notes: ShowDetail['notes'] } {
  const waiting = waitingFor(saved.id, entries);
  const planned = waiting
    .filter((w) => w.mutation === 'shows.setPlan')
    .reduce((was, w) => withPlan(was, planOf(w.payload), w.createdAt), saved);
  const seen = waiting.filter((w) => w.mutation === 'shows.setAttendance').at(-1);
  return {
    show: seen
      ? { ...planned, ...withAttendance((seen.payload as { attendance: AttendanceChoice }).attendance) }
      : planned,
    notes: noteWithWaiting(saved, waiting),
  };
}

export function ShowDetailTabsView({
  show: saved,
  initialTab,
  savedAt,
  copy = 'current',
  onBack,
}: ShowDetailTabsViewProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const { token } = useAuth();
  const StripIcon = copy === 'offline' ? WifiOff : RefreshCw;
  const { setShowId } = useSelectedShow();
  const now = useNow();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  // Until the first onLayout, assume the view spans the window.
  const [measuredWidth, setMeasuredWidth] = React.useState<number | null>(null);
  const layout = showDetailLayout(measuredWidth ?? windowWidth);
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  // A change still waiting to sync wins over the server's copy, which a
  // refetch may have put back on screen.
  const { entries } = useOfflineSync();
  const { show, notes } = React.useMemo(() => withWaiting(saved, entries), [saved, entries]);

  const schedule = useShowSchedule(saved.id)?.status ?? show.schedule;
  const night = showNight({ ...show, schedule }, now);
  const undated = trpc.sales.undated.useQuery({ showId: show.id }, { enabled: !show.date }).data;
  // Over by its venue's clock, without waiting for the nightly job. Uploads
  // open earlier, all day from the first day.
  const isPast = night.phase === 'past';
  const dayArrived = showDayArrived(show, now);
  const canUploadMedia = isPast || dayArrived;
  const isFestival = show.kind === 'festival';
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
  const [open, setOpen] = React.useState<'menu' | 'plan' | 'ticket' | 'attendance' | 'entry' | null>(null);
  // iOS can't show a second sheet until the first has gone.
  const next = React.useRef<'plan' | 'ticket' | null>(null);
  const close = () => setOpen(null);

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
  // Nothing was heard at a show they weren't at.
  const hypePlaylistEnabled = (access.spotify || access.appleMusic) && (!isPast || countsAsSeen(show));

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

  // ──────────────────────────── Mutations ────────────────────────────
  // setNotes runs through the offline outbox so a typed note survives
  // airplane-mode / app-kill. The optimistic patch updates the cached
  // `shows.detail`, so the textarea shows the new value at once.
  const saveNotes = React.useCallback(
    async (next: string) => {
      const detailKey = [
        ['shows', 'detail'],
        { input: { showId: show.id }, type: 'query' },
      ];
      const saved = savedCopy<{ notes?: string | null }>(queryClient, detailKey);
      return saveOrQueue({
        mutation: 'shows.setNotes',
        input: { showId: show.id, notes: next },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setNotes.mutate(input),
        optimistic: {
          snapshot: saved.snapshot,
          apply: (input) => {
            // A refetch that is already running would bring back the older note.
            void queryClient.cancelQueries({ queryKey: detailKey });
            saved.change((prev) => (prev ? { ...prev, notes: input.notes } : prev));
          },
          rollback: saved.rollback,
        },
        reconcile: () => {
          void utils.shows.detail.invalidate({ showId: show.id });
        },
      });
    },
    [queryClient, show.id, utils],
  );
  // ──────────────────────────── Panels ────────────────────────────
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

  const firstPhoto = React.useMemo(() => {
    const urls = (mediaQuery.data?.find((dto) => dto.mediaType === 'photo')?.urls ?? {}) as Record<string, string>;
    return urls.large ?? urls.card ?? urls.source ?? Object.values(urls)[0] ?? null;
  }, [mediaQuery.data]);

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

  const isProduction = isProductionShow(show);
  const headlinerId = getHeadlinerId(show);
  const openHeadliner = !isProduction && !isFestival && headlinerId ? () => router.push(`/artists/${headlinerId}`) : undefined;
  const openVenue = () => router.push(`/venues/${show.venue.id}`);
  const isMusicKind = show.kind === 'concert' || isFestival;
  const went = show.state === 'ticketed' && dayArrived && night.phase !== 'postponed' ? () => void markWent(show.id) : undefined;

  const openTickets = () => {
    void hapticSelection();
    Linking.openURL(show.ticketUrl!).catch(() => showToast({ kind: 'error', text: "Couldn't open the ticket page." }));
  };

  // The one thing to do next, on the ticket's stub.
  const action: HeroAction | null =
    night.phase === 'wrap' && went
      ? { label: SHOW_STATE_ACTIONS.past, onPress: went, testID: 'show-detail-went' }
      : show.state !== 'ticketed' || night.look === 'archive'
        ? null
        : show.ticketUrl
          ? {
              label: 'Open tickets',
              external: true,
              testID: 'action-open-tickets',
              onPress: openTickets,
            }
          : !show.seat
            ? { label: 'Add ticket details', testID: 'action-add-ticket-details', onPress: () => setOpen('ticket') }
            : null;

  const photo = React.useMemo(() => {
    if (hasProductionLabel(show)) return showCoverImageSource(show, token);
    const uri = pickHeadliner(show)?.performer.imageUrl ?? show.coverImageUrl;
    return uri ? { uri } : null;
  }, [show, token]);

  const overviewPanel = (
    <OverviewTab
      show={show}
      night={night}
      now={now}
      note={(notes ?? '').trim()}
      lineup={lineupEntries.length === 1 && openHeadliner ? [] : lineupEntries}
      songs={isMusicKind ? actualSongs.map((song) => song.title) : []}
      twoColumns={layout === 'split'}
      onOpenTab={setActive}
      onOpenPerformer={(id) => router.push(`/artists/${id}`)}
      onOpenVenue={openVenue}
      onOpenNews={(id) => router.push(newsRoute(id))}
      photo={firstPhoto}
      onEditAttendance={() => setOpen('attendance')}
      onAddMemory={() => router.push(`/show/${show.id}/memory`)}
      onEditTicket={() => setOpen('ticket')}
      onEditPlan={() => setOpen('plan')}
      onAddVenueEmail={() => router.push('/integrations/email')}
      onPrepare={() => setOpen('entry')}
    />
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
      onMap={!show.place}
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

  const panel = (
    <>
      {active === 'overview' ? overviewPanel : null}
      {active === 'setlist' && !isTabHidden('setlist') ? setlistPanel : null}
      {active === 'media' ? mediaPanel : null}
      {active === 'notes' ? notesPanel : null}
    </>
  );
  const onRootLayout = (e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    setMeasuredWidth((prev) => (prev === next ? prev : next));
  };

  // Overview's two columns use the whole width; every other tab is a column.
  const wide = layout === 'split' ? styles.wide : null;
  const isIt = { onClose: close, showId: show.id };
  return (
    <>
      <View
        testID={`show-detail-layout-${layout}`}
        onLayout={onRootLayout}
        style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top }]}
      >
        <ContentColumn kind="list" style={[styles.top, wide]} testID="show-top">
          {onBack ? (
            <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
              <ArrowLeft size={18} color={colors.muted} strokeWidth={2} />
              <Text style={[styles.backText, { color: colors.muted }]}>Back</Text>
            </Pressable>
          ) : (
            <View />
          )}
          <Pressable
            onPress={() => setOpen('menu')}
            accessibilityRole="button"
            accessibilityLabel="Show options"
            testID="show-detail-more"
            style={styles.more}
          >
            <MoreHorizontal size={20} color={colors.ink} strokeWidth={2.4} />
          </Pressable>
        </ContentColumn>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 48 + insets.bottom }}
          refreshControl={refreshControl}
          stickyHeaderIndices={[1]}
          keyboardShouldPersistTaps="handled"
        >
          <ContentColumn kind="list" style={[styles.head, wide]} testID="show-tabs-header">
            {copy === 'current' ? null : (
              <View testID="offline-strip" accessibilityRole="alert" style={[styles.strip, { backgroundColor: colors.accentFaded }]}>
                <StripIcon size={18} color={colors.accentStrong} strokeWidth={2} />
                <View style={styles.stripText}>
                  <Text style={[styles.stripTitle, { color: colors.accentStrong }]}>
                    {savedCopyLine(savedAt, copy, show, now)}
                  </Text>
                </View>
              </View>
            )}
            <ShowHero
              show={show}
              night={night}
              title={headlinerName}
              onTitle={openHeadliner}
              onVenue={openVenue}
              run={undated && runRange(undated.runStart, undated.runEnd)}
              photo={photo}
              offline={copy === 'offline'}
              action={action}
            />
          </ContentColumn>
          <ContentColumn kind="list" style={[styles.tabs, wide, { backgroundColor: colors.bg }]} testID="show-tabs">
            <ShowTabBar active={active} onSelect={setActive} hiddenTabs={hiddenTabs} />
          </ContentColumn>
          <ContentColumn kind="list" style={active === 'overview' ? wide : null}>
            {panel}
          </ContentColumn>
        </ScrollView>
      </View>
      <ShowActionSheet
        {...isIt}
        open={open === 'menu'}
        onClosed={() => {
          if (next.current) setOpen(next.current);
          next.current = null;
        }}
        state={isPast ? 'past' : show.state}
        date={show.date}
        // A seller can be wrong about a cancellation, so that can still be taken back.
        ticketStatus={isPast && show.ticketStatus !== 'cancelled' ? undefined : (show.ticketStatus ?? null)}
        popAfterDelete={Boolean(onBack)}
        onDeleted={onBack ? undefined : () => setShowId(null)}
        onMarkTicketed={() => {
          next.current = 'ticket';
        }}
        page={{
          venue: { name: show.venue.name, presents: presenterOf(show) !== null, onPress: openVenue },
          artist: openHeadliner ? { name: headlinerName, onPress: openHeadliner } : null,
          onNote: () => setActive('notes'),
          onWent: went,
          onPlan:
            show.date && !isPast
              ? () => {
                  next.current = 'plan';
                }
              : undefined,
        }}
      />
      <AttendanceSheet open={open === 'attendance'} onClose={close} show={show} />
      <EntrySheet open={open === 'entry'} onClose={close} onOpenTickets={show.ticketUrl ? openTickets : undefined} />
      <PlanSheet open={open === 'plan'} onClose={close} show={show} />
      <MarkTicketedSheet
        {...isIt}
        open={open === 'ticket'}
        held={show.state === 'ticketed'}
        initialSeat={show.seat}
        initialPrice={show.pricePaid}
        initialTicketCount={show.ticketCount}
      />
    </>
  );
}

function planOf(payload: unknown): PlanInput {
  const { showId: _show, ...plan } = payload as PlanInput & { showId: string };
  return plan;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  wide: { maxWidth: SHOW_DETAIL_SPLIT_MAX },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, minHeight: 52 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, minWidth: 44, paddingHorizontal: 6 },
  backText: { fontFamily: 'Figtree 500', fontSize: 16, lineHeight: 21 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  head: { paddingHorizontal: 16, gap: 12 },
  tabs: { paddingHorizontal: 16 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 15, paddingVertical: 13, borderRadius: 15 },
  stripText: { flex: 1, minWidth: 0 },
  stripTitle: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 20 },
});
