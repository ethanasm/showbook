/**
 * Venue detail body, shared by the `/venues/[id]` route and the tablet
 * Venues split view's detail pane.
 *
 * Datebook layout: hero (photo or kind-tint banner, eyebrow, title with a
 * Rename pill, location, counts, Follow and Google Maps pills), then
 * Upcoming, Your shows and Photos. One column, capped at 720, below 840pt
 * of width; from there a two-column page with a square hero tile, the
 * lists in the main column and the photos in a 340pt side column. The
 * admin location edit is a footer link.
 *
 * Data: `venues.detail`, `venues.upcomingAnnouncements`, `venues.userShows`
 * and `media.listForVenue`, all through `useCachedQuery`.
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
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { AlertCircle, Check, MapPin, Map as MapIcon, Pencil, Plus } from '@/lib/icons';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '../EmptyState';
import { QueryBoundary } from '../QueryBoundary';
import { RenameVenueSheet } from '../RenameVenueSheet';
import { EditVenueLocationSheet } from '../EditVenueLocationSheet';
import { useUpcomingSheet } from './useUpcomingSheet';
import { announcementStatusText } from '@/lib/sheet-headers';
import { useThemedRefreshControl } from '../PullToRefresh';
import { RowSkeleton } from '../skeletons';
import type { ShowCardShow } from '../ShowCard';
import { FollowLimitSheet } from '../alerts/FollowLimitSheet';
import { VenueCoverageCard, VenueCoverageRows, type Coverage } from '../alerts/VenueCoverage';
import { BackPill, CatalogSection, HeroImage, HeroPill, TitlePill } from './CatalogParts';
import { CatalogPhotoGrid, toCatalogPhoto, useMeasuredWidth } from './CatalogLayout';
import { CatalogShowList, useShowSheets } from './CatalogShowList';
import { UpcomingRow } from './UpcomingRow';
import { buildGoogleMapsOpenPlan } from '@/lib/google-maps-deep-link';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection, hapticImpactMedium } from '@/lib/haptics';
import { announcementDayKey } from '@/lib/discover/day-sections';
import { localToday } from '@/lib/discover/upcoming';
import { isNonWatchableKind, formatVenueLocation, getHeadliner } from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache/db';
import { useFeedback } from '@/lib/feedback';
import { askFollowLimit } from '@/lib/follow-limit';
import { isTerminal } from '@/lib/write-errors';
import { toUserMessage } from '@/lib/errors';
import { WATCHED_IDS_CACHE_KEY, useToggleWatch } from '@/lib/discover-watch';
import { venueImageSource } from '@/lib/images';
import {
  DETAIL_SIDE_COLUMN_WIDTH,
  DETAIL_SINGLE_COLUMN_MAX,
  detailColumns,
  detailEyebrow,
  upcomingSubtitle,
  venueSummary,
} from '@/lib/catalog-display';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type VenueDetail = RouterOutput<UtilsClient['venues']['detail']['query']>;
type UpcomingAnnouncement = RouterOutput<
  UtilsClient['venues']['upcomingAnnouncements']['query']
>[number];
type VenueShow = RouterOutput<UtilsClient['venues']['userShows']['query']>[number];
type VenueMedia = RouterOutput<UtilsClient['media']['listForVenue']['query']>[number];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOWS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function parseDate(iso: string): {
  month: string;
  day: string;
  dow: string;
  year: string;
} {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return { month: '—', day: '—', dow: '—', year: '' };
  const y = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const d = Number(m[3]);
  const dt = new Date(y, monthIdx, d);
  return {
    month: MONTHS[monthIdx] ?? '—',
    day: String(d),
    dow: DOWS[dt.getDay()] ?? '—',
    year: String(y),
  };
}

function toShowCard(s: VenueShow, venueName: string, venueCity: string | null): ShowCardShow {
  const date = s.date ? parseDate(s.date) : { month: '—', day: '—', dow: '—', year: '' };
  // Festivals / theatre runs with a productionName show that name as the
  // title — never a lineup member's name. getHeadliner enforces the
  // production-label precedence; only fall back to 'Untitled show' when
  // there's neither a production name nor any performer.
  const resolved = getHeadliner(s);
  const headliner = resolved === 'Unknown Artist' ? 'Untitled show' : resolved;
  const kind: Kind = isNonWatchableKind(s.kind) ? 'concert' : (s.kind as Kind);
  return {
    id: s.id,
    kind,
    state: s.state as ShowState,
    headliner,
    venue: venueName,
    city: venueCity,
    month: date.month,
    day: date.day,
    dow: date.dow,
    year: date.year,
    date: s.date,
    seat: s.seat,
    price: s.pricePaid,
    ticketUrl: s.ticketUrl,
  };
}

export function VenueDetailView({
  venueId,
  embedded = false,
}: {
  venueId: string;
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

  const detailQuery = useCachedQuery<VenueDetail>({
    queryKey: ['mobile', 'venue', venueId, 'detail'],
    queryFn: () => utils.client.venues.detail.query({ venueId }),
    enabled: Boolean(token) && venueId.length > 0,
  });

  // Null while the new screens are off; then the page is as it was.
  const coverageQuery = useCachedQuery<Coverage>({
    queryKey: ['mobile', 'venue', venueId, 'coverage'],
    queryFn: () => utils.client.venues.coverage.query({ venueId }),
    enabled: Boolean(token) && venueId.length > 0,
  });
  const coverage = coverageQuery.data ?? null;
  const follow = useVenueFollow(venueId, detailQuery.data?.isFollowed ?? false);

  const upcomingQuery = useCachedQuery<UpcomingAnnouncement[]>({
    queryKey: ['mobile', 'venue', venueId, 'upcoming'],
    queryFn: () => utils.client.venues.upcomingAnnouncements.query({ venueId, limit: 25 }),
    enabled: Boolean(token) && venueId.length > 0,
  });

  const showsKey = React.useMemo(() => ['mobile', 'venue', venueId, 'shows'] as const, [venueId]);
  const showsQuery = useCachedQuery<VenueShow[]>({
    queryKey: [...showsKey],
    queryFn: () => utils.client.venues.userShows.query({ venueId }),
    enabled: Boolean(token) && venueId.length > 0,
  });

  const mediaQuery = useCachedQuery<VenueMedia[]>({
    queryKey: ['mobile', 'venue', venueId, 'media'],
    queryFn: () => utils.client.media.listForVenue.query({ venueId }),
    enabled: Boolean(token) && venueId.length > 0,
  });

  // The server dedup in `venues.upcomingAnnouncements` already drops
  // announcements the user owns. This primes the watched-id cache for
  // Discover, and the rows read it for queued offline watches.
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
      void utils.venues.detail.invalidate({ venueId });
      void utils.venues.userShows.invalidate({ venueId });
      void utils.venues.upcomingAnnouncements.invalidate({ venueId });
      // useCachedQuery uses mobile-specific keys that don't match the tRPC
      // invalidation namespace — refetch them explicitly so Your shows
      // picks up the newly-created watching row without a pull-to-refresh.
      void queryClient.invalidateQueries({
        queryKey: ['mobile', 'venue', venueId, 'detail'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['mobile', 'venue', venueId, 'upcoming'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['mobile', 'venue', venueId, 'shows'],
      });
    },
  });

  const goBack = (): void => (router.canGoBack() ? router.back() : router.replace('/venues'));

  // Sheet state lives here, above the one/two-column switch at 840pt, and
  // the sheets render outside it: rotating an iPad with a sheet open must
  // not remount (and so close) the sheet.
  const amIAdmin = useAmIAdmin();
  const [renameOpen, setRenameOpen] = React.useState(false);
  const showSheets = useShowSheets(showsKey);
  const upcomingSheet = useUpcomingSheet<UpcomingAnnouncement>({
    onToggleWatch,
    isWatching: (a) => watchedIds.has(a.id),
    venueOf: () => ({ name: detailQuery.data?.name, city: detailQuery.data?.city }),
  });

  const upcoming = React.useMemo(() => upcomingQuery.data ?? [], [upcomingQuery.data]);
  const shows = React.useMemo(() => showsQuery.data ?? [], [showsQuery.data]);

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
        coverageQuery.refetch(),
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
                title="Couldn't load venue"
                subtitle={(err as { message?: string } | null)?.message ?? 'Try again in a moment.'}
                cta={{ label: 'Retry', onPress: retry }}
              />
            </View>
          </View>
        )}
      >
        {(venue) => {
          const sections = {
            coverage: coverage ? (
              <VenueCoverageCard venue={venue} coverage={coverage} pending={follow.pending} onToggleFollow={follow.toggle} onMakeActive={follow.follow} />
            ) : null,
            ways: coverage ? (
              <VenueCoverageRows venue={venue} coverage={coverage} onSuggested={() => coverageQuery.refetch()} />
            ) : null,
            upcoming: (
              <Upcoming
                items={upcoming}
                loading={upcomingQuery.isLoading}
                onOpenSheet={upcomingSheet.openSheet}
                canWatch={upcomingSheet.canWatch}
                onToggleWatch={upcomingSheet.toggleWatch}
                watchedIds={watchedIds}
                venue={{ name: venue.name, city: venue.city }}
              />
            ),
            shows: (
              <CatalogSection title="Your shows" count={shows.length}>
                <CatalogShowList
                  shows={shows.map((s) => toShowCard(s, venue.name, venue.city))}
                  loading={showsQuery.isLoading}
                  emptyTitle="Haven't been here yet"
                  emptySubtitle="Log a show at this venue and it'll appear here."
                  onOpenSheet={showSheets.openSheet}
                />
              </CatalogSection>
            ),
            photos: (
              <CatalogSection title="Photos" count={mediaQuery.data?.length ?? 0}>
                <CatalogPhotoGrid
                  items={(mediaQuery.data ?? []).map(toCatalogPhoto)}
                  loading={mediaQuery.isLoading}
                  emptyTitle="No photos yet"
                  emptySubtitle="Photos from your shows here appear here."
                />
              </CatalogSection>
            ),
          };
          const canRename = venue.isFollowed || (venue.hasShows ?? venue.userShowCount > 0) || amIAdmin;
          return (
            <>
              <ScrollView
                contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}
                showsVerticalScrollIndicator={false}
                refreshControl={refreshControl}
                testID="venue-detail-scroll"
              >
                {columns === 1 ? (
                  <>
                    <Hero
                      venue={venue}
                      follow={coverage ? null : follow}
                      onRename={() => setRenameOpen(true)}
                      layout="banner"
                      onBack={embedded ? undefined : goBack}
                      topInset={embedded ? 0 : insets.top}
                    />
                    <View style={styles.singleColumn}>
                      {sections.coverage}
                      {sections.upcoming}
                      {sections.ways}
                      {sections.shows}
                      {sections.photos}
                    </View>
                  </>
                ) : (
                  <View style={[styles.wide, { paddingTop: (embedded ? 0 : insets.top) + 16 }]}>
                    {embedded ? null : <BackPill onPress={goBack} />}
                    <Hero
                      venue={venue}
                      follow={coverage ? null : follow}
                      onRename={() => setRenameOpen(true)}
                      layout="tile"
                      topInset={0}
                    />
                    <View style={styles.columns}>
                      <View style={styles.mainColumn}>
                        {sections.coverage}
                        {sections.upcoming}
                        {sections.ways}
                        {sections.shows}
                      </View>
                      <View style={styles.sideColumn}>{sections.photos}</View>
                    </View>
                  </View>
                )}
                <AdminLocationLink venue={venue} venueId={venueId} wide={columns === 2} />
              </ScrollView>
              <FollowLimitSheet />
              {showSheets.sheets}
              {upcomingSheet.sheet}
              {canRename ? (
                <RenameVenueSheet
                  open={renameOpen}
                  onClose={() => setRenameOpen(false)}
                  venueId={venueId}
                  currentName={venue.name}
                  canonicalName={venue.canonicalName}
                  isAdmin={amIAdmin}
                />
              ) : null}
            </>
          );
        }}
      </QueryBoundary>
    </View>
  );
}

function useAmIAdmin(): boolean {
  return trpc.admin.amIAdmin.useQuery(undefined, { staleTime: 5 * 60_000 }).data?.isAdmin ?? false;
}

function Hero({
  venue,
  follow,
  onRename,
  layout,
  onBack,
  topInset,
}: {
  venue: VenueDetail;
  /** Null while the coverage card has the button, and its rows the way there. */
  follow: VenueFollow | null;
  /** Opens the rename sheet, which the view renders at its root. */
  onRename: () => void;
  layout: 'banner' | 'tile';
  onBack?: () => void;
  topInset: number;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { token } = useAuth();
  const source = venueImageSource(venue, token);
  const location = formatVenueLocation({
    city: venue.city,
    stateRegion: venue.stateRegion,
    country: venue.country,
  });
  const summary = venueSummary(venue);

  // Mirror the web app's rename gate (`packages/api/src/routers/venues.ts`):
  // only offer rename when the user already has standing at the venue —
  // the server still enforces this on submit. Admins can always open the
  // sheet to edit the canonical name.
  const amIAdmin = useAmIAdmin();
  const canRename = venue.isFollowed || (venue.hasShows ?? venue.userShowCount > 0) || amIAdmin;
  const openRename = React.useCallback(() => {
    if (!canRename) return;
    void hapticImpactMedium();
    onRename();
  }, [canRename, onRename]);

  const banner = layout === 'banner';
  const image = (
    <HeroImage
      uri={source?.uri}
      headers={source?.headers}
      name={venue.name}
      variant={layout}
      accessibilityLabel={`${venue.name} venue photo`}
      credit={venue.photoCredit}
    >
      {banner && onBack ? (
        <View style={[styles.bannerBack, { top: topInset + 8 }]}>
          <BackPill onPress={onBack} onBanner />
        </View>
      ) : null}
    </HeroImage>
  );

  const body = (
    <View style={[styles.heroBody, banner && styles.heroBodyBanner]}>
      <Text style={[styles.eyebrow, { color: colors.muted }]}>
        {detailEyebrow('venue', venue.isFollowed)}
      </Text>
      {/* Not an accessible element: grouping would hide the header and the
          Rename pill from VoiceOver. Long-press to rename is a sighted
          shortcut; screen readers get the pill. */}
      <Pressable
        onLongPress={canRename ? openRename : undefined}
        delayLongPress={350}
        disabled={!canRename}
        accessible={false}
        style={styles.titleRow}
      >
        <Text
          accessibilityRole="header"
          style={[banner ? styles.title : styles.titleWide, { color: colors.ink }]}
          numberOfLines={3}
        >
          {venue.name}
        </Text>
        {canRename ? (
          <TitlePill
            label="Rename"
            icon={<Pencil size={14} color={colors.ink} strokeWidth={2.2} />}
            onPress={openRename}
            accessibilityLabel="Rename venue"
            testID="venue-rename-button"
          />
        ) : null}
      </Pressable>
      {location ? (
        <View style={styles.metaRow}>
          <MapPin size={16} color={colors.muted} strokeWidth={2} />
          <Text style={[styles.meta, { color: colors.ink }]} numberOfLines={2}>
            {location}
          </Text>
        </View>
      ) : null}
      {summary ? <Text style={[styles.summary, { color: colors.muted }]}>{summary}</Text> : null}
      {follow ? (
        <View style={styles.actions}>
          <FollowVenueButton isFollowed={venue.isFollowed} follow={follow} flex={banner} />
          <OpenInGoogleMapsButton venue={venue} flex={banner} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={banner ? undefined : styles.heroWide}>
      {image}
      {body}
    </View>
  );
}

/** Admins only: "Admins: edit location for everyone", under the page. */
function AdminLocationLink({
  venue,
  venueId,
  wide,
}: {
  venue: VenueDetail;
  venueId: string;
  wide: boolean;
}): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const amIAdmin = useAmIAdmin();
  const [open, setOpen] = React.useState(false);
  if (!amIAdmin) return null;
  const hasLocation = Boolean(
    formatVenueLocation({
      city: venue.city,
      stateRegion: venue.stateRegion,
      country: venue.country,
    }),
  );
  return (
    <View style={[styles.adminRow, wide ? styles.wideInset : styles.singleInset]}>
      <Text style={[styles.adminText, { color: colors.muted }]}>Admins: </Text>
      <Pressable
        onPress={() => {
          void hapticImpactMedium();
          setOpen(true);
        }}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Edit venue location for everyone"
        testID="venue-edit-location-button"
        style={styles.adminLink}
      >
        <Text style={[styles.adminText, styles.adminLinkText, { color: colors.ink }]}>
          {hasLocation ? 'edit location for everyone' : 'location missing, add a city'}
        </Text>
      </Pressable>
      <EditVenueLocationSheet
        open={open}
        onClose={() => setOpen(false)}
        venueId={venueId}
        city={venue.city}
        stateRegion={venue.stateRegion}
        country={venue.country}
        outdoorSource={venue.outdoorSource}
      />
    </View>
  );
}

interface VenueFollow {
  pending: boolean;
  toggle: () => void;
  /** Also for one they follow that is set aside. */
  follow: () => void;
}

function useVenueFollow(venueId: string, isFollowed: boolean): VenueFollow {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const [pending, setPending] = React.useState(false);

  const change = React.useCallback(async (wasFollowed: boolean) => {
    if (pending) return;
    setPending(true);
    type DetailCache = { isFollowed?: boolean } | undefined;
    type FollowedCache = { id: string }[] | undefined;
    type ListCache = { id: string; isFollowed?: boolean }[] | undefined;
    const detailKey = ['mobile', 'venue', venueId, 'detail'];
    const followedKey = ['mobile', 'venues', 'followed'];
    const listKey = ['mobile', 'venues', 'list'];
    try {
      await runOptimisticMutation({
        mutation: wasFollowed ? 'venues.unfollow' : 'venues.follow',
        input: { venueId },
        outbox: getCacheOutbox(),
        call: (input) =>
          wasFollowed
            ? utils.client.venues.unfollow.mutate(input)
            : utils.client.venues.follow.mutate(input),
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
              if (wasFollowed) return list.filter((v) => v.id !== venueId);
              if (list.some((v) => v.id === venueId)) return list;
              return [...list, { id: venueId }];
            });
            queryClient.setQueryData<ListCache>(listKey, (prev) =>
              prev?.map((v) => (v.id === venueId ? { ...v, isFollowed: !wasFollowed } : v)),
            );
          },
          rollback: (snap) => {
            queryClient.setQueryData(detailKey, snap.detail);
            queryClient.setQueryData(followedKey, snap.followed);
            queryClient.setQueryData(listKey, snap.list);
          },
        },
        reconcile: () => {
          void utils.venues.detail.invalidate({ venueId });
          void queryClient.invalidateQueries({ queryKey: ['mobile', 'venue', venueId, 'coverage'] });
          void utils.venues.followed.invalidate();
          void utils.venues.list.invalidate();
        },
      });
    } catch (err) {
      const asked = await askFollowLimit(err, (replacing) =>
        utils.client.venues.follow.mutate({ venueId, replacing }),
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
  }, [pending, venueId, utils, queryClient, showToast]);

  return { pending, toggle: () => void change(isFollowed), follow: () => void change(false) };
}

function FollowVenueButton({
  isFollowed,
  follow,
  flex,
}: {
  isFollowed: boolean;
  follow: VenueFollow;
  flex: boolean;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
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
      onPress={follow.toggle}
      accessibilityLabel={isFollowed ? 'Unfollow venue' : 'Follow venue'}
      testID="venue-follow-button"
      disabled={follow.pending}
      flex={flex}
    />
  );
}

function OpenInGoogleMapsButton({
  venue,
  flex,
}: {
  venue: VenueDetail;
  flex: boolean;
}): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const plan = React.useMemo(
    () =>
      buildGoogleMapsOpenPlan({
        name: venue.name,
        latitude: venue.latitude,
        longitude: venue.longitude,
        googlePlaceId: venue.googlePlaceId,
        city: venue.city,
      }),
    [venue.name, venue.latitude, venue.longitude, venue.googlePlaceId, venue.city],
  );
  if (!plan) return null;

  const open = async (): Promise<void> => {
    // Try the native scheme first, fall back to the universal web URL when
    // the Google Maps app isn't installed. The openURL rejection is the
    // signal (canOpenURL needs scheme declarations we don't keep in sync).
    try {
      await Linking.openURL(plan.primary);
      return;
    } catch {
      // Google Maps app not installed — fall through to the web URL.
    }
    try {
      await WebBrowser.openBrowserAsync(plan.fallback);
    } catch {
      await Linking.openURL(plan.fallback);
    }
  };

  return (
    <HeroPill
      label="Google Maps"
      tone="soft"
      icon={<MapIcon size={18} color={colors.ink} strokeWidth={2} />}
      onPress={() => {
        void open();
      }}
      accessibilityLabel={`Open ${venue.name} in Google Maps`}
      testID="venue-open-in-google-maps"
      flex={flex}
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
  venue,
}: {
  items: UpcomingAnnouncement[];
  loading: boolean;
  /** Opens the row's action sheet (from `useUpcomingSheet`). */
  onOpenSheet: (item: UpcomingAnnouncement) => void;
  /** The sheet's Watch rule (from `useUpcomingSheet`), so both agree. */
  canWatch: (item: UpcomingAnnouncement) => boolean;
  onToggleWatch: (item: UpcomingAnnouncement) => void;
  /** Announcement ids the user watches (optimistic, so offline taps show). */
  watchedIds: ReadonlySet<string>;
  /** This page's venue, for the rows' screen-reader labels. */
  venue: { name: string; city: string | null };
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
            title="Nothing on sale"
            subtitle="No upcoming announcements at this venue right now."
          />
        </View>
      ) : (
        <View>
          {items.map((a, i) => {
            const title = a.productionName ?? a.headliner;
            // Only stored announcements with a resolved headliner performer
            // can deep-link to artist detail.
            const performerId = a.headlinerPerformerId;
            return (
              <UpcomingRow
                key={a.id}
                id={a.id}
                first={i === 0}
                date={announcementDayKey(a, localToday())}
                kind={a.kind as Kind}
                title={title}
                subtitle={upcomingSubtitle(a)}
                titleLink={
                  performerId
                    ? {
                        onPress: () => router.push(`/artists/${performerId}`),
                        accessibilityLabel: `${title} — open artist`,
                        testID: `venue-upcoming-artist-${a.id}`,
                      }
                    : undefined
                }
                testIDPrefix="venue"
                onOpenSheet={() => {
                  void hapticSelection();
                  onOpenSheet(a);
                }}
                status={announcementStatusText(a)}
                place={venue}
                watch={
                  !canWatch(a)
                    ? undefined
                    : {
                        isWatching: watchedIds.has(a.id),
                        listed: Boolean(a.listing),
                        onToggle: () => onToggleWatch(a),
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
  singleInset: {
    width: '100%',
    maxWidth: DETAIL_SINGLE_COLUMN_MAX,
    alignSelf: 'center',
    paddingHorizontal: 16,
  },
  wide: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 32,
    gap: 20,
  },
  wideInset: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 32,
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  title: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
    flexShrink: 1,
  },
  titleWide: {
    ...TYPE_RAMP.heroTitle,
    letterSpacing: TYPE_RAMP.heroTitle.fontSize * -0.035,
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  meta: {
    ...TYPE_RAMP.body,
    flexShrink: 1,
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
  adminRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingTop: 28,
  },
  adminText: {
    ...TYPE_RAMP.bodySmall,
  },
  adminLink: {
    minHeight: 44,
    justifyContent: 'center',
  },
  adminLinkText: {
    textDecorationLine: 'underline',
  },
});
