/**
 * Map tab — M10, Datebook (Task 4.5).
 *
 * Personal map of every show the signed-in user has logged. Pins are
 * positioned at venue coordinates, bucketed into a grid that re-evaluates
 * as the user pans/zooms. Tapping a single-venue pin opens a sheet listing
 * every visit at that venue; tapping a multi-venue *aggregate* opens the
 * same sheet scoped to the whole cluster — every show across its venues,
 * filterable by venue, with a "Zoom in" affordance to spread the pins
 * apart on the map. (Aggregates used to only nudge the camera, which left
 * tightly-clustered / coincident venues permanently un-openable.)
 *
 * Data source: trpc.shows.listForMap (already returns the headliner name
 * and venue lat/lng). We do NOT call a region-scoped procedure — clusters
 * re-evaluate client-side as the user pans/zooms. The map refetches
 * whenever the tab regains focus, so adding or removing a show (logbook or
 * discovery) on another screen is reflected automatically on return.
 *
 * Clustering is hand-rolled grid bucketing — no external cluster lib.
 * Cell size scales with the visible longitude delta so clusters break
 * apart smoothly as the user zooms in.
 */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { MapPin, X, ZoomIn } from '@/lib/icons';
import MapView, {
  Marker,
  PROVIDER_GOOGLE,
  PROVIDER_DEFAULT,
  type Region,
} from 'react-native-maps';
import { type Attendance, countsAsSeen, effectiveShowState, isNonWatchableKind, offMapNote, type Kind, type StagePlace } from '@showbook/shared';
import { MeTopBarAction } from '../../components/MeTopBarAction';
import { SearchTopBarAction } from '../../components/SearchTopBarAction';
import { GlassSurface } from '../../components/GlassSurface';
import { TabBarSafeArea } from '../../components/TabBarSafeArea';
import { KindFilterControl } from '../../components/KindFilterControl';
import { type KindFilterValue } from '../../components/KindFilterMenu';
import { EmptyState } from '../../components/EmptyState';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { MapInspector } from '../../components/map/MapInspector';
import { UpcomingAnnouncementActionSheet } from '../../components/UpcomingAnnouncementActionSheet';
import { PickPerformanceDateSheet } from '../../components/PickPerformanceDateSheet';
import { usePerformanceWatch } from '../../components/discover/PerformanceSheet';
import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useLayout } from '@/lib/responsive';
import { announcementSheetHeader, rowAccessibilityLabel } from '@/lib/sheet-headers';
import { initialDetent, visitsOrderLabel } from '@/lib/map-inspector';
import {
  PIN_SELECTED_ACCENT_RING,
  pinColors,
  pinCountFontSize,
  pinDiameter,
  pinFootprint,
  pinShowsCount,
} from '@/lib/map-pin';
import { trpc } from '@/lib/trpc';
import { useAuth } from '@/lib/auth';
import { useCachedQuery } from '@/lib/cache';
import { isStillUpcoming } from '@/lib/discover/upcoming';
import { WATCHED_IDS_CACHE_KEY, useSavedShows, useToggleWatch } from '@/lib/discover-watch';
import darkStyle from './map-style-dark.json';
import lightStyle from './map-style-light.json';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type MapShow = {
  id: string;
  kind: Kind;
  state: string;
  attendance?: Attendance | null;
  ticketStatus?: string | null;
  date: string | Date | null;
  seat: string | null;
  pricePaid: string | number | null;
  ticketCount: number | null;
  venue: {
    id: string;
    name: string;
    city: string | null;
    stateRegion: string | null;
    latitude: number | string | null;
    longitude: number | string | null;
    photoUrl: string | null;
  };
  /** Another stage than the venue's own, so the show has no coordinates. */
  place?: StagePlace | null;
  headlinerName: string | null;
  headlinerId: string | null;
  headlinerImageUrl: string | null;
  // Announcement-only fields, present on rows from `discover.mapFeed`
  // (the discoverable layer). The logbook's `shows.listForMap` rows
  // don't carry them — keep them optional.
  ticketUrl?: string | null;
  runStartDate?: string | null;
  runEndDate?: string | null;
  performanceDates?: string[] | null;
  listing?: { performances: number; room: string | null };
};

interface VenueGroup {
  venueId: string;
  name: string;
  city: string | null;
  stateRegion: string | null;
  lat: number;
  lng: number;
  shows: MapShow[];
}

interface Cluster {
  id: string;
  lat: number;
  lng: number;
  count: number;
  dominantKind: Kind;
  venues: VenueGroup[]; // single-venue cluster ⇒ length 1
}

interface FocusRegion {
  id: string;
  label: string;
  region: Region;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_REGION: Region = {
  latitude: 39.5,
  longitude: -98.35, // continental US center; auto-fit replaces this once data loads
  latitudeDelta: 40,
  longitudeDelta: 50,
};

// Hard cap on markers handed to the native map at once. The Discoverable
// layer can resolve into thousands of announcements spread nationwide
// and Apple Maps (iOS PROVIDER_DEFAULT) becomes unstable when many
// custom-view markers churn in a single render. Viewport culling alone
// isn't enough at continental zoom, so we additionally cap by marker
// count — clusters are ranked by `count` so the densest venues survive.
const MAX_VISIBLE_MARKERS = 60;

// Clamp Region deltas to something Apple Maps reliably renders. A
// global fit (e.g. announcements in both Hawaii and the East Coast)
// can otherwise compute a 100°+ longitude delta, which combined with
// dozens of marker creations in the same render has been observed to
// hard-crash the native map. 60° latitude × 120° longitude still
// shows the continental US end-to-end.
const MAX_REGION_LAT_DELTA = 60;
const MAX_REGION_LNG_DELTA = 120;

// Which layer of shows the map plots. `all` / `past` / `upcoming` split the
// user's own logbook by show state (`all` is the whole logbook, labelled
// "my shows" in the UI); `discoverable` swaps in the announcements that
// power the three Discover tabs (followed venues / artists / regions).
type MapMode = 'all' | 'past' | 'upcoming' | 'discoverable';

const MODE_FILTERS: readonly { m: MapMode; label: string }[] = [
  { m: 'all', label: 'My shows' },
  { m: 'past', label: 'Past' },
  { m: 'upcoming', label: 'Upcoming' },
  { m: 'discoverable', label: 'Discoverable' },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

// Stricter than `Number.isFinite`: rejects coordinates that fall outside
// the WGS84 valid range. A bad row in the discoverable feed (e.g. an
// announcement whose venue still has placeholder lat/lng like 0/0 from
// a partial geocode, or values out of bounds from a stale import) would
// otherwise skew `fitRegion` into an unrenderable delta and feed Apple
// Maps a coordinate it refuses to plot.
function isPlottableCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -85 &&
    lat <= 85 &&
    lng >= -180 &&
    lng <= 180 &&
    // Treat exact 0/0 as "no coords yet" — Null Island is almost
    // always a placeholder rather than a real venue, and it
    // dramatically widens fitRegion when mixed with US venues.
    !(lat === 0 && lng === 0)
  );
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function groupByVenue(shows: MapShow[]): VenueGroup[] {
  const byId = new Map<string, VenueGroup>();
  for (const show of shows) {
    const lat = toNumber(show.venue.latitude);
    const lng = toNumber(show.venue.longitude);
    if (lat === null || lng === null) continue;
    if (!isPlottableCoord(lat, lng)) continue;
    const existing = byId.get(show.venue.id);
    if (existing) {
      existing.shows.push(show);
    } else {
      byId.set(show.venue.id, {
        venueId: show.venue.id,
        name: show.venue.name,
        city: show.venue.city,
        stateRegion: show.venue.stateRegion,
        lat,
        lng,
        shows: [show],
      });
    }
  }
  return Array.from(byId.values());
}

function dominantKind(shows: MapShow[]): Kind {
  const counts: Partial<Record<Kind, number>> = {};
  for (const s of shows) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  let best: Kind = 'concert';
  let bestN = -1;
  for (const k of Object.keys(counts) as Kind[]) {
    const n = counts[k] ?? 0;
    if (n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

/**
 * Grid bucketing. Cell size scales with the current longitude delta so
 * pins cluster at low zoom and split apart at high zoom. Clusters are
 * placed at the centroid of their member venues.
 *
 * The divisor (`/ 6`) is intentionally smaller than what looks "right"
 * at high zoom — at low zoom we want aggressive clustering so the
 * native map never sees more than a couple dozen markers, which is
 * what was crashing the iOS Discoverable layer.
 */
function clusterVenues(venues: VenueGroup[], region: Region): Cluster[] {
  const cellSize = Math.max(region.longitudeDelta / 6, 0.0008);
  const cells = new Map<string, VenueGroup[]>();
  for (const v of venues) {
    const key = `${Math.floor(v.lat / cellSize)}:${Math.floor(v.lng / cellSize)}`;
    const bucket = cells.get(key);
    if (bucket) bucket.push(v);
    else cells.set(key, [v]);
  }
  const clusters: Cluster[] = [];
  for (const [key, bucket] of cells) {
    let sumLat = 0;
    let sumLng = 0;
    let count = 0;
    const allShows: MapShow[] = [];
    for (const v of bucket) {
      sumLat += v.lat;
      sumLng += v.lng;
      count += v.shows.length;
      for (const s of v.shows) allShows.push(s);
    }
    clusters.push({
      id: bucket.length === 1 ? `v:${bucket[0]!.venueId}` : `c:${key}`,
      lat: sumLat / bucket.length,
      lng: sumLng / bucket.length,
      count,
      dominantKind: dominantKind(allShows),
      venues: bucket,
    });
  }
  return clusters;
}

/**
 * Viewport cull + hard cap. The `discoverable` layer can resolve into
 * thousands of announcements spread nationwide; handing a marker for
 * every one to the native map is what crashed the app on that layer.
 *
 * 1) Drop clusters outside a lightly-padded box around the current
 *    region — off-screen pins are never visible anyway.
 * 2) Sort the survivors by show count (densest venues first) and keep
 *    at most `MAX_VISIBLE_MARKERS`. The cap matters because at low
 *    zoom the padded viewport can still contain every cluster, and
 *    Apple Maps becomes unstable past a few dozen custom-view markers
 *    churning between renders (which is what happens on a layer
 *    switch).
 */
function visibleClustersFor(clusters: Cluster[], region: Region): Cluster[] {
  const latPad = region.latitudeDelta * 0.6 + 0.0005;
  const lngPad = region.longitudeDelta * 0.6 + 0.0005;
  const inView = clusters.filter(
    (c) =>
      Math.abs(c.lat - region.latitude) <= latPad &&
      Math.abs(c.lng - region.longitude) <= lngPad,
  );
  if (inView.length <= MAX_VISIBLE_MARKERS) return inView;
  // Densest clusters survive. Each surviving cluster has a stable id,
  // so React-Native-Maps' marker reconciliation isn't disrupted by
  // arbitrary slice ordering.
  return [...inView]
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_VISIBLE_MARKERS);
}

function fitRegion(venues: VenueGroup[]): Region {
  if (venues.length === 0) return DEFAULT_REGION;
  let minLat = venues[0]!.lat;
  let maxLat = venues[0]!.lat;
  let minLng = venues[0]!.lng;
  let maxLng = venues[0]!.lng;
  for (const v of venues) {
    if (v.lat < minLat) minLat = v.lat;
    if (v.lat > maxLat) maxLat = v.lat;
    if (v.lng < minLng) minLng = v.lng;
    if (v.lng > maxLng) maxLng = v.lng;
  }
  // Clamp deltas — a nationwide-spread discoverable feed can otherwise
  // produce a region wide enough to destabilise Apple Maps when the
  // marker set churns. See MAX_REGION_*_DELTA notes above.
  const latDelta = clamp((maxLat - minLat) * 1.4, 0.05, MAX_REGION_LAT_DELTA);
  const lngDelta = clamp((maxLng - minLng) * 1.4, 0.05, MAX_REGION_LNG_DELTA);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: latDelta,
    longitudeDelta: lngDelta,
  };
}

function formatDate(date: string | Date | null): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatPrice(value: string | number | null): string | null {
  const n = toNumber(value);
  if (n === null || n <= 0) return null;
  return `$${Math.round(n)}`;
}

// Date hint for the Add form (`YYYY-MM-DD`). Announcement rows carry their
// `showDate` as a plain date string; coerce defensively in case a cached
// payload revived it as a Date.
function toDateHint(date: string | Date | null): string {
  if (!date) return '';
  return typeof date === 'string' ? date : date.toISOString().slice(0, 10);
}

/**
 * Convert a saved region (lat/lng + radius in miles) into a react-native-maps
 * `Region` framed so the radius fits horizontally with a little padding.
 * 1° latitude ≈ 69mi, longitude is widened to stay roughly square across
 * mid-latitude US viewports.
 */
function regionFromFocus(
  latitude: number,
  longitude: number,
  radiusMiles: number,
): Region {
  const safe = Math.max(radiusMiles, 1);
  const latDelta = Math.max((safe * 2 * 1.4) / 69, 0.05);
  return {
    latitude,
    longitude,
    latitudeDelta: latDelta,
    longitudeDelta: latDelta,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function MapScreen(): React.JSX.Element {
  const { tokens, mode } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const { breakpoint } = useLayout();
  const { token } = useAuth();
  const mapRef = React.useRef<MapView>(null);
  const router = useRouter();
  const params = useLocalSearchParams<{ focusVenueId?: string | string[] }>();
  const focusVenueId = React.useMemo(() => {
    const v = params.focusVenueId;
    if (Array.isArray(v)) return v[0] ?? null;
    return v ?? null;
  }, [params.focusVenueId]);

  const utils = trpc.useUtils();
  const showsQuery = useCachedQuery<MapShow[]>({
    queryKey: ['mobile', 'shows.listForMap'],
    queryFn: () => utils.client.shows.listForMap.query() as Promise<MapShow[]>,
    enabled: Boolean(token),
  });
  const mapFeedQuery = useCachedQuery<MapShow[]>({
    queryKey: ['mobile', 'discover.mapFeed'],
    queryFn: () => utils.client.discover.mapFeed.query() as Promise<MapShow[]>,
    enabled: Boolean(token),
  });

  const [layer, setLayer] = React.useState<MapMode>('past');
  const [pendingRefit, setPendingRefit] = React.useState(false);
  const [kindFilter, setKindFilter] = React.useState<KindFilterValue>('all');
  const [region, setRegion] = React.useState<Region>(DEFAULT_REGION);
  // The opened cluster is held as a *snapshot* (not just an id) so the
  // sheet keeps rendering its contents even if a pan/zoom re-buckets the
  // grid and changes a multi-venue cluster's synthetic `c:<key>` id.
  const [selectedCluster, setSelectedCluster] = React.useState<Cluster | null>(null);
  // Venue filter inside an aggregate's inspector. Held here, not in the
  // inspector, so it survives the inspector re-presenting (a rotation from
  // medium to tablet swaps the sheet for the side panel). Reset whenever a
  // cluster is opened.
  const [venueFilter, setVenueFilter] = React.useState<'all' | string>('all');
  const openCluster = React.useCallback((cluster: Cluster) => {
    setVenueFilter('all');
    setSelectedCluster(cluster);
  }, []);
  // Discoverable-layer announcement actions. Rows on that layer are
  // announcements, not saved shows — routing them to `/show/<id>` 404s
  // ("Show not found"), so a tap opens the same action sheet Discover
  // uses (save to watchlist / mark as ticketed / buy tickets) instead.
  // The target is held separately from the open flags so the pick-a-date
  // sheet keeps reading it through the action sheet's close animation.
  const [announcementTarget, setAnnouncementTarget] = React.useState<MapShow | null>(null);
  const [announcementSheetOpen, setAnnouncementSheetOpen] = React.useState(false);
  const [pickDateOpen, setPickDateOpen] = React.useState(false);
  const [didFitOnce, setDidFitOnce] = React.useState(false);
  const [activeFocusId, setActiveFocusId] = React.useState<string | null>(null);

  // Bottom-right focus toggle is driven by the user's active followed
  // regions (max 5, enforced by `preferences.addRegion`). Inactive regions
  // stay out so the toggle matches what the discover feed and daily digest
  // already respect. `preferences.get` is in the offline warm-up walker, so
  // these read from the persisted cache on a cold offline open.
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: Boolean(token),
    staleTime: 60_000,
  });
  const focusRegions = React.useMemo<FocusRegion[]>(() => {
    const regions = prefsQuery.data?.regions ?? [];
    return regions
      .filter((r) => r.active)
      .map((r) => ({
        id: r.id,
        label: r.cityName,
        region: regionFromFocus(r.latitude, r.longitude, r.radiusMiles),
      }));
  }, [prefsQuery.data?.regions]);

  // Drop the active highlight if the user removes/deactivates the focused
  // region while the toggle is open.
  React.useEffect(() => {
    if (activeFocusId && !focusRegions.some((f) => f.id === activeFocusId)) {
      setActiveFocusId(null);
    }
  }, [activeFocusId, focusRegions]);

  const onFocusPress = React.useCallback((focus: FocusRegion) => {
    setActiveFocusId(focus.id);
    mapRef.current?.animateToRegion(focus.region, 400);
  }, []);

  // Watched-announcement set + toggle — same plumbing as Discover, so the
  // action sheet reflects (and writes) the shared watchlist state.
  const watchedQuery = useCachedQuery<string[]>({
    queryKey: WATCHED_IDS_CACHE_KEY,
    queryFn: () => utils.client.discover.watchedAnnouncementIds.query(),
    enabled: Boolean(token),
  });
  const watchedSet = React.useMemo(
    () => new Set(watchedQuery.data ?? []),
    [watchedQuery.data],
  );
  const savedShows = useSavedShows(Boolean(token));
  const performanceWatch = usePerformanceWatch(useToggleWatch());

  const onAnnouncementPress = React.useCallback((show: MapShow) => {
    setAnnouncementTarget(show);
    setAnnouncementSheetOpen(true);
  }, []);

  const navigateToAddForm = React.useCallback(
    (show: MapShow, dateHint: string) => {
      router.push({
        pathname: '/add/form',
        params: {
          kindHint: show.kind,
          headliner: show.headlinerName ?? '',
          venueHint: show.venue.name,
          dateHint,
        },
      });
    },
    [router],
  );

  // Multi-night theatre / comedy / concert runs need the user to pick
  // which night they have tickets for before the form opens; festivals
  // are one experience over a date range and pre-fill the start date.
  // Mirrors Discover's `isDatePickingRun`.
  const targetSavedShow = announcementTarget
    ? savedShows.get(announcementTarget.id)
    : undefined;
  const targetIsDatePickingRun =
    !!announcementTarget?.runStartDate &&
    !!announcementTarget.runEndDate &&
    announcementTarget.runStartDate !== announcementTarget.runEndDate &&
    announcementTarget.kind !== 'festival';
  const targetPerformanceDates = announcementTarget?.performanceDates ?? [];

  const loggedShows = React.useMemo(
    // Effective state keeps the Past/Upcoming layers in step with Home and
    // Shows: a ticketed show counts as past from 4 AM the morning after.
    () =>
      ((showsQuery.data ?? []) as MapShow[]).map((s) => ({
        ...s,
        state: effectiveShowState(s.state, s.date),
      })),
    [showsQuery.data],
  );
  const discoverableShows = React.useMemo(
    // Stale-cache guard (mirrors the Discover tab): a stale offline
    // cache must not draw pins for announcements whose run has ended.
    () =>
      ((mapFeedQuery.data ?? []) as MapShow[]).filter((r) =>
        isStillUpcoming(r.date, r.runEndDate ?? null),
      ),
    [mapFeedQuery.data],
  );

  // The active layer: `discoverable` swaps in the Discover announcements;
  // `all` is the whole personal logbook; `past` / `upcoming` split it by
  // show state.
  const allShows = React.useMemo<MapShow[]>(() => {
    if (layer === 'discoverable') return discoverableShows;
    if (layer === 'all') return loggedShows;
    return layer === 'past'
      ? loggedShows.filter((s) => s.state === 'past' && countsAsSeen(s))
      : loggedShows.filter((s) => s.state !== 'past');
  }, [layer, loggedShows, discoverableShows]);

  // Pill counts — derived client-side from the already-loaded query data,
  // so they add no network round-trip. Mode counts are the per-layer
  // totals; kind counts are scoped to the active layer.
  const modeCounts = React.useMemo<Record<MapMode, number>>(() => {
    const past = loggedShows.filter((s) => s.state === 'past');
    return {
      all: loggedShows.length,
      past: past.filter(countsAsSeen).length,
      upcoming: loggedShows.length - past.length,
      discoverable: discoverableShows.length,
    };
  }, [loggedShows, discoverableShows]);

  const filteredShows = React.useMemo(
    () =>
      kindFilter === 'all' ? allShows : allShows.filter((s) => s.kind === kindFilter),
    [allShows, kindFilter],
  );

  const venues = React.useMemo(() => groupByVenue(filteredShows), [filteredShows]);
  const offMap = React.useMemo(() => filteredShows.filter((s) => s.place), [filteredShows]);
  const offMapText = offMapNote(offMap);

  const clusters = React.useMemo(
    () => clusterVenues(venues, region),
    [venues, region],
  );

  // Only the markers inside the viewport (and capped to a safe count)
  // are handed to the native map — see `visibleClustersFor` for why
  // (the Discoverable-layer crash).
  const visibleClusters = React.useMemo(
    () => visibleClustersFor(clusters, region),
    [clusters, region],
  );

  // Fit camera to the user's venues once, on first successful load.
  // Skipped when an inbound `focusVenueId` is going to override the
  // camera anyway — otherwise the user would see a flash of the full
  // collection before the focus animation lands.
  React.useEffect(() => {
    if (didFitOnce) return;
    if (!showsQuery.isSuccess) return;
    if (focusVenueId) return;
    const allVenues = groupByVenue(allShows);
    if (allVenues.length === 0) return;
    const fit = fitRegion(allVenues);
    setRegion(fit);
    mapRef.current?.animateToRegion(fit, 400);
    setDidFitOnce(true);
  }, [showsQuery.isSuccess, allShows, didFitOnce, focusVenueId]);

  // External focus — e.g. the "Venue map" row on a past show's Media
  // tab routes here with `?focusVenueId=<id>`. We resolve the venue
  // out of the user's already-loaded show set, animate to a tight
  // region around it, and pop the venue sheet so the user lands on
  // the same UI they'd see after tapping the pin manually. The route
  // param is cleared after consumption so a later tab refocus doesn't
  // re-trigger the animation.
  React.useEffect(() => {
    if (!focusVenueId) return;
    if (!showsQuery.isSuccess) return;
    const allVenues = groupByVenue(allShows);
    const target = allVenues.find((v) => v.venueId === focusVenueId);
    if (!target) {
      // Venue isn't in the user's show set (deleted, missing coords);
      // drop the param so we don't keep re-evaluating on every render.
      router.setParams({ focusVenueId: '' });
      return;
    }
    const next: Region = {
      latitude: target.lat,
      longitude: target.lng,
      latitudeDelta: 0.05,
      longitudeDelta: 0.05,
    };
    setRegion(next);
    mapRef.current?.animateToRegion(next, 400);
    setDidFitOnce(true);
    openCluster({
      id: `v:${target.venueId}`,
      lat: target.lat,
      lng: target.lng,
      count: target.shows.length,
      dominantKind: dominantKind(target.shows),
      venues: [target],
    });
    router.setParams({ focusVenueId: '' });
  }, [focusVenueId, showsQuery.isSuccess, allShows, router, openCluster]);

  const onLayerChange = React.useCallback((next: MapMode) => {
    setLayer(next);
    setSelectedCluster(null);
    setPendingRefit(true);
  }, []);

  // After a layer switch, refit the camera once the new layer's venues
  // are available — the discoverable feed may resolve a tick later than
  // the state flip, so this keys on `allShows` and clears once it fires.
  React.useEffect(() => {
    if (!pendingRefit) return;
    const layerVenues = groupByVenue(allShows);
    if (layerVenues.length === 0) return;
    const fit = fitRegion(layerVenues);
    setRegion(fit);
    mapRef.current?.animateToRegion(fit, 400);
    setPendingRefit(false);
  }, [pendingRefit, allShows]);

  const onRegionChangeComplete = React.useCallback((next: Region) => {
    setRegion(next);
  }, []);

  // Every cluster — single-venue or aggregate — opens the sheet on tap.
  // Aggregates used to only zoom, which left clusters of coincident /
  // very-close venues permanently un-openable once the zoom step hit its
  // floor (those were the "circles I can't click"). The sheet now exposes
  // every show in the aggregate, filterable by venue, and offers an
  // explicit "Zoom in" affordance to spread the pins apart on the map.
  const onMarkerPress = openCluster;

  // Animate the camera one zoom step into a cluster's center — used by the
  // sheet's "Zoom in" action so the user can still drill the map down to
  // finer-grain pins when an aggregate spans separable venues.
  const zoomToCluster = React.useCallback(
    (cluster: Cluster) => {
      const next: Region = {
        latitude: cluster.lat,
        longitude: cluster.lng,
        latitudeDelta: Math.max(region.latitudeDelta / 2.2, 0.02),
        longitudeDelta: Math.max(region.longitudeDelta / 2.2, 0.02),
      };
      mapRef.current?.animateToRegion(next, 400);
    },
    [region],
  );

  // Keep the map fresh without a manual "Refresh map" button: refetch both
  // feeds whenever the tab regains focus. Adding or removing a show (logbook
  // or discovery) happens on another screen, so returning to Map picks up
  // the change automatically. The one-time camera fit is gated by
  // `didFitOnce`, so a refetch updates the pins in place without re-framing.
  useFocusEffect(
    React.useCallback(() => {
      if (!token) return;
      void showsQuery.refetch();
      void mapFeedQuery.refetch();
      // Intentionally exclude the query objects from deps — refetch on every
      // focus, not on every query-identity change.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token]),
  );

  // -- Render -------------------------------------------------------------

  const isLoading =
    layer === 'discoverable' ? mapFeedQuery.isLoading : showsQuery.isLoading;
  const hasMappableVenues = !isLoading && venues.length > 0;

  // The inspector floats over the map area, so it needs that area's size:
  // the map area, minus the system tab bar that floats over its bottom
  // under native tabs (TabBarSafeArea). The map itself still runs under
  // the glass bar.
  const [inspectorArea, setInspectorArea] = React.useState({ width: 0, height: 0 });
  const onInspectorAreaLayout = React.useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setInspectorArea((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);
  const closeInspector = React.useCallback(() => setSelectedCluster(null), []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitles}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={[styles.title, { color: colors.ink }]}
            >
              Map
            </Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>
              {venues.length} {venues.length === 1 ? 'venue' : 'venues'}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <RoundAction>
              <KindFilterControl
                value={kindFilter}
                onChange={setKindFilter}
                testIDPrefix="map"
                topOffset={60}
              />
            </RoundAction>
            <RoundAction>
              <SearchTopBarAction />
            </RoundAction>
            <RoundAction>
              <MeTopBarAction />
            </RoundAction>
          </View>
        </View>
        {offMapText &&
          (layer === 'discoverable' ? (
            <Text testID="map-off" style={[styles.subtitle, { color: colors.muted }]}>{offMapText}</Text>
          ) : (
            <Pressable
              testID="map-off"
              accessibilityRole="link"
              hitSlop={{ top: 10, bottom: 10 }}
              onPress={() => router.push(offMap.length === 1 ? `/show/${offMap[0]!.id}` : '/shows')}
            >
              <Text style={[styles.subtitle, styles.offMap, { color: colors.ink }]}>{offMapText}</Text>
            </Pressable>
          ))}
      </View>

      {/* Layer pills: my shows / past / upcoming slice the personal logbook;
          discoverable sits behind a rule because it plots a different
          dataset (the Discover announcements feed). Scrolls sideways on a
          narrow window instead of shrinking the labels. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.modeScroll}
        contentContainerStyle={styles.modeStrip}
      >
        {MODE_FILTERS.map(({ m, label }) => {
          const active = m === layer;
          return (
            <React.Fragment key={m}>
              {m === 'discoverable' && (
                <View style={[styles.modeDivider, { backgroundColor: colors.ruleStrong }]} />
              )}
              <Pill
                label={label}
                count={modeCounts[m]}
                active={active}
                onPress={() => onLayerChange(m)}
              />
            </React.Fragment>
          );
        })}
      </ScrollView>

      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        {isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.muted} />
          </View>
        ) : !hasMappableVenues ? (
          <EmptyState
            icon={<MapPin size={40} color={colors.faint} strokeWidth={1.5} />}
            title={
              layer === 'discoverable'
                ? 'Nothing to discover yet'
                : 'No venues on the map yet'
            }
            subtitle={
              offMapText
                ? 'Your other shows land here once they have a venue.'
                : allShows.length > 0
                ? 'None of your matching venues have coordinates yet.'
                : layer === 'all'
                  ? 'Log a show with a venue and it lands here.'
                  : layer === 'past'
                    ? 'Log a past show with a venue and it lands here.'
                    : layer === 'upcoming'
                      ? 'Shows you’re watching or have tickets for land here.'
                      : 'Follow venues, artists, or regions to discover shows here.'
            }
          />
        ) : (
          // Local boundary so a render-time failure inside MapView /
          // Marker children (e.g. a bad coordinate that snuck past our
          // sanitisers) shows the recovery card on this tab instead of
          // crashing the whole app like the Discoverable layer used to.
          <ErrorBoundary
            fallback={({ reset }) => (
              <EmptyState
                icon={<MapPin size={40} color={colors.faint} strokeWidth={1.5} />}
                title="Map failed to load"
                subtitle="Try switching layers or tap below to retry."
                cta={{ label: 'Try again', onPress: reset }}
              />
            )}
          >
            {/*
              * `key={layer}` remounts the MapView whenever the layer
              * pill changes. That gives Apple Maps (iOS PROVIDER_DEFAULT)
              * a clean teardown of every native marker between layers,
              * so a switch into Discoverable doesn't have to reconcile
              * dozens of past-layer markers + dozens of new ones in a
              * single render — which is what was crashing the app even
              * after the viewport cull was added.
              */}
            <MapView
              key={layer}
              ref={mapRef}
              style={StyleSheet.absoluteFill}
              provider={
                Platform.OS === 'android' ? PROVIDER_GOOGLE : PROVIDER_DEFAULT
              }
              initialRegion={region}
              onRegionChangeComplete={onRegionChangeComplete}
              // Apple Maps silently ignores customMapStyle, so only
              // pass it on Android (Google Maps) where it actually
              // applies — avoids a known iOS instability path. Apple
              // Maps follows the app's light / dark choice instead of
              // the system's via `userInterfaceStyle`.
              {...(Platform.OS === 'android'
                ? { customMapStyle: mode === 'dark' ? darkStyle : lightStyle }
                : null)}
              userInterfaceStyle={mode}
              showsCompass={false}
              showsPointsOfInterests={false}
              toolbarEnabled={false}
            >
              {visibleClusters.map((cluster) => {
                const pin = pinColors(cluster.dominantKind, mode, colors.bg);
                return (
                  <ClusterMarker
                    key={cluster.id}
                    cluster={cluster}
                    fill={pin.fill}
                    label={pin.label}
                    ring={pin.ring}
                    selected={cluster.id === selectedCluster?.id}
                    accentRing={colors.accent}
                    inkRing={colors.ink}
                    onPress={onMarkerPress}
                  />
                );
              })}
            </MapView>

            {/* Saved regions: one tap frames the map on that region. */}
            {focusRegions.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.focusScroll}
                contentContainerStyle={styles.focusRail}
                pointerEvents="box-none"
              >
                {focusRegions.map((focus) => {
                  const active = focus.id === activeFocusId;
                  return (
                    <Pressable
                      key={focus.id}
                      onPress={() => onFocusPress(focus)}
                      hitSlop={{ top: 4, bottom: 4 }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`Focus map on ${focus.label}`}
                    >
                      {({ pressed }) => (
                        // Floating over the map: Liquid Glass on iOS 26+
                        // (ink-tinted when active), the float chip otherwise.
                        <GlassSurface
                          interactive
                          tintColor={active ? colors.ink : undefined}
                          fallbackColor={
                            active ? colors.ink : pressed ? colors.surfaceHover : colors.float
                          }
                          fallbackStyle={[styles.focusChipSolid, { borderColor: colors.rule }]}
                          style={styles.focusChip}
                        >
                          <MapPin
                            size={14}
                            color={active ? colors.bg : colors.muted}
                            strokeWidth={2}
                          />
                          <Text
                            style={[styles.focusLabel, { color: active ? colors.bg : colors.ink }]}
                            numberOfLines={1}
                          >
                            {focus.label}
                          </Text>
                        </GlassSurface>
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </ErrorBoundary>
        )}

        <TabBarSafeArea style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <View style={styles.inspectorArea} pointerEvents="box-none" onLayout={onInspectorAreaLayout}>
            {selectedCluster && inspectorArea.height > 0 && (
              <MapInspector
                key={selectedCluster.id}
                mapSize={inspectorArea}
                initialDetent={initialDetent(selectedCluster.venues.length > 1)}
                onClose={closeInspector}
              >
                <ClusterSheetContents
                  cluster={selectedCluster}
                  onClose={closeInspector}
                  layer={layer}
                  venueFilter={venueFilter}
                  onVenueFilterChange={setVenueFilter}
                  fitContent={breakpoint === 'tablet'}
                  onAnnouncementPress={onAnnouncementPress}
                  onZoomIn={() => {
                    const target = selectedCluster;
                    setSelectedCluster(null);
                    zoomToCluster(target);
                  }}
                />
              </MapInspector>
            )}
          </View>
        </TabBarSafeArea>
      </View>

      <UpcomingAnnouncementActionSheet
        open={announcementSheetOpen}
        onClose={() => setAnnouncementSheetOpen(false)}
        canWatch={
          announcementTarget ? !isNonWatchableKind(announcementTarget.kind) : false
        }
        listed={Boolean(announcementTarget?.listing)}
        isWatching={
          announcementTarget ? watchedSet.has(announcementTarget.id) : false
        }
        onOpenSavedShow={targetSavedShow ? () => router.push(`/show/${targetSavedShow.showId}`) : undefined}
        ticketUrl={announcementTarget?.ticketUrl ?? null}
        header={
          announcementTarget
            ? announcementSheetHeader({
                title: announcementTarget.headlinerName ?? 'Untitled show',
                kind: announcementTarget.kind,
                venueName: announcementTarget.venue.name,
                city: announcementTarget.venue.city,
                showDate: toDateHint(announcementTarget.date),
                runStartDate: announcementTarget.runStartDate,
                runEndDate: announcementTarget.runEndDate,
                performanceDates: announcementTarget.performanceDates,
                listing: announcementTarget.listing,
              })
            : null
        }
        onToggleWatch={() => {
          if (!announcementTarget) return;
          performanceWatch.toggle(
            {
              id: announcementTarget.id,
              title: announcementTarget.headlinerName ?? 'Untitled show',
              listing: announcementTarget.listing,
            },
            watchedSet.has(announcementTarget.id),
          );
        }}
        onMarkTicketed={() => {
          if (!announcementTarget) return;
          if (targetIsDatePickingRun && targetPerformanceDates.length > 1) {
            setPickDateOpen(true);
            return;
          }
          // A run that names none of its nights: nobody knows which one it is.
          const unnamed = targetIsDatePickingRun && targetPerformanceDates.length === 0;
          navigateToAddForm(announcementTarget, unnamed ? '' : toDateHint(announcementTarget.date));
        }}
      />
      {performanceWatch.sheet}
      {targetIsDatePickingRun && announcementTarget && (
        <PickPerformanceDateSheet
          open={pickDateOpen}
          onClose={() => setPickDateOpen(false)}
          title={announcementTarget.headlinerName ?? 'Pick a date'}
          performanceDates={targetPerformanceDates}
          onPick={(date) => navigateToAddForm(announcementTarget, date)}
        />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Header pieces
// ---------------------------------------------------------------------------

/**
 * A 44pt round, filled seat for a header icon action. The shared actions
 * (filter, search, Me) render bare icons with a 12pt hitSlop; this gives
 * them the Datebook filled button look without changing those components.
 */
function RoundAction({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    // Liquid Glass disc on iOS 26+, the filled disc elsewhere.
    <GlassSurface interactive fallbackColor={tokens.colors.surfaceRaised} style={styles.roundAction}>
      {children}
    </GlassSurface>
  );
}

/** Filled pill with an optional count; ink when active. 36pt tall, 44pt with its hitSlop. */
function Pill({
  label,
  count,
  active,
  onPress,
  maxWidth,
  idleColor,
}: {
  label: string;
  count: number;
  active: boolean;
  onPress: () => void;
  maxWidth?: number;
  /** Fill when not active; defaults to surfaceRaised. */
  idleColor?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label} (${count})`}
      style={({ pressed }) => [
        styles.pill,
        maxWidth ? { maxWidth } : null,
        {
          backgroundColor: active
            ? colors.ink
            : pressed
              ? colors.surfaceHover
              : (idleColor ?? colors.surfaceRaised),
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[styles.pillLabel, { color: active ? colors.bg : colors.ink }]}
      >
        {label}
      </Text>
      <Text style={[styles.pillCount, { color: active ? colors.bg : colors.muted }]}>
        {count.toLocaleString()}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Cluster marker
// ---------------------------------------------------------------------------

// How long an Android marker keeps tracking view changes after its content
// changes before freezing back into a static bitmap. Long enough to span
// the first few layout/paint frames (including a custom-font resolve);
// short enough that pan/zoom perf isn't dragged down by 60 live markers.
const ANDROID_MARKER_TRACK_MS = 500;

/**
 * One cluster pin: a disc in the kind's ink, ringed in the page bg, with the
 * show count on it (lib/map-pin.ts says why ink rather than the solid kind
 * colour). A selected pin gains an accent ring and an outer ink ring.
 *
 * `tracksViewChanges` needs platform-specific handling. On Android, Google
 * Maps rasterises a custom marker view into a bitmap the moment
 * `tracksViewChanges` is false; with it hardcoded false the snapshot fires
 * on mount, often before the disc and count have painted. So Android tracks
 * view changes briefly on mount and whenever the content changes (count,
 * colour, selection), then freezes back to a bitmap so pan/zoom stays cheap.
 * On iOS tracking stays permanently off — live marker views churning is
 * exactly what destabilised Apple Maps on the Discoverable layer.
 */
function ClusterMarker({
  cluster,
  fill,
  label,
  ring,
  selected,
  accentRing,
  inkRing,
  onPress,
}: {
  cluster: Cluster;
  fill: string;
  label: string;
  ring: string;
  selected: boolean;
  accentRing: string;
  inkRing: string;
  onPress: (cluster: Cluster) => void;
}): React.JSX.Element {
  const d = pinDiameter(cluster.count);
  const outer = pinFootprint(cluster.count, selected);
  const [tracksViewChanges, setTracksViewChanges] = React.useState(
    Platform.OS === 'android',
  );
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    setTracksViewChanges(true);
    const timer = setTimeout(
      () => setTracksViewChanges(false),
      ANDROID_MARKER_TRACK_MS,
    );
    return () => clearTimeout(timer);
  }, [cluster.count, fill, selected]);
  const disc = (
    <View
      style={[
        styles.pinDisc,
        { width: d, height: d, borderRadius: d / 2, backgroundColor: fill },
      ]}
    >
      {pinShowsCount(cluster.count) && (
        <Text
          style={[
            styles.pinCount,
            { color: label, fontSize: pinCountFontSize(cluster.count) },
          ]}
        >
          {cluster.count}
        </Text>
      )}
    </View>
  );
  return (
    <Marker
      coordinate={{ latitude: cluster.lat, longitude: cluster.lng }}
      onPress={() => onPress(cluster)}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={tracksViewChanges}
    >
      <View
        style={[
          styles.pinRing,
          {
            width: outer,
            height: outer,
            borderRadius: outer / 2,
            backgroundColor: selected ? inkRing : ring,
          },
        ]}
      >
        {selected ? (
          <View
            style={[
              styles.pinRing,
              {
                width: d + 2 * PIN_SELECTED_ACCENT_RING,
                height: d + 2 * PIN_SELECTED_ACCENT_RING,
                borderRadius: d / 2 + PIN_SELECTED_ACCENT_RING,
                backgroundColor: accentRing,
              },
            ]}
          >
            {disc}
          </View>
        ) : (
          disc
        )}
      </View>
    </Marker>
  );
}

// ---------------------------------------------------------------------------
// Inspector contents
// ---------------------------------------------------------------------------

function ClusterSheetContents({
  cluster,
  onClose,
  layer,
  venueFilter,
  onVenueFilterChange,
  fitContent,
  onAnnouncementPress,
  onZoomIn,
}: {
  cluster: Cluster;
  onClose: () => void;
  layer: MapMode;
  /** `all`, or the venue id an aggregate is narrowed to. Owned by the screen. */
  venueFilter: 'all' | string;
  onVenueFilterChange: (next: 'all' | string) => void;
  /** Tablet panel: size to the content and scroll the list past the panel's max height. */
  fitContent: boolean;
  onAnnouncementPress: (show: MapShow) => void;
  onZoomIn: () => void;
}): React.JSX.Element {
  const { tokens, mode } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  // Soft controls on the `float` panel: surfaceRaised reads on white, but in
  // dark it is within a shade of float (#23252D on #262830), so step down to
  // surface there.
  const soft = mode === 'dark' ? colors.surface : colors.surfaceRaised;

  const isAggregate = cluster.venues.length > 1;

  // Venue filter for an aggregate: `all` shows every venue in the cluster;
  // a venue id narrows the list to that one.
  const activeVenue =
    venueFilter === 'all'
      ? null
      : (cluster.venues.find((v) => v.venueId === venueFilter) ?? null);

  // When a single venue is in focus (single-venue cluster, or an aggregate
  // narrowed to one venue) the header reads as that venue and rows omit the
  // venue line. Otherwise the header summarises the area.
  const focusVenue = isAggregate ? activeVenue : cluster.venues[0]!;
  const showVenueLine = isAggregate && !activeVenue;

  // Past visits read newest-first; upcoming / discoverable shows read
  // soonest-first so the next thing to happen sits at the top.
  const sortedShows = React.useMemo(() => {
    const source = activeVenue
      ? activeVenue.shows.map((s) => ({ show: s, venue: activeVenue }))
      : cluster.venues.flatMap((v) => v.shows.map((s) => ({ show: s, venue: v })));
    return source.sort((a, b) => {
      const ad = a.show.date ? new Date(a.show.date).getTime() : 0;
      const bd = b.show.date ? new Date(b.show.date).getTime() : 0;
      return layer === 'past' ? bd - ad : ad - bd;
    });
  }, [cluster, activeVenue, layer]);

  const totalSpent = sortedShows.reduce((acc, { show }) => {
    const n = toNumber(show.pricePaid);
    return acc + (n && n > 0 ? n : 0);
  }, 0);
  const uniqueArtists = new Set(
    sortedShows
      .map(({ show }) => show.headlinerName)
      .filter((n): n is string => Boolean(n)),
  ).size;

  // Header copy. A focused venue shows its own city/state; an unfiltered
  // aggregate summarises the spread of cities it covers.
  const cities = Array.from(
    new Set(
      cluster.venues.map((v) => v.city).filter((c): c is string => Boolean(c)),
    ),
  );
  const areaLine =
    cities.length === 1
      ? cities[0]!
      : cities.length > 1
        ? `${cities.length} cities`
        : '';
  const focusLocationLine = focusVenue
    ? [focusVenue.city, focusVenue.stateRegion].filter(Boolean).join(', ')
    : '';
  const locationLine = focusVenue ? focusLocationLine : areaLine;

  const venueChips = [
    { id: 'all' as const, name: 'All venues', count: cluster.count },
    ...cluster.venues
      .slice()
      .sort((a, b) => b.shows.length - a.shows.length)
      .map((v) => ({ id: v.venueId, name: v.name, count: v.shows.length })),
  ];

  return (
    <View style={fitContent ? styles.inspectorFit : styles.inspectorFill}>
      <View style={styles.inspectorHeader}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.inspectorEyebrow, { color: colors.muted }]}>
            {showVenueLine ? 'This area' : 'Selected'}
          </Text>
          {focusVenue ? (
            <Pressable
              onPress={() => {
                onClose();
                router.push(`/venues/${focusVenue.venueId}`);
              }}
              accessibilityRole="link"
              accessibilityLabel={`Open ${focusVenue.name}`}
              hitSlop={4}
              style={({ pressed }) => [pressed && { opacity: 0.6 }]}
            >
              <Text
                testID="map-inspector-title"
                style={[styles.inspectorTitle, { color: colors.ink }]}
                numberOfLines={2}
              >
                {focusVenue.name}
              </Text>
            </Pressable>
          ) : (
            <Text
              testID="map-inspector-title"
              style={[styles.inspectorTitle, { color: colors.ink }]}
              numberOfLines={2}
            >
              {cluster.venues.length} venues
            </Text>
          )}
          {locationLine.length > 0 && (
            <Text style={[styles.inspectorLocation, { color: colors.muted }]} numberOfLines={1}>
              {locationLine}
            </Text>
          )}
        </View>
        <Pressable
          onPress={onClose}
          testID="map-inspector-close"
          accessibilityRole="button"
          accessibilityLabel="Close venue details"
          style={({ pressed }) => [
            styles.closeButton,
            { backgroundColor: pressed ? colors.surfaceHover : soft },
          ]}
        >
          <X size={18} color={colors.ink} strokeWidth={2} />
        </Pressable>
      </View>

      {/* Venue filter rail — only for aggregates. Scopes the show list to
          one venue inside the cluster. */}
      {isAggregate && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.venueFilterScroll}
          contentContainerStyle={styles.venueFilterRail}
        >
          {venueChips.map((chip) => (
            <Pill
              key={chip.id}
              label={chip.name}
              count={chip.count}
              active={chip.id === venueFilter}
              onPress={() => onVenueFilterChange(chip.id)}
              maxWidth={220}
              idleColor={soft}
            />
          ))}
        </ScrollView>
      )}

      <View style={styles.statRow}>
        {showVenueLine && <Stat label="Venues" value={String(cluster.venues.length)} />}
        <Stat label="Shows" value={String(sortedShows.length)} />
        <Stat label="Artists" value={String(uniqueArtists)} />
        {!showVenueLine && (
          <Stat
            label="Spent"
            value={totalSpent > 0 ? `$${Math.round(totalSpent)}` : '—'}
          />
        )}
      </View>

      {isAggregate && (
        <Pressable
          onPress={onZoomIn}
          accessibilityRole="button"
          accessibilityLabel="Zoom in to separate these venues on the map"
          style={({ pressed }) => [
            styles.zoomButton,
            { backgroundColor: pressed ? colors.surfaceHover : soft },
          ]}
        >
          <ZoomIn size={16} color={colors.ink} strokeWidth={2} />
          <Text style={[styles.zoomButtonLabel, { color: colors.ink }]}>
            Zoom in on map
          </Text>
        </Pressable>
      )}

      <View style={styles.visitsHeader}>
        <Text style={[styles.visitsTitle, { color: colors.ink }]}>
          {layer === 'past' && !showVenueLine ? 'All visits' : 'Shows'}
          <Text style={{ color: colors.muted }}> {sortedShows.length}</Text>
        </Text>
        <Text style={[styles.visitsOrder, { color: colors.muted }]}>
          {visitsOrderLabel(layer)}
        </Text>
      </View>

      <ScrollView
        style={fitContent ? styles.visitsFit : styles.visitsFill}
        contentContainerStyle={styles.visitsContent}
      >
        {sortedShows.map(({ show, venue }) => {
          const price = formatPrice(show.pricePaid);
          const date = formatDate(show.date ?? null);
          // Discoverable rows are announcements, not saved shows — there
          // is no `/show/<id>` to open (it 404s with "Show not found").
          // They open the Discover action sheet instead.
          const isAnnouncement = show.state === 'discoverable';
          const goToShow = () => {
            onClose();
            if (isAnnouncement) {
              onAnnouncementPress(show);
              return;
            }
            router.push(`/show/${show.id}`);
          };
          const goToArtist = show.headlinerId
            ? () => {
                onClose();
                router.push(`/artists/${show.headlinerId}`);
              }
            : null;
          const secondLine = showVenueLine ? venue.name : show.seat;
          return (
            <Pressable
              key={show.id}
              onPress={goToShow}
              accessibilityRole={isAnnouncement ? 'button' : 'link'}
              accessibilityLabel={
                isAnnouncement
                  ? rowAccessibilityLabel({
                      title: show.headlinerName ?? 'Untitled show',
                      kind: show.kind,
                      date: toDateHint(show.date),
                      venueName: venue.name,
                    })
                  : `Open show on ${date || 'unknown date'}`
              }
              style={({ pressed }) => [
                styles.visitRow,
                { borderTopColor: colors.rule },
                pressed && { backgroundColor: colors.surfaceHover },
              ]}
            >
              <View style={styles.visitDateCol}>
                <View
                  style={[styles.kindDot, { backgroundColor: tokens.kindInk(show.kind) }]}
                />
                <Text style={[styles.visitDate, { color: colors.muted }]} numberOfLines={1}>
                  {date || '—'}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  onPress={goToArtist ?? undefined}
                  accessibilityRole={goToArtist ? 'link' : undefined}
                  accessibilityLabel={
                    goToArtist ? `Open ${show.headlinerName ?? 'artist'}` : undefined
                  }
                  style={[styles.visitArtist, { color: colors.ink }]}
                  numberOfLines={1}
                >
                  {show.headlinerName ?? 'Untitled show'}
                </Text>
                {secondLine ? (
                  <Text style={[styles.visitSecond, { color: colors.muted }]} numberOfLines={1}>
                    {secondLine}
                  </Text>
                ) : null}
              </View>
              {price && (
                <Text style={[styles.visitPrice, { color: colors.ink }]}>{price}</Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <View style={[styles.statCell, { backgroundColor: tokens.colors.surface }]}>
      <Text style={[styles.statLabel, { color: tokens.colors.muted }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.statValue, { color: tokens.colors.ink }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { paddingHorizontal: 16, paddingTop: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerTitles: { flex: 1, minWidth: 0 },
  title: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
  subtitle: { fontFamily: 'Figtree 500', fontSize: 14, lineHeight: 18, marginTop: 2 },
  offMap: { marginTop: 6, textDecorationLine: 'underline' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  roundAction: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeScroll: { flexGrow: 0, flexShrink: 0 },
  modeStrip: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  modeDivider: { width: 1, height: 20 },
  pill: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pillLabel: { fontFamily: 'Figtree 600', fontSize: 14, flexShrink: 1 },
  pillCount: { fontFamily: 'Figtree 500', fontSize: 14, fontVariant: ['tabular-nums'] },
  pinRing: { alignItems: 'center', justifyContent: 'center' },
  pinDisc: { alignItems: 'center', justifyContent: 'center' },
  pinCount: { fontFamily: 'Figtree 800', fontVariant: ['tabular-nums'] },
  focusScroll: { position: 'absolute', top: 12, left: 0, right: 0, flexGrow: 0 },
  focusRail: { paddingHorizontal: 12, gap: 6, flexDirection: 'row' },
  focusChip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 220,
  },
  // The solid (non-glass) chip's ring and lift; glass brings its own edge.
  focusChipSolid: {
    borderWidth: StyleSheet.hairlineWidth,
    ...FLOAT_SHADOW,
  },
  focusLabel: { fontFamily: 'Figtree 600', fontSize: 14, flexShrink: 1 },
  inspectorArea: { flex: 1 },
  inspectorFill: { flex: 1, minHeight: 0 },
  inspectorFit: { flexShrink: 1, minHeight: 0 },
  inspectorHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 8,
  },
  inspectorEyebrow: { fontFamily: 'Figtree 600', fontSize: 12, lineHeight: 16 },
  inspectorTitle: {
    fontFamily: 'Figtree 800',
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: 20 * -0.02,
  },
  inspectorLocation: { fontFamily: 'Figtree 500', fontSize: 14, lineHeight: 18, marginTop: 2 },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // A horizontal ScrollView is a flex child and would otherwise stretch to
  // fill the column's free space; pin it to its content height.
  venueFilterScroll: { flexGrow: 0, flexShrink: 0 },
  venueFilterRail: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  statRow: { flexDirection: 'row', gap: 6, paddingHorizontal: 16 },
  statCell: {
    flex: 1,
    minWidth: 0,
    borderRadius: RADII.sm,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  statLabel: { fontFamily: 'Figtree 600', fontSize: 12, lineHeight: 16 },
  statValue: {
    fontFamily: 'Figtree 800',
    fontSize: 16,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  zoomButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    minHeight: 44,
    borderRadius: RADII.pill,
  },
  zoomButtonLabel: { fontFamily: 'Figtree 700', fontSize: 14 },
  visitsHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  visitsTitle: { fontFamily: 'Figtree 800', fontSize: 16, lineHeight: 20 },
  visitsOrder: { fontFamily: 'Figtree 500', fontSize: 12 },
  visitsFill: { flex: 1 },
  visitsFit: { flexGrow: 0, flexShrink: 1 },
  visitsContent: { paddingHorizontal: 16, paddingBottom: 16 },
  visitRow: {
    flexDirection: 'row',
    minHeight: 48,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    gap: 10,
  },
  visitDateCol: { width: 104, flexDirection: 'row', alignItems: 'center', gap: 6 },
  kindDot: { width: 6, height: 6, borderRadius: RADII.pill },
  visitDate: {
    fontFamily: 'Figtree 500',
    fontSize: 14,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  visitArtist: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 18 },
  visitSecond: { fontFamily: 'Figtree 500', fontSize: 12, lineHeight: 16, marginTop: 1 },
  visitPrice: { fontFamily: 'Figtree 600', fontSize: 14, fontVariant: ['tabular-nums'] },
});
