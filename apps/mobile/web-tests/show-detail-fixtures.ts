/**
 * Fixtures for the show-detail web specs (Task 4.3): one upcoming
 * ticketed concert, one past concert with a setlist, notes and photos,
 * and a watched theatre show (no Setlist tab). Dates are relative to
 * today so each show stays on its side of the past / upcoming split.
 */

import type { Page } from '@playwright/test';
import { daysFromToday, isoDaysFromToday } from './fixture-dates';

export const TEST_SESSION = {
  token: 'show-detail-token',
  user: {
    id: 'show-detail-user',
    email: 'show-detail@showbook.dev',
    name: 'Show Detail',
    image: null,
  },
};

const VENUE = {
  id: 'venue-castro',
  name: 'The Castro Theatre',
  city: 'San Francisco',
  stateRegion: 'CA',
  country: 'US',
  latitude: 37.7621,
  longitude: -122.4348,
  googlePlaceId: null,
  photoUrl: null,
};

function performer(id: string, name: string, role: 'headliner' | 'support' | 'cast', sortOrder: number, characterName: string | null = null) {
  return {
    role,
    sortOrder,
    characterName,
    performer: { id, name, imageUrl: null },
  };
}

const BASE = {
  userId: TEST_SESSION.user.id,
  endDate: null,
  coverImageUrl: null,
  rating: null,
  source: 'manual',
  ticketmasterId: null,
  ticketStatus: null,
  createdAt: isoDaysFromToday(-200),
  updatedAt: isoDaysFromToday(-2),
  venue: VENUE,
};

export const UPCOMING_ID = 'show-upcoming';
export const PAST_ID = 'show-past';
export const THEATRE_ID = 'show-theatre';

export const UPCOMING_SHOW = {
  ...BASE,
  id: UPCOMING_ID,
  kind: 'concert',
  state: 'ticketed',
  date: daysFromToday(56),
  seat: 'Orchestra, row K',
  pricePaid: '142.00',
  ticketCount: 2,
  tourName: 'Apologies to the Queen Mary tour',
  productionName: null,
  notes: null,
  ticketUrl: 'https://www.ticketmaster.com/event/1',
  showPerformers: [
    performer('p-wolf', 'Wolf Parade', 'headliner', 0),
    performer('p-rich', 'Rich Aucoin', 'support', 1),
  ],
  setlists: null,
};

export const PAST_SHOW = {
  ...BASE,
  id: PAST_ID,
  kind: 'concert',
  state: 'past',
  date: daysFromToday(-117),
  seat: 'GA floor',
  pricePaid: '55.00',
  ticketCount: 1,
  tourName: null,
  productionName: null,
  notes:
    'Went with Sam and Priya, stood left of the board. They played the whole record front to back, then came back for three more.',
  ticketUrl: null,
  showPerformers: [
    performer('p-passion', 'Passion Pit', 'headliner', 0),
    performer('p-beaches', 'The Beaches', 'support', 1),
  ],
  setlists: {
    'p-passion': {
      sections: [
        {
          kind: 'set',
          songs: [
            { title: 'Make Light' },
            { title: 'The Reeling' },
            { title: 'Carried Away' },
            { title: 'Constant Conversations' },
            { title: 'Little Secrets' },
            { title: 'Take a Walk' },
          ],
        },
        {
          kind: 'encore',
          songs: [{ title: 'Sleepyhead' }, { title: "I'll Be Alright" }],
        },
      ],
    },
  },
};

export const THEATRE_SHOW = {
  ...BASE,
  id: THEATRE_ID,
  kind: 'theatre',
  state: 'watching',
  date: daysFromToday(30),
  seat: null,
  pricePaid: null,
  ticketCount: 1,
  tourName: null,
  productionName: 'The Great Gatsby',
  notes: null,
  ticketUrl: 'https://www.ticketmaster.com/event/2',
  showPerformers: [
    performer('p-jeremy', 'Jeremy Jordan', 'cast', 0, 'Jay Gatsby'),
    performer('p-eva', 'Eva Noblezada', 'cast', 1, 'Daisy Buchanan'),
  ],
  setlists: null,
};

const SHOWS: Record<string, unknown> = {
  [UPCOMING_ID]: UPCOMING_SHOW,
  [PAST_ID]: PAST_SHOW,
  [THEATRE_ID]: THEATRE_SHOW,
};

function tile(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${fill}"/><circle cx="200" cy="170" r="70" fill="rgba(255,255,255,0.45)"/><rect x="60" y="270" width="280" height="40" rx="20" fill="rgba(255,255,255,0.35)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const TILE_FILLS = ['#8FB8FF', '#CFA6F7', '#6FD6C6', '#FFA4AA', '#FFB98A', '#A3A8B5'];

export const PAST_MEDIA = TILE_FILLS.map((fill, i) => ({
  id: `media-${i + 1}`,
  showId: PAST_ID,
  mediaType: 'photo',
  status: 'ready',
  caption: i === 0 ? 'Opening song' : null,
  bytes: 120_000,
  width: 400,
  height: 400,
  performerIds: i === 0 ? ['p-passion'] : i === 2 ? ['p-beaches'] : [],
  urls: { thumb: tile(fill), large: tile(fill), source: tile(fill) },
  createdAt: isoDaysFromToday(-116),
}));

const QUOTA = {
  storageMode: 'r2',
  limits: {
    globalBytes: 50_000_000_000,
    userBytes: 5_000_000_000,
    showBytes: 500_000_000,
    showMaxPhotos: 12,
    showMaxVideos: 2,
    photoBytes: 25_000_000,
    videoBytes: 200_000_000,
  },
  used: {
    globalBytes: 1_000_000,
    userBytes: 720_000,
    showBytes: 720_000,
    showPhotos: 6,
    showVideos: 0,
  },
};

const PREDICTION = {
  style: 'stable',
  confidence: 0.82,
  confidenceNote: null,
  sampleSize: 8,
  tourName: 'Apologies to the Queen Mary tour',
  core: [
    { title: "You Are a Runner and I Am My Father's Son", evidence: '8 of 8 nights', role: 'opener' },
    { title: 'Modern World', evidence: '8 of 8 nights', role: 'core' },
    { title: 'Fancy Claps', evidence: '7 of 8 nights', role: 'core' },
    { title: 'Shine a Light', evidence: '7 of 8 nights', role: 'core' },
    { title: 'Grounds for Divorce', evidence: '6 of 8 nights', role: 'core' },
    { title: 'This Heart\'s on Fire', evidence: '8 of 8 nights', role: 'closer' },
    { title: 'Dear Sons and Daughters', evidence: '5 of 8 nights', role: 'encore_open' },
    { title: 'I\'ll Believe in Anything', evidence: '8 of 8 nights', role: 'encore_close' },
  ],
  setCountPrediction: null,
};

function showIdFromInput(url: URL, index: number): string | null {
  const raw = url.searchParams.get('input');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, { json?: { showId?: string } }> | { json?: { showId?: string } };
    const entry = (parsed as Record<string, { json?: { showId?: string } }>)[String(index)] ?? (parsed as { json?: { showId?: string } });
    return entry?.json?.showId ?? null;
  } catch {
    return null;
  }
}

/** Seed a signed-in session and stub every tRPC call the show screens make. */
export async function stubShowDetail(
  page: Page,
  /** Answers a call its own way. Undefined leaves it to the fixtures, and an Error is a failed call. */
  answer?: (procedure: string, input: Record<string, unknown>) => unknown,
): Promise<void> {
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
  );

  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

    const dataFor = (proc: string, index: number): unknown => {
      const showId = showIdFromInput(url, index);
      switch (proc) {
        case 'shows.detail':
          return SHOWS[showId ?? ''] ?? PAST_SHOW;
        case 'media.listForShow':
          return showId === PAST_ID ? PAST_MEDIA : [];
        case 'media.getQuota':
          return QUOTA;
        case 'setlistIntel.predictedSetlist':
          return showId === UPCOMING_ID ? PREDICTION : { style: 'cold', reason: 'no_corpus' };
        case 'setlistIntel.trackPreviewsForShow':
          return { previews: {} };
        case 'shows.list':
        case 'performers.list':
        case 'venues.list':
        case 'performers.followed':
        case 'venues.followed':
          return [];
        case 'discover.watchedAnnouncementIds':
        case 'discover.savedShows':
          return [];
        default:
          if (proc.startsWith('discover.')) return { items: [], hasRegions: false, nextCursor: null };
          return null;
      }
    };

    const sent = route.request().method() === 'POST' ? route.request().postData() : url.searchParams.get('input');
    const inputs = sent ? JSON.parse(sent) : {};
    const results = procedures.map((p, i) => {
      const own = answer?.(p, (isBatch ? inputs[i] : inputs)?.json ?? {});
      if (own instanceof Error) {
        return { error: { json: { message: own.message, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: p } } } };
      }
      return { result: { data: { json: own === undefined ? dataFor(p, i) : own } } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}
