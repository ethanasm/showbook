/**
 * Artist detail body, shared by the `/artists/[id]` route and the tablet
 * Artists split view's detail pane.
 *
 * Datebook layout, as on the venue page: hero (photo or kind-tint
 * banner, eyebrow, name, "3 shows, 2012 to 2022", then Follow, Spotify
 * and setlist.fm pills), Upcoming, Your shows and Tagged photos. One
 * column capped at 720 below 840pt of width, two columns from there.
 *
 * Data: `performers.detail`, `performers.upcomingAnnouncements`,
 * `performers.userShows` and `media.listForPerformer` via `useCachedQuery`.
 */

import React from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { AlertCircle, Check, Plus } from '@/lib/icons';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '../EmptyState';
import { QueryBoundary } from '../QueryBoundary';
import { useUpcomingSheet } from './useUpcomingSheet';
import { announcementStatusText } from '@/lib/sheet-headers';
import { useThemedRefreshControl } from '../PullToRefresh';
import { RowSkeleton } from '../skeletons';
import type { ShowCardShow } from '../ShowCard';
import { FollowLimitSheet } from '../alerts/FollowLimitSheet';
import { BackPill, CatalogSection, HeroImage, HeroPill } from './CatalogParts';
import { CatalogPhotoGrid, toCatalogPhoto, useMeasuredWidth } from './CatalogLayout';
import { CatalogShowList, useShowSheets } from './CatalogShowList';
import { UpcomingRow } from './UpcomingRow';
import { buildSetlistfmOpenPlan } from '@/lib/setlistfm-deep-link';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { announcementDayKey } from '@/lib/discover/day-sections';
import { localToday } from '@/lib/discover/upcoming';
import { isNonWatchableKind, playsAt } from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { appleMusicSearchUrl } from '@/lib/account-access';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { headlinerDisplayName } from '@/lib/show-display';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache/db';
import { useFeedback } from '@/lib/feedback';
import { askFollowLimit } from '@/lib/follow-limit';
import { isTerminal } from '@/lib/write-errors';
import { toUserMessage } from '@/lib/errors';
import { performerImageSource } from '@/lib/images';
import { WATCHED_IDS_CACHE_KEY, useToggleWatch, type WatchToggle } from '@/lib/discover-watch';
import {
  DETAIL_SIDE_COLUMN_WIDTH,
  DETAIL_SINGLE_COLUMN_MAX,
  artistSummary,
  detailColumns,
  detailEyebrow,
} from '@/lib/catalog-display';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type PerformerDetail = RouterOutput<UtilsClient['performers']['detail']['query']>;
type UserShow = RouterOutput<UtilsClient['performers']['userShows']['query']>[number];
type TaggedMedia = RouterOutput<UtilsClient['media']['listForPerformer']['query']>[number];
type UpcomingAnnouncement = RouterOutput<
  UtilsClient['performers']['upcomingAnnouncements']['query']
>[number];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOWS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function toShowCard(s: UserShow): ShowCardShow {
  let month = '—';
  let day = '—';
  let dow = '—';
  let year = '';
  if (s.date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.date);
    if (m) {
      const monthIdx = Number(m[2]) - 1;
      const d = new Date(Number(m[1]), monthIdx, Number(m[3]));
      month = MONTHS[monthIdx] ?? '—';
      day = String(Number(m[3]));
      dow = DOWS[d.getDay()] ?? '—';
      year = m[1];
    }
  }
  const headliner = headlinerDisplayName({
    kind: s.kind,
    productionName: s.productionName,
    performers: s.showPerformers.map((sp) => ({
      name: sp.performer.name,
      role: sp.role,
      sortOrder: sp.sortOrder,
    })),
    fallback: s.showPerformers[0]?.performer.name ?? 'Untitled show',
  });
  const kind: Kind = isNonWatchableKind(s.kind) ? 'concert' : (s.kind as Kind);
  return {
    id: s.id,
    kind,
    state: s.state as ShowState,
    headliner,
    venue: playsAt(s),
    city: s.venue.city,
    month,
    day,
    dow,
    year,
    date: s.date,
    seat: s.seat,
    price: s.pricePaid,
    ticketUrl: s.ticketUrl,
  };
}

export function ArtistDetailView({
  performerId,
  embedded = false,
}: {
  performerId: string;
  /** Inside the tablet split view: no back button, no top inset. */
  embedded?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const [width, onLayout] = useMeasuredWidth(0);
  const columns = detailColumns(width);

  const detailQuery = useCachedQuery<PerformerDetail>({
    queryKey: ['mobile', 'artist', performerId, 'detail'],
    queryFn: () => utils.client.performers.detail.query({ performerId }),
    enabled: Boolean(token) && performerId.length > 0,
  });

  const upcomingQuery = useCachedQuery<UpcomingAnnouncement[]>({
    queryKey: ['mobile', 'artist', performerId, 'upcoming'],
    queryFn: () =>
      utils.client.performers.upcomingAnnouncements.query({
        performerId,
        limit: 25,
      }),
    enabled: Boolean(token) && performerId.length > 0,
  });

  const showsKey = React.useMemo(
    () => ['mobile', 'artist', performerId, 'shows'] as const,
    [performerId],
  );
  const showsQuery = useCachedQuery<UserShow[]>({
    queryKey: [...showsKey],
    queryFn: () => utils.client.performers.userShows.query({ performerId }),
    enabled: Boolean(token) && performerId.length > 0,
  });

  const mediaQuery = useCachedQuery<TaggedMedia[]>({
    queryKey: ['mobile', 'artist', performerId, 'media'],
    queryFn: () => utils.client.media.listForPerformer.query({ performerId }),
    enabled: Boolean(token) && performerId.length > 0,
  });

  // Prime the shared watched-id cache for Discover. The upcoming list is
  // server-deduped, but the rows read the set for queued offline watches.
  const watchedQuery = useCachedQuery<readonly string[]>({
    queryKey: [...WATCHED_IDS_CACHE_KEY],
    queryFn: () => utils.client.discover.watchedAnnouncementIds.query(),
    enabled: Boolean(token),
  });
  // Online, a watched announcement drops out of the list on refetch. Offline
  // the watch is queued and only this optimistic set knows about it, so the
  // row's Watch button and sheet read it to show "watching" and toggle back
  // instead of queueing a second watch.
  const watchedIds = React.useMemo(
    () => new Set(watchedQuery.data ?? []),
    [watchedQuery.data],
  );

  const queryClient = useQueryClient();
  const onToggleWatch = useToggleWatch({
    onReconcile: () => {
      void utils.performers.detail.invalidate({ performerId });
      void utils.performers.userShows.invalidate({ performerId });
      void utils.performers.upcomingAnnouncements.invalidate({ performerId });
      void queryClient.invalidateQueries({
        queryKey: ['mobile', 'artist', performerId, 'upcoming'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['mobile', 'artist', performerId, 'shows'],
      });
    },
  });

  const goBack = (): void => (router.canGoBack() ? router.back() : router.replace('/artists'));

  // Sheet state lives here, above the one/two-column switch at 840pt, and
  // the sheets render outside it: rotating an iPad with a sheet open must
  // not remount (and so close) the sheet.
  const showSheets = useShowSheets(showsKey);
  const upcomingSheet = useUpcomingSheet<UpcomingAnnouncement>({
    onToggleWatch,
    isWatching: (a) => watchedIds.has(a.id),
    venueOf: (a) => ({ name: a.venue.name, city: a.venue.city }),
  });
  const shows = showsQuery.data ?? [];
  const upcoming = upcomingQuery.data ?? [];
  const refreshControl = useThemedRefreshControl(
    (detailQuery.isFetching ||
      upcomingQuery.isFetching ||
      showsQuery.isFetching ||
      mediaQuery.isFetching) &&
      !(
        detailQuery.isLoading &&
        upcomingQuery.isLoading &&
        showsQuery.isLoading &&
        mediaQuery.isLoading
      ),
    () =>
      Promise.all([
        detailQuery.refetch(),
        upcomingQuery.refetch(),
        showsQuery.refetch(),
        mediaQuery.refetch(),
      ]),
  );

  const stateChrome = embedded ? null : (
    <View style={[styles.stateBack, { paddingTop: insets.top + 8 }]}>
      <BackPill onPress={goBack} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} onLayout={onLayout}>
      <QueryBoundary
        query={detailQuery}
        loading={
          <View style={{ flex: 1 }}>
            {stateChrome}
            <View style={styles.center}>
              <ActivityIndicator color={colors.muted} />
            </View>
          </View>
        }
        error={(err, retry) => (
          <View style={{ flex: 1 }}>
            {stateChrome}
            <View style={styles.center}>
              <EmptyState
                icon={<AlertCircle size={40} color={colors.faint} strokeWidth={1.5} />}
                title="Couldn't load artist"
                subtitle={(err as { message?: string } | null)?.message ?? 'Try again in a moment.'}
                cta={{ label: 'Retry', onPress: retry }}
              />
            </View>
          </View>
        )}
      >
        {(performer) => {
          const upcomingSection = (
            <Upcoming
              items={upcoming}
              loading={upcomingQuery.isLoading}
              onOpenSheet={upcomingSheet.openSheet}
              canWatch={upcomingSheet.canWatch}
              onToggleWatch={onToggleWatch}
              watchedIds={watchedIds}
            />
          );
          const showsSection = (
            <CatalogSection title="Your shows" count={shows.length}>
              <CatalogShowList
                shows={shows.map(toShowCard)}
                loading={showsQuery.isLoading}
                emptyTitle="No shows yet"
                emptySubtitle="When you log a show with this artist on the lineup, it'll appear here."
                onOpenSheet={showSheets.openSheet}
              />
            </CatalogSection>
          );
          const photosSection = (
            <CatalogSection title="Tagged photos" count={mediaQuery.data?.length ?? 0}>
              <CatalogPhotoGrid
                items={(mediaQuery.data ?? []).map(toCatalogPhoto)}
                loading={mediaQuery.isLoading}
                emptyTitle="No tagged photos"
                emptySubtitle="Tag this artist in your show photos and they'll collect here."
              />
            </CatalogSection>
          );
          return (
            <>
              <FollowLimitSheet />
              <ScrollView
                contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}
                showsVerticalScrollIndicator={false}
                refreshControl={refreshControl}
                testID="artist-detail-scroll"
              >
                {columns === 1 ? (
                  <>
                    <Hero
                      performer={performer}
                      performerId={performerId}
                      layout="banner"
                      onBack={embedded ? undefined : goBack}
                      topInset={embedded ? 0 : insets.top}
                    />
                    <View style={styles.singleColumn}>
                      {upcomingSection}
                      {showsSection}
                      {photosSection}
                    </View>
                  </>
                ) : (
                  <View style={[styles.wide, { paddingTop: (embedded ? 0 : insets.top) + 16 }]}>
                    {embedded ? null : <BackPill onPress={goBack} />}
                    <Hero
                      performer={performer}
                      performerId={performerId}
                      layout="tile"
                      topInset={0}
                    />
                    <View style={styles.columns}>
                      <View style={styles.mainColumn}>
                        {upcomingSection}
                        {showsSection}
                      </View>
                      <View style={styles.sideColumn}>{photosSection}</View>
                    </View>
                  </View>
                )}
              </ScrollView>
              {showSheets.sheets}
              {upcomingSheet.sheet}
            </>
          );
        }}
      </QueryBoundary>
    </View>
  );
}

function Hero({
  performer,
  performerId,
  layout,
  onBack,
  topInset,
}: {
  performer: PerformerDetail;
  performerId: string;
  layout: 'banner' | 'tile';
  onBack?: () => void;
  topInset: number;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const source = performerImageSource({ id: performerId, imageUrl: performer.imageUrl }, token);
  const summary = artistSummary(performer);
  const banner = layout === 'banner';
  return (
    <View style={banner ? undefined : styles.heroWide}>
      <HeroImage
        uri={source?.uri}
        headers={source?.headers}
        name={performer.name}
        variant={layout}
        accessibilityLabel={`${performer.name} hero image`}
        credit={performer.photoCredit}
        // The photo route can find an artist's first photo as it serves it;
        // its credit comes with a fresh read.
        onLoaded={
          performer.imageUrl
            ? undefined
            : () =>
                void queryClient.invalidateQueries({
                  queryKey: ['mobile', 'artist', performerId, 'detail'],
                })
        }
      >
        {banner && onBack ? (
          <View style={[styles.bannerBack, { top: topInset + 8 }]}>
            <BackPill onPress={onBack} onBanner />
          </View>
        ) : null}
      </HeroImage>
      <View style={[styles.heroBody, banner && styles.heroBodyBanner]}>
        <Text style={[styles.eyebrow, { color: colors.muted }]}>
          {detailEyebrow('artist', performer.isFollowed)}
        </Text>
        <Text
          accessibilityRole="header"
          style={[banner ? styles.title : styles.titleWide, { color: colors.ink }]}
          numberOfLines={3}
        >
          {performer.name}
        </Text>
        {summary ? <Text style={[styles.summary, { color: colors.muted }]}>{summary}</Text> : null}
        <View style={styles.actions}>
          <FollowArtistButton performerId={performerId} isFollowed={performer.isFollowed} />
          <OpenInSpotifyButton
            spotifyArtistId={performer.spotifyArtistId}
            performerName={performer.name}
          />
          <OpenInAppleMusicButton performerName={performer.name} />
          <OpenInSetlistfmButton performerName={performer.name} />
        </View>
      </View>
    </View>
  );
}

function OpenInSpotifyButton({
  spotifyArtistId,
  performerName,
}: {
  spotifyArtistId: string | null;
  performerName: string;
}): React.JSX.Element | null {
  const { connection } = useSpotifyConnection();
  if (!spotifyArtistId) return null;
  if (connection.status !== 'connected') return null;

  const open = async (): Promise<void> => {
    const nativeUrl = `spotify://artist/${spotifyArtistId}`;
    const webUrl = `https://open.spotify.com/artist/${spotifyArtistId}`;
    // Try the native scheme first, fall back when the Spotify app isn't
    // installed; the openURL rejection is the signal.
    try {
      await Linking.openURL(nativeUrl);
      return;
    } catch {
      // Spotify app not installed — fall through to the web URL.
    }
    try {
      await WebBrowser.openBrowserAsync(webUrl);
    } catch {
      await Linking.openURL(webUrl);
    }
  };

  return (
    <HeroPill
      label="Spotify"
      tone="soft"
      onPress={() => {
        void open();
      }}
      accessibilityLabel={`Open ${performerName} on Spotify`}
      testID="artist-open-in-spotify"
    />
  );
}

function OpenInAppleMusicButton({
  performerName,
}: {
  performerName: string;
}): React.JSX.Element | null {
  const access = useAccountAccess();
  if (!access.appleMusic) return null;
  return (
    <HeroPill
      label="Apple Music"
      tone="soft"
      // Opens the Apple Music app where it is installed.
      onPress={() => {
        void Linking.openURL(appleMusicSearchUrl(performerName));
      }}
      accessibilityLabel={`Find ${performerName} on Apple Music`}
      testID="artist-open-in-apple-music"
    />
  );
}

function OpenInSetlistfmButton({
  performerName,
}: {
  performerName: string;
}): React.JSX.Element | null {
  const plan = React.useMemo(() => buildSetlistfmOpenPlan(performerName), [performerName]);
  if (!plan) return null;
  const open = async (): Promise<void> => {
    // setlist.fm has no native URL scheme: in-app browser, then Linking.
    try {
      await WebBrowser.openBrowserAsync(plan.url);
    } catch {
      await Linking.openURL(plan.url);
    }
  };
  return (
    <HeroPill
      label="setlist.fm"
      tone="soft"
      onPress={() => {
        void open();
      }}
      accessibilityLabel={`Open ${performerName} on setlist.fm`}
      testID="artist-open-in-setlistfm"
    />
  );
}

function FollowArtistButton({
  performerId,
  isFollowed,
}: {
  performerId: string;
  isFollowed: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const [pending, setPending] = React.useState(false);

  const toggle = React.useCallback(async () => {
    if (pending) return;
    setPending(true);
    const wasFollowed = isFollowed;
    type DetailCache = { isFollowed?: boolean } | undefined;
    type FollowedCache = { id: string }[] | undefined;
    type ListCache = { id: string; isFollowed?: boolean }[] | undefined;
    const detailKey = ['mobile', 'artist', performerId, 'detail'];
    const followedKey = ['mobile', 'artists', 'followed'];
    const listKey = ['mobile', 'artists', 'list'];
    try {
      await runOptimisticMutation({
        mutation: wasFollowed ? 'performers.unfollow' : 'performers.follow',
        input: { performerId },
        outbox: getCacheOutbox(),
        call: (input) =>
          wasFollowed
            ? utils.client.performers.unfollow.mutate(input)
            : utils.client.performers.follow.mutate(input),
        optimistic: {
          snapshot: () => ({
            detail: queryClient.getQueryData<DetailCache>(detailKey),
            followed: queryClient.getQueryData<FollowedCache>(followedKey),
            list: queryClient.getQueryData<ListCache>(listKey),
          }),
          apply: () => {
            queryClient.setQueryData<DetailCache>(detailKey, (prev) =>
              prev ? { ...prev, isFollowed: !wasFollowed } : prev,
            );
            queryClient.setQueryData<FollowedCache>(followedKey, (prev) => {
              const list = prev ?? [];
              if (wasFollowed) return list.filter((p) => p.id !== performerId);
              if (list.some((p) => p.id === performerId)) return list;
              return [...list, { id: performerId }];
            });
            queryClient.setQueryData<ListCache>(listKey, (prev) =>
              prev?.map((p) => (p.id === performerId ? { ...p, isFollowed: !wasFollowed } : p)),
            );
          },
          rollback: (snap) => {
            queryClient.setQueryData(detailKey, snap.detail);
            queryClient.setQueryData(followedKey, snap.followed);
            queryClient.setQueryData(listKey, snap.list);
          },
        },
        reconcile: () => {
          void utils.performers.detail.invalidate({ performerId });
          void utils.performers.followed.invalidate();
          void utils.performers.list.invalidate();
        },
      });
    } catch (err) {
      const asked = await askFollowLimit(err, (replacing) =>
        utils.client.performers.follow.mutate({ performerId, replacing }),
      );
      if (asked !== null) return;
      if (isTerminal(err)) {
        showToast({ kind: 'error', text: toUserMessage(err, `Couldn't ${wasFollowed ? 'unfollow' : 'follow'}. Try again.`) });
        return;
      }
      // The outbox has it, and sends it when there is a connection.
      showToast({
        kind: 'info',
        text: wasFollowed
          ? "We'll unfollow when you're back online."
          : "We'll follow when you're back online.",
      });
    } finally {
      setPending(false);
    }
  }, [pending, isFollowed, performerId, utils, queryClient, showToast]);

  return (
    <HeroPill
      label={isFollowed ? 'Following' : 'Follow'}
      tone={isFollowed ? 'ink' : 'accent'}
      icon={
        isFollowed ? (
          <Check size={18} color={colors.bg} strokeWidth={2.4} />
        ) : (
          <Plus size={18} color={colors.accentText} strokeWidth={2.4} />
        )
      }
      onPress={() => {
        void toggle();
      }}
      accessibilityLabel={isFollowed ? 'Unfollow artist' : 'Follow artist'}
      testID="artist-follow-button"
      disabled={pending}
    />
  );
}

function Upcoming({
  items,
  loading,
  onOpenSheet,
  canWatch,
  onToggleWatch,
  watchedIds,
}: {
  items: UpcomingAnnouncement[];
  loading: boolean;
  /** Opens the row's action sheet (from `useUpcomingSheet`). */
  onOpenSheet: (item: UpcomingAnnouncement) => void;
  /** The sheet's Watch rule (from `useUpcomingSheet`), so both agree. */
  canWatch: (item: UpcomingAnnouncement) => boolean;
  onToggleWatch: WatchToggle;
  /** Announcement ids the user watches (optimistic, so offline taps show). */
  watchedIds: ReadonlySet<string>;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  return (
    <CatalogSection title="Upcoming" count={items.length}>
      {loading && items.length === 0 ? (
        <RowSkeleton />
      ) : items.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.surface }]}>
          <EmptyState
            title="No upcoming shows"
            subtitle="New dates for this artist will appear here as they're announced."
          />
        </View>
      ) : (
        <View>
          {items.map((a, i) => {
            const title = a.productionName ?? a.headliner;
            // Live (ephemeral) TM rows have no persisted venue, so the name
            // stays plain text; stored rows link to venue detail.
            const venueId = a.venue.id;
            return (
              <UpcomingRow
                key={a.id}
                id={a.id}
                first={i === 0}
                date={announcementDayKey(a, localToday())}
                kind={a.kind as Kind}
                title={title}
                venueLink={
                  a.venue.name
                    ? venueId
                      ? {
                          label: a.venue.name,
                          onPress: () => router.push(`/venues/${venueId}`),
                          accessibilityLabel: `${a.venue.name} — open venue`,
                          testID: `artist-upcoming-venue-${a.id}`,
                        }
                      : { label: a.venue.name }
                    : undefined
                }
                venueSuffix={a.venue.city ? `, ${a.venue.city}` : undefined}
                testIDPrefix="artist"
                onOpenSheet={() => {
                  void hapticSelection();
                  onOpenSheet(a);
                }}
                status={announcementStatusText(a)}
                place={{ name: a.venue.name, city: a.venue.city }}
                watch={
                  !canWatch(a)
                    ? undefined
                    : {
                        isWatching: watchedIds.has(a.id),
                        onToggle: () => void onToggleWatch(a.id, watchedIds.has(a.id)),
                      }
                }
              />
            );
          })}
        </View>
      )}
    </CatalogSection>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateBack: {
    paddingHorizontal: 16,
  },
  bannerBack: {
    position: 'absolute',
    left: 16,
  },
  singleColumn: {
    width: '100%',
    maxWidth: DETAIL_SINGLE_COLUMN_MAX,
    alignSelf: 'center',
    paddingHorizontal: 16,
    gap: 28,
    paddingTop: 8,
  },
  wide: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 32,
    gap: 20,
  },
  heroWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 28,
  },
  heroBody: {
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  heroBodyBanner: {
    width: '100%',
    maxWidth: DETAIL_SINGLE_COLUMN_MAX,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 20,
  },
  eyebrow: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  title: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
  titleWide: {
    ...TYPE_RAMP.heroTitle,
    letterSpacing: TYPE_RAMP.heroTitle.fontSize * -0.035,
  },
  summary: {
    ...TYPE_RAMP.bodySmall,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 32,
    marginTop: 8,
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
    gap: 28,
  },
  sideColumn: {
    width: DETAIL_SIDE_COLUMN_WIDTH,
    gap: 28,
  },
  emptyCard: {
    borderRadius: RADII.lg,
    paddingVertical: 8,
  },
});
