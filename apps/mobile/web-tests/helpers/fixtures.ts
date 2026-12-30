import { daysFromToday } from '../fixture-dates';
import type { TestSession } from './session';

// Mocked tRPC records for the size-class audit (size-classes.spec.ts). One
// id per `[id]` route; every screen M2 to M19 gets enough data to render its
// populated branch, so the overflow check has real rows to measure.

export const AUDIT_SESSION: TestSession = {
  token: 'size-class-token',
  user: {
    id: 'size-class-user',
    email: 'size-class@showbook.dev',
    name: 'Size Class Tester',
    image: null,
  },
};

export const IDS = {
  show: 'sb-show-midnight',
  upcomingShow: 'sb-show-wet-leg',
  venue: 'sb-venue-fox',
  performer: 'sb-performer-midnight',
  song: 'sb-song-sunset',
  media: 'sb-media-1',
} as const;

export const VENUE = {
  id: IDS.venue,
  name: 'Fox Theater',
  city: 'Oakland',
  stateRegion: 'CA',
  country: 'US',
  latitude: 37.808,
  longitude: -122.272,
  googlePlaceId: null,
  photoUrl: null,
};

type Performer = { id: string; name: string; imageUrl: string | null };

/** A show row in the `shows.list` / `shows.detail` shape. */
export function showRow(opts: {
  id: string;
  kind?: string;
  state?: string;
  date: string;
  endDate?: string | null;
  productionName?: string | null;
  venue?: Record<string, unknown>;
  performers: Performer[];
  setlists?: Record<string, unknown> | null;
  notes?: string | null;
}) {
  return {
    id: opts.id,
    userId: AUDIT_SESSION.user.id,
    kind: opts.kind ?? 'concert',
    state: opts.state ?? 'past',
    date: opts.date,
    endDate: opts.endDate ?? null,
    seat: 'GA',
    pricePaid: '55',
    ticketCount: 1,
    productionName: opts.productionName ?? null,
    coverImageUrl: null,
    tourName: null,
    notes: opts.notes ?? null,
    rating: null,
    source: 'manual',
    ticketmasterId: null,
    ticketUrl: null,
    createdAt: '2026-04-01T18:00:00.000Z',
    updatedAt: '2026-05-10T18:00:00.000Z',
    venue: opts.venue ?? VENUE,
    showPerformers: opts.performers.map((performer, i) => ({
      showId: opts.id,
      performerId: performer.id,
      role: i === 0 ? 'headliner' : 'support',
      sortOrder: i,
      characterName: null,
      performer,
    })),
    setlists: opts.setlists ?? null,
  };
}

/** `count` songs in one main set, keyed by performer id. */
export function setlistOf(performerId: string, count: number, title = (i: number) => `Song ${i}`) {
  return {
    [performerId]: {
      sections: [
        {
          kind: 'set',
          songs: Array.from({ length: count }, (_, i) => ({ title: title(i + 1) })),
        },
      ],
    },
  };
}

const MIDNIGHT: Performer = { id: IDS.performer, name: 'The Midnight', imageUrl: null };

export const PAST_SHOW = showRow({
  id: IDS.show,
  date: '2026-05-09',
  performers: [MIDNIGHT, { id: 'sb-performer-nightly', name: 'Nightly', imageUrl: null }],
  setlists: setlistOf(IDS.performer, 12, (i) => (i === 1 ? 'Sunset' : `Track ${i}`)),
  notes: 'Second row, great sound.',
});

export const UPCOMING_SHOW = {
  ...showRow({
    id: IDS.upcomingShow,
    state: 'ticketed',
    date: daysFromToday(21),
    performers: [{ id: 'sb-performer-wet-leg', name: 'Wet Leg', imageUrl: null }],
  }),
  ticketUrl: 'https://www.ticketmaster.com/event/sb-size-class',
};

// A 1x1 transparent PNG, so the media grid and viewer have an image to lay
// out without any outbound fetch.
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export const MEDIA_ITEM = {
  id: IDS.media,
  showId: IDS.show,
  mediaType: 'photo',
  status: 'ready',
  mimeType: 'image/png',
  bytes: 1024,
  width: 1200,
  height: 800,
  durationMs: null,
  caption: 'From the floor',
  sortOrder: 0,
  createdAt: '2026-05-10T18:00:00.000Z',
  performerIds: [IDS.performer],
  urls: { thumb: PIXEL, card: PIXEL, full: PIXEL, source: PIXEL },
};

export function venueDetail(venue: typeof VENUE | Record<string, unknown> = VENUE) {
  return {
    ...venue,
    addressLine: null,
    zip: null,
    ticketmasterId: null,
    timezone: null,
    capacity: null,
    slug: 'fox-theater',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    isFollowed: true,
    userShowCount: 1,
    upcomingCount: 0,
  };
}

export const PERFORMER_DETAIL = {
  id: IDS.performer,
  name: 'The Midnight',
  imageUrl: null,
  musicbrainzId: null,
  ticketmasterAttractionId: null,
  spotifyArtistId: null,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
  isFollowed: true,
  showCount: 1,
  firstSeen: '2026-05-09',
  lastSeen: '2026-05-09',
};

export const SONG_DETAIL = {
  song: {
    id: IDS.song,
    title: 'Sunset',
    performerId: IDS.performer,
    performerName: 'The Midnight',
    spotifyTrackId: null,
    firstKnownPerformance: '2016-03-01',
  },
  timesHeard: 1,
  firstHeard: { showId: IDS.show, date: '2026-05-09', venueName: 'Fox Theater', venueCity: 'Oakland' },
  lastHeard: { showId: IDS.show, date: '2026-05-09', venueName: 'Fox Theater', venueCity: 'Oakland' },
  timeline: [
    {
      showId: IDS.show,
      date: '2026-05-09',
      sectionIndex: 0,
      songIndex: 0,
      isEncore: false,
      role: 'core',
      venueName: 'Fox Theater',
      venueCity: 'Oakland',
    },
  ],
  rarity: { corpusHits: 14, corpusTotal: 22, fractionPct: 64 },
};

export const PREFERENCES = {
  regions: [],
  notifications: { email: false, push: false },
  emailDigest: { enabled: false },
};

export const ANNOUNCEMENT = {
  id: 'sb-announcement-1',
  showDate: daysFromToday(60),
  kind: 'concert',
  headliner: 'The Midnight',
  productionName: null,
  support: [],
  headlinerPerformerId: IDS.performer,
  supportPerformerIds: [],
  venue: { id: IDS.venue, name: 'Fox Theater', city: 'Oakland' },
  venueId: IDS.venue,
  onSaleDate: daysFromToday(-5),
  onSaleStatus: 'on_sale',
  sourceUrl: null,
};

/** Base stubs for every audited route. A route's own `stubs` win. */
export const AUDIT_STUBS: Record<string, unknown> = {
  'shows.list': [PAST_SHOW, UPCOMING_SHOW],
  'shows.detail': PAST_SHOW,
  'shows.listForMap': [
    {
      id: IDS.show,
      kind: 'concert',
      state: 'past',
      date: '2026-05-09',
      seat: 'GA',
      pricePaid: '55',
      ticketCount: 1,
      venue: VENUE,
      headlinerName: 'The Midnight',
    },
  ],
  'shows.songBadges': { badges: {}, titleToSongId: {} },
  'setlistIntel.trackPreviewsForShow': { previews: {} },
  'media.listForShow': [MEDIA_ITEM],
  'media.listForVenue': [],
  'media.listForPerformer': [],
  'media.getQuota': null,
  'venues.detail': venueDetail(),
  'venues.userShows': [PAST_SHOW],
  'venues.upcomingAnnouncements': [],
  'venues.list': [],
  'venues.followed': [],
  'performers.detail': PERFORMER_DETAIL,
  'performers.userShows': [PAST_SHOW],
  'performers.upcomingAnnouncements': [],
  'performers.list': [],
  'performers.followed': [],
  'songs.byId': SONG_DETAIL,
  'preferences.get': PREFERENCES,
  'spotify.connectionStatus': { connected: false, enabled: true },
  // Both per-account switches on, so the Spotify integration screen and
  // the Me row render (they are left out without the Spotify switch).
  'account.access': { gmail: true, spotify: true },
  'admin.amIAdmin': false,
  'discover.watchedAnnouncementIds': [],
  'discover.savedShows': [],
  'discover.followedFeed': { items: [ANNOUNCEMENT], nextCursor: null },
  'discover.followedArtistsFeed': { items: [ANNOUNCEMENT], nextCursor: null },
  'discover.nearbyFeed': { items: [], hasRegions: false, nextCursors: {} },
  'discover.mapFeed': [],
  // useIngestPolling reads `.length` off each list; the feed-shaped
  // `discover.*` fallback would crash Discover into the error boundary.
  'discover.ingestStatus': { venueIds: [], performerIds: [], regionIds: [] },
  'setlistIntel.predictedFestivalSetlists': { entries: [] },
};
