import type { Page, Request } from '@playwright/test';
import { daysFromToday } from './fixture-dates';

// tRPC fixtures for the catalog screens (Venues, Artists, Songs, Search):
// one stub for every procedure those screens read, with the long-content
// cases from the plan's Review Focus #3 mixed in (a 60-character name, a
// venue with no city). Shared by catalog.spec.ts (control reachability at
// each width class) and catalog-screenshots.spec.ts (before/after capture).

export const VENUE_ID = '00000000-0000-4000-8000-000000000101';
export const VENUE_NO_CITY_ID = '00000000-0000-4000-8000-000000000102';
export const ARTIST_ID = '00000000-0000-4000-8000-000000000201';
export const SONG_ID = '00000000-0000-4000-8000-000000000301';
const SHOW_A = '00000000-0000-4000-8000-000000000401';
const SHOW_B = '00000000-0000-4000-8000-000000000402';
const SHOW_C = '00000000-0000-4000-8000-000000000403';

export const LONG_NAME = 'The Extraordinarily Long Named Ensemble And Their Orchestra';

export const TEST_SESSION = {
  token: 'catalog-spec-token',
  user: {
    id: 'catalog-spec-user',
    email: 'catalog@showbook.dev',
    name: 'Catalog Spec',
    image: null,
  },
};

const iso = (n: number): string => daysFromToday(n);
const stamp = new Date(0).toISOString();

const venueRows = [
  { id: VENUE_ID, name: 'Bottom of the Hill', city: 'San Francisco', stateRegion: 'CA', past: 2, future: 1, followed: true },
  { id: '00000000-0000-4000-8000-000000000103', name: 'The Castro Theatre', city: 'San Francisco', stateRegion: 'CA', past: 6, future: 0, followed: true },
  { id: '00000000-0000-4000-8000-000000000104', name: 'Fox Theater', city: 'Oakland', stateRegion: 'CA', past: 5, future: 0, followed: false },
  { id: VENUE_NO_CITY_ID, name: 'Warehouse Pop-up', city: '', stateRegion: null, past: 1, future: 0, followed: false },
  { id: '00000000-0000-4000-8000-000000000105', name: `${LONG_NAME} Hall`, city: 'Brooklyn', stateRegion: 'NY', past: 1, future: 0, followed: false },
  { id: '00000000-0000-4000-8000-000000000106', name: 'The Independent', city: 'San Francisco', stateRegion: 'CA', past: 3, future: 0, followed: false },
  { id: '00000000-0000-4000-8000-000000000107', name: 'Great American Music Hall', city: 'San Francisco', stateRegion: 'CA', past: 3, future: 0, followed: false },
];

const venuesList = venueRows.map((v) => ({
  id: v.id,
  name: v.name,
  city: v.city,
  stateRegion: v.stateRegion,
  photoUrl: null,
  googlePlaceId: null,
  pastShowsCount: v.past,
  futureShowsCount: v.future,
  isFollowed: v.followed,
}));

const venuesFollowed = [
  ...venueRows.filter((v) => v.followed).map((v) => ({
    id: v.id,
    name: v.name,
    city: v.city,
    stateRegion: v.stateRegion,
    photoUrl: null,
    googlePlaceId: null,
  })),
  {
    id: '00000000-0000-4000-8000-000000000108',
    name: 'Cobb’s Comedy Club',
    city: 'San Francisco',
    stateRegion: 'CA',
    photoUrl: null,
    googlePlaceId: null,
  },
];

function venueDetail(id: string): unknown {
  const row = venueRows.find((v) => v.id === id) ?? venueRows[0]!;
  return {
    id: row.id,
    name: row.name,
    canonicalName: row.name,
    city: row.city,
    stateRegion: row.stateRegion,
    country: 'US',
    photoUrl: null,
    googlePlaceId: 'place-1',
    latitude: 37.765,
    longitude: -122.396,
    addressLine: null,
    zip: null,
    ticketmasterId: null,
    timezone: null,
    capacity: null,
    slug: 'venue',
    createdAt: stamp,
    updatedAt: stamp,
    isFollowed: row.followed,
    userShowCount: row.past + row.future,
    upcomingCount: 3,
  };
}

const venueShape = {
  id: VENUE_ID,
  name: 'Bottom of the Hill',
  city: 'San Francisco',
  stateRegion: 'CA',
  country: 'US',
};

const upcoming = [
  {
    id: '00000000-0000-4000-8000-000000000501',
    kind: 'concert',
    headliner: 'Pllush',
    headlinerPerformerId: ARTIST_ID,
    support: ['Cindy'],
    supportPerformerIds: [],
    productionName: null,
    showDate: iso(12),
    runStartDate: null,
    runEndDate: null,
    performanceDates: null,
    onSaleDate: null,
    onSaleStatus: 'on_sale',
    source: 'ticketmaster',
    sourceEventId: 'tm-1',
    ticketUrl: 'https://www.ticketmaster.com/event/1',
    venueId: VENUE_ID,
    venue: venueShape,
  },
  {
    id: '00000000-0000-4000-8000-000000000502',
    kind: 'comedy',
    headliner: LONG_NAME,
    headlinerPerformerId: null,
    support: null,
    supportPerformerIds: [],
    productionName: null,
    showDate: iso(30),
    runStartDate: null,
    runEndDate: null,
    performanceDates: null,
    onSaleDate: null,
    onSaleStatus: 'presale',
    source: 'ticketmaster',
    sourceEventId: 'tm-2',
    ticketUrl: null,
    venueId: VENUE_ID,
    venue: venueShape,
  },
  {
    id: '00000000-0000-4000-8000-000000000503',
    kind: 'theatre',
    headliner: 'Rogue Wave',
    headlinerPerformerId: null,
    support: null,
    supportPerformerIds: [],
    productionName: null,
    showDate: iso(60),
    runStartDate: null,
    runEndDate: null,
    performanceDates: null,
    onSaleDate: null,
    onSaleStatus: 'announced',
    source: 'ticketmaster',
    sourceEventId: 'tm-3',
    ticketUrl: 'https://www.ticketmaster.com/event/3',
    venueId: VENUE_ID,
    venue: venueShape,
  },
];

export function userShow(id: string, date: string, state: string, headliner: string): unknown {
  return {
    id,
    kind: 'concert',
    state,
    date,
    endDate: null,
    seat: 'General admission',
    pricePaid: null,
    ticketUrl: state === 'past' ? null : 'https://www.ticketmaster.com/event/9',
    productionName: null,
    venueId: VENUE_ID,
    venue: venueShape,
    showPerformers: [
      {
        role: 'headliner',
        sortOrder: 0,
        performer: { id: ARTIST_ID, name: headliner, imageUrl: null },
      },
    ],
  };
}

const userShows = [
  userShow(SHOW_A, iso(20), 'ticketed', 'Japanese Breakfast'),
  userShow(SHOW_B, iso(-400), 'past', 'Big Thief'),
  userShow(SHOW_C, iso(-1400), 'past', LONG_NAME),
];

const performersList = [
  { id: ARTIST_ID, name: 'Wolf Parade', showCount: 3, lastSeen: iso(-300), followed: true },
  { id: '00000000-0000-4000-8000-000000000202', name: 'Sylvan Esso', showCount: 2, lastSeen: iso(-500), followed: true },
  { id: '00000000-0000-4000-8000-000000000203', name: LONG_NAME, showCount: 1, lastSeen: iso(-900), followed: false },
  { id: '00000000-0000-4000-8000-000000000204', name: 'Fred Armisen', showCount: 1, lastSeen: iso(-40), followed: false },
  { id: '00000000-0000-4000-8000-000000000205', name: 'Japanese Breakfast', showCount: 1, lastSeen: iso(-200), followed: true },
  { id: '00000000-0000-4000-8000-000000000206', name: 'Big Thief', showCount: 2, lastSeen: iso(-700), followed: false },
].map((p) => ({
  id: p.id,
  name: p.name,
  imageUrl: null,
  showCount: p.showCount,
  lastSeen: p.lastSeen,
  isFollowed: p.followed,
}));

const performersFollowed = [
  { id: '00000000-0000-4000-8000-000000000207', name: 'Jeff Arcuri', imageUrl: null },
];

const performerDetail = {
  id: ARTIST_ID,
  name: 'Wolf Parade',
  imageUrl: null,
  spotifyArtistId: 'spotify-wolf-parade',
  musicbrainzId: null,
  ticketmasterAttractionId: null,
  isFollowed: true,
  showCount: 3,
  firstSeen: iso(-3600),
  lastSeen: iso(-300),
};

const songDetail = {
  song: {
    id: SONG_ID,
    title: 'You Are a Runner and I Am My Father’s Son',
    performerId: ARTIST_ID,
    performerName: 'Wolf Parade',
  },
  timesHeard: 3,
  firstHeard: { date: iso(-3600), venueName: 'Great American Music Hall', venueCity: 'San Francisco' },
  lastHeard: { date: iso(-300), venueName: 'Fox Theater', venueCity: 'Oakland' },
  rarity: { fractionPct: 42, corpusHits: 21, corpusTotal: 50 },
  timeline: [
    { showId: SHOW_A, date: iso(-300), venueName: 'Fox Theater', venueCity: 'Oakland', isEncore: true },
    { showId: SHOW_B, date: iso(-1900), venueName: 'The Independent', venueCity: 'San Francisco', isEncore: false },
    { showId: SHOW_C, date: iso(-3600), venueName: 'Great American Music Hall', venueCity: 'San Francisco', isEncore: false },
  ],
};

const searchGlobal = {
  shows: [
    { id: SHOW_A, title: 'Wolf Parade', date: iso(-300), kind: 'concert', state: 'past', venueName: 'Fox Theater', venueCity: 'Oakland' },
    { id: SHOW_B, title: LONG_NAME, date: iso(20), kind: 'theatre', state: 'ticketed', venueName: 'Warehouse Pop-up', venueCity: null },
  ],
  performers: [
    { id: ARTIST_ID, name: 'Wolf Parade', imageUrl: null, showCount: 3 },
  ],
  venues: [
    { id: VENUE_ID, name: 'Bottom of the Hill', city: 'San Francisco', showCount: 3 },
    { id: VENUE_NO_CITY_ID, name: 'Warehouse Pop-up', city: null, showCount: 1 },
  ],
};

const futureShows = [
  {
    tmEventId: 'tm-future-1',
    title: 'Wolf Parade',
    date: iso(45),
    kind: 'concert',
    venueName: 'The Fillmore',
    venueCity: 'San Francisco',
    performers: [{ name: 'Wolf Parade', tmAttractionId: 'att-1', imageUrl: null }],
    ticketUrl: 'https://www.ticketmaster.com/wolf-parade-san-francisco/event/1C00TM',
  },
];

const discoverArtists = [
  { id: 'att-wolf-alice', name: 'Wolf Alice', imageUrl: null, mbid: null },
];
const discoverVenues = [
  { id: '00000000-0000-4000-8000-000000000109', name: 'Wolf Trap', city: 'Vienna' },
];

/** The announcement a watch / unwatch POST names. */
function announcementIdOf(request: Request, index: number, isBatch: boolean): string {
  const body = request.postDataJSON() as Record<string, unknown>;
  const entry = (isBatch ? body[String(index)] : body) as { json: { announcementId: string } };
  return entry.json.announcementId;
}

export interface CatalogMockOptions {
  /** The artist's and venue's shows; `shows.updateState` changes them. */
  shows?: { id: string; state: string }[];
  /** Holds back the reply to `shows.updateState`. */
  beforeUpdate?: () => Promise<void>;
  /** Return empty lists for venues / artists (empty-state capture). */
  empty?: boolean;
}

function inputFor(url: URL, index: number, isBatch: boolean): Record<string, unknown> {
  const raw = url.searchParams.get('input');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, { json?: unknown }>;
    const entry = isBatch ? parsed[String(index)] : (parsed as { json?: unknown });
    return (entry?.json as Record<string, unknown>) ?? {};
  } catch {
    return {};
  }
}

/** Route every tRPC call the catalog screens make to the fixtures above. */
export async function mockCatalogTrpc(page: Page, opts: CatalogMockOptions = {}): Promise<void> {
  // Watching an announcement sticks, as on the server: every later
  // `watchedAnnouncementIds` read has to agree with the taps before it.
  const watched = new Set<string>();
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const path = (url.pathname.split('/api/trpc/')[1] ?? '').split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? path.split(',') : [path];
    if (procedures.includes('shows.updateState')) await opts.beforeUpdate?.();
    const results = procedures.map((proc, i) => {
      const input = inputFor(url, i, isBatch);
      const json = ((): unknown => {
        switch (proc) {
          case 'venues.list':
            return opts.empty ? [] : venuesList;
          case 'venues.followed':
            return opts.empty ? [] : venuesFollowed;
          case 'venues.detail':
            return venueDetail(String(input.venueId ?? VENUE_ID));
          case 'venues.upcomingAnnouncements':
          case 'performers.upcomingAnnouncements':
            return upcoming;
          case 'venues.userShows':
          case 'performers.userShows':
            return opts.shows ?? userShows;
          case 'shows.updateState': {
            const body = route.request().postData() ?? '';
            const row = opts.shows?.find((r) => body.includes(r.id));
            if (row) row.state = /"newState":"(\w+)"/.exec(body)![1]!;
            return {};
          }
          case 'performers.list':
            return opts.empty ? [] : performersList;
          case 'performers.followed':
            return opts.empty ? [] : performersFollowed;
          case 'performers.detail':
            return performerDetail;
          case 'songs.byId':
            return songDetail;
          case 'search.global':
            return searchGlobal;
          case 'search.futureShows':
            return futureShows;
          case 'discover.searchArtists':
            return discoverArtists;
          case 'venues.search':
            return discoverVenues;
          case 'discover.watchedAnnouncementIds':
            return [...watched];
          case 'discover.savedShows':
            return [];
          case 'discover.watchlist':
            watched.add(announcementIdOf(route.request(), i, isBatch));
            return { success: true };
          case 'discover.unwatchlist':
            watched.delete(announcementIdOf(route.request(), i, isBatch));
            return { success: true };
          case 'admin.amIAdmin':
            return { isAdmin: true };
          case 'preferences.get':
            return { preferences: { compactMode: false } };
          case 'spotify.connectionStatus':
            return { connected: false };
          // The coverage card is off, as on the live site (venue-coverage.spec.ts has it on).
          case 'venues.coverage':
            return null;
          default:
            return [];
        }
      })();
      return { result: { data: { json } } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

/** Seed the signed-in session the auth gate reads from the SecureStore shim. */
export async function seedSession(page: Page): Promise<void> {
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
  );
}

export interface CatalogRoute {
  name: string;
  path: string;
  ready: RegExp;
  /** Text to type into the search field after load. */
  search?: string;
}

export const CATALOG_ROUTES: CatalogRoute[] = [
  { name: 'venues', path: '/venues', ready: /Bottom of the Hill/ },
  { name: 'venue', path: `/venues/${VENUE_ID}`, ready: /Your shows/i },
  { name: 'artists', path: '/artists', ready: /Wolf Parade/ },
  { name: 'artist', path: `/artists/${ARTIST_ID}`, ready: /Your shows/i },
  { name: 'song', path: `/songs/${SONG_ID}`, ready: /Fox Theater/ },
  { name: 'search', path: '/search', ready: /Bottom of the Hill/, search: 'wolf' },
];

export const WIDTHS = [
  { label: '390', width: 390, height: 844 },
  { label: '820', width: 820, height: 1180 },
  { label: '1366', width: 1366, height: 1024 },
] as const;
