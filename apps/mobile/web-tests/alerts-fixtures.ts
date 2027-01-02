import type { Page, Route } from '@playwright/test';

/**
 * A server for the alert screens: what it is asked to save changes what it
 * answers next, as the real one does. Its rules are tested in packages/api.
 * Fixed in time on March 1, 2027, 9 AM in San Francisco.
 */

export const NOW = '2027-03-01T17:00:00Z';
export const SHOW_ID = '11111111-1111-4111-8111-111111111111';
export const PRESALE_ID = '22222222-2222-4222-8222-222222222222';
const PUBLIC_ID = '33333333-3333-4333-8333-333333333333';
const PT = 'America/Los_Angeles';

export const VENUE_ID = '66666666-6666-4666-8666-666666666666';
const VENUE = {
  id: VENUE_ID, name: 'San Francisco Playhouse', canonicalName: 'San Francisco Playhouse', city: 'San Francisco', stateRegion: 'CA', country: 'US',
  latitude: null, longitude: null, googlePlaceId: null, photoUrl: null, ticketmasterVenueId: null, isFollowed: false, upcomingCount: 0, userShowCount: 0, photoAttribution: null,
};
export const COVERAGE = {
  level: 'productions', source: 'official', checkedAt: '2027-03-01T16:00:00Z', delayed: false, waiting: false, counts: true, timeZone: PT, room: 'San Francisco Playhouse',
  officialUrl: 'https://playhouse.example/season', places: null, suggestion: null as string | null,
};
export const FULL = { kind: 'venues', max: 1, active: [{ id: 'v1', name: 'The Independent' }], wanted: 'San Francisco Playhouse' };
export const PERFORMANCE_ID = '77777777-7777-4777-8777-777777777777';
/** Listed only as a run, as some venues do. */
export const RUN = { runStart: '2027-02-11', runEnd: '2027-04-06', zone: 'PT', officialUrl: 'https://playhouse.example/rent', choices: [] as object[] };
export const CHOICES = [
  { id: PERFORMANCE_ID, localDate: '2027-04-02', localTime: '19:00', room: null },
  { id: '88888888-8888-4888-8888-888888888888', localDate: '2027-04-03', localTime: '13:00', room: null },
];

const SHOW = {
  id: SHOW_ID, userId: 'u1', kind: 'concert', state: 'watching', date: '2027-04-10', endDate: null, coverImageUrl: null,
  rating: null, source: 'ticketmaster', ticketmasterId: null, ticketStatus: null, seat: null, pricePaid: null, ticketCount: 1,
  tourName: null, productionName: null, notes: null, ticketUrl: 'https://tickets.example/north-coast', setlists: null,
  createdAt: NOW, updatedAt: NOW,
  venue: {
    id: 'v1', name: 'The Independent', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: null,
    longitude: null, googlePlaceId: null, photoUrl: null,
  },
  showPerformers: [{ role: 'headliner', sortOrder: 0, characterName: null, performer: { id: 'p1', name: 'North Coast', imageUrl: null } }],
};

const sale = (over: object) => ({
  id: PRESALE_ID, kind: 'presale', name: 'Member presale', startsAt: '2027-03-03T18:00:00Z', endsAt: '2027-03-05T02:00:00Z',
  state: 'upcoming', localTime: '20:00', timeZone: PT, url: null, movedFrom: null, ownProgram: true, reminder: false,
  minutesBefore: null, ...over,
});

export const SALES = {
  sales: [sale({}), sale({ id: PUBLIC_ID, kind: 'public', name: null, startsAt: '2027-03-05T18:00:00Z', endsAt: null, ownProgram: false })],
  nextId: PRESALE_ID, checkedAt: NOW, delayed: false, offSale: false, officialUrl: SHOW.ticketUrl, canRemind: true, hasPhone: true, muted: false, pushOn: true,
};
export const MOVED = {
  ...SALES,
  sales: [sale({ startsAt: '2027-03-03T20:00:00Z', movedFrom: '2027-03-03T18:00:00Z', reminder: true, minutesBefore: 60 }), SALES.sales[1]],
};
export const DELAYED = { ...SALES, delayed: true };
export const OFF_SALE = {
  ...SALES, nextId: null, offSale: true,
  sales: [sale({ id: PUBLIC_ID, kind: 'public', name: null, startsAt: '2027-02-01T18:00:00Z', endsAt: '2027-02-20T18:00:00Z', state: 'ended' })],
};

export const SETTINGS = {
  push: true, dailyEmail: false, follows: true, seenArtists: false, presalePrograms: ['Member Club'], quietStart: '22:00',
  quietEnd: '08:00', timeZone: PT, pushAvailable: true, hasPhone: true, tier: 'pro', passShowId: null,
  show: { id: SHOW_ID, title: 'North Coast', muted: false },
};

export const NOTICE_ID = '44444444-4444-4444-8444-444444444444';
const LISTING_ID = '55555555-5555-4555-8555-555555555555';
export const NOTICE = {
  id: NOTICE_ID, title: 'North Coast', venueId: 'v1', announcementId: LISTING_ID, showId: null,
  words: {
    kicker: 'New date · Just now', title: 'North Coast added Saturday', text: null, where: 'Apr 10 · 8 PM PT · The Independent',
    note: { title: 'Member presale tomorrow', text: 'Mar 3 · 10 AM PT. Your Friday watch stays separate.' },
    why: 'One match · You follow the artist and venue.', action: 'See Saturday',
  },
};
const LISTING = {
  id: LISTING_ID, venueId: 'v1', kind: 'concert', headliner: 'North Coast', headlinerPerformerId: 'p1', supportPerformerIds: null, support: null,
  productionName: null, showDate: '2027-04-10', runStartDate: null, runEndDate: null, performanceDates: null, onSaleDate: null,
  onSaleStatus: 'announced', ticketUrl: 'https://tickets.example/saturday', headlinerImageUrl: null, venue: SHOW.venue,
};

export interface AlertServer {
  sales: unknown;
  settings: unknown;
  notice: unknown;
  coverage: unknown;
  following: boolean;
  /** What a follow is refused with while it names nothing to replace. */
  full: unknown;
  /** Set for a show saved without a date. */
  undated: unknown;
  /** This procedure fails until it is cleared. */
  refuse: string | null;
  /** How often each procedure was answered. */
  asked: Record<string, number>;
  /** Saves wait for this. */
  hold: Promise<void> | null;
  writes: { path: string; input: Record<string, unknown> }[];
}

export async function alertServer(
  page: Page,
  { sales = SALES, settings = SETTINGS }: { sales?: unknown; settings?: unknown } = {},
): Promise<AlertServer> {
  const server: AlertServer = { sales, settings, notice: NOTICE, coverage: COVERAGE, following: false, full: null, undated: null, refuse: null, asked: {}, hold: null, writes: [] };
  await page.clock.setFixedTime(NOW);
  await page.addInitScript((user) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'alerts-token');
    localStorage.setItem('secureStore::showbook.auth.user', user);
    localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    // As drawn in the approved pictures.
    localStorage.setItem('secureStore::showbook.theme.preference', 'dark');
  }, JSON.stringify({ id: 'u1', email: 'fan@showbook.dev', name: 'Fan', image: null }));
  if (process.env.ALERT_SHOTS) {
    // React Native's web build writes `font-family: Figtree 800` without the
    // quotes a name ending in a number needs, so captures fall back to Arial.
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule, index) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  const answer = (path: string, input: Record<string, unknown>): unknown => {
    switch (path) {
      case 'shows.detail': return server.undated ? { ...SHOW, kind: 'theatre', productionName: 'Rent', date: null } : SHOW;
      case 'sales.undated': return server.undated;
      case 'sales.setDate': server.undated = null; return null;
      case 'venues.detail': return { ...VENUE, isFollowed: server.following };
      case 'venues.coverage': return server.coverage;
      case 'venues.follow': server.following = true; return { success: true };
      case 'venues.unfollow': server.following = false; return { success: true };
      case 'venues.suggestListing': server.coverage = { ...(server.coverage as object), suggestion: input.url }; return null;
      case 'sales.forShow': return server.sales;
      case 'alerts.get': return server.settings;
      case 'notices.get': return server.notice;
      case 'discover.one': return input.announcementId === LISTING_ID ? LISTING : null;
      case 'sales.setReminder': {
        const now = server.sales as typeof SALES;
        server.sales = {
          ...now,
          sales: now.sales.map((s) => s.id === input.saleId ? { ...s, reminder: input.on, minutesBefore: input.on ? input.minutesBefore : null } : s),
        };
        return null;
      }
      case 'alerts.save': server.settings = { ...(server.settings as object), ...input }; return null;
      case 'alerts.muteShow': {
        const now = server.settings as typeof SETTINGS;
        server.settings = { ...now, show: { ...now.show, muted: input.muted } };
        return null;
      }
      case 'preferences.get': return { preferences: { emailNotifications: true, compactMode: false, setlistSpoilers: 'hide' }, regions: [] };
      case 'shows.list': case 'performers.list': case 'venues.list': case 'performers.followed': case 'venues.followed':
      case 'media.listForShow': case 'venues.userShows': case 'venues.upcomingAnnouncements': case 'media.listForVenue': case 'discover.watchedAnnouncementIds': case 'discover.savedShows':
        return [];
      case 'discover.ingestStatus': return { venueIds: [], performerIds: [], regionIds: [] };
      case 'setlistIntel.predictedSetlist': return { style: 'cold', reason: 'no_corpus' };
      case 'setlistIntel.trackPreviewsForShow': return { previews: {} };
      default:
        return path.startsWith('discover.') ? { items: [], hasRegions: false, nextCursor: null } : null;
    }
  };
  await page.route('**/api/trpc/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const batch = url.searchParams.get('batch') === '1';
    const raw = request.method() === 'POST' ? request.postData() : url.searchParams.get('input');
    const inputs = raw ? JSON.parse(raw) : {};
    const answers = (url.pathname.split('/api/trpc/')[1] ?? '').split(',').map((path, i) => {
      const input = (batch ? inputs[i] : inputs)?.json ?? {};
      if (path === server.refuse) {
        return { error: { json: { message: 'Something went wrong', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path } } } };
      }
      if (path === 'venues.follow' && server.full && !input.replacing) {
        return { error: { json: { message: 'Full', code: -32603, data: { code: 'FORBIDDEN', httpStatus: 403, path, followLimit: server.full } } } };
      }
      if (/^(sales|alerts|venues)\./.test(path) && request.method() === 'POST') server.writes.push({ path, input });
      return { result: { data: { json: answer(path, input) } } };
    });
    for (const path of (url.pathname.split('/api/trpc/')[1] ?? '').split(',')) server.asked[path] = (server.asked[path] ?? 0) + 1;
    if (request.method() === 'POST') await server.hold;
    await route.fulfill({
      status: !batch && 'error' in answers[0]! ? answers[0]!.error!.json.data.httpStatus : 200,
      contentType: 'application/json',
      body: JSON.stringify(batch ? answers : answers[0]),
    });
  });
  return server;
}

/** Set ALERT_SHOTS=<dir> to also write captures. */
export async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.ALERT_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${process.env.ALERT_SHOTS}/${name}.png` });
}
