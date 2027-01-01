/**
 * Unit tests for enrichment router procedures with their external
 * dependencies mocked. Covers searchTM, fetchTMEventByUrl,
 * fetchSetlist, geocodeVenue, searchPlaces, placeDetails, parseChat,
 * extractCast — paths that orchestrate but don't touch the DB.
 */

import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';

let lastGetEventOpts: unknown;
const FAKE_TM_INTERACTIVE = { timeoutMs: 4_000, max429Retries: 1 };

mock.module('../ticketmaster.js', {
  namedExports: {
    TM_INTERACTIVE: FAKE_TM_INTERACTIVE,
    isTmRateLimited: (err: unknown) => (err as { status?: number } | null)?.status === 429,
    searchEvents: async () => ({
      events: [
        {
          id: 'evt-1',
          name: 'Phoebe',
          url: 'https://tm/event/evt-1',
          dates: { start: { localDate: '2026-08-01' } },
          classifications: [],
          _embedded: {
            venues: [
              {
                id: 'tm-v',
                name: 'Greek',
                city: { name: 'Berkeley' },
                state: { stateCode: 'CA' },
                country: { countryCode: 'US' },
                location: { latitude: '37.8', longitude: '-122.2' },
              },
            ],
            attractions: [{ id: 'tm-a', name: 'Phoebe', images: [] }],
          },
        },
      ],
      totalElements: 1,
      page: 0,
      size: 5,
    }),
    getEvent: async (id: string, opts?: unknown) => {
      lastGetEventOpts = opts;
      if (id === 'missing') return null;
      if (id === 'busy') throw Object.assign(new Error('Ticketmaster API error: 429'), { status: 429 });
      if (id === 'slow') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      return {
        id,
        name: 'Phoebe',
        url: null,
        dates: { start: { localDate: '2026-08-01' } },
        classifications: [],
        _embedded: { venues: [], attractions: [] },
      };
    },
    inferKind: () => 'concert',
    selectBestImage: () => null,
    extractMusicbrainzId: () => undefined,
    searchAttractions: async (name: string) =>
      name === 'Syd'
        ? [{ id: 'tm-nameless' }, { id: 'tm-wilco', name: 'Wilco' }]
        : [{ id: 'tm-tribute', name: 'Rufus Du Sol Tribute' }, { id: 'tm-rufus', name: 'RÜFÜS DU SOL' }],
  },
});

mock.module('../setlistfm.js', {
  namedExports: {
    searchArtist: async (name: string) => {
      if (name === 'unknown') return [];
      return [{ mbid: 'mbid-1', name }];
    },
    searchSetlist: async (_mbid: string, date: string) => {
      if (date === 'no-setlist') return null;
      return { setlist: [{ name: 'set', songs: ['A'] }], tourName: 'Tour' };
    },
  },
});

// Capture for assertions: the most recent parseShowInput call's args
// so a test can verify that parseChat forwards `recentShows` through
// to the LLM wrapper.
const parseShowInputCalls: Array<{ freeText: string; context: unknown }> = [];
let parseShowInputDateHint: string | null = null;
mock.module('../groq.js', {
  namedExports: {
    parseShowInput: async (freeText: string, context: unknown) => {
      parseShowInputCalls.push({ freeText, context });
      return {
        headliner: 'X',
        venue_hint: null,
        date_hint: parseShowInputDateHint,
        seat_hint: null,
        kind_hint: null,
      };
    },
    extractCast: async () => [],
    extractShowFromEmail: async () => null,
    extractShowFromPdfText: async () => null,
  },
});

mock.module('../google-places.js', {
  namedExports: {
    autocomplete: async () => [{ placeId: 'p1', displayName: 'X', description: 'X' }],
    PLACES_SESSION_TOKEN_PATTERN: /^[A-Za-z0-9_-]{16,64}$/,
    getPlaceDetails: async (id: string) => {
      if (id === 'missing') return null;
      return {
        name: 'V',
        city: 'C',
        stateRegion: 'CA',
        country: 'US',
        latitude: 0,
        longitude: 0,
        googlePlaceId: id,
        photoUrl: null,
      };
    },
  },
});

mock.module('../geocode.js', {
  namedExports: {
    geocodeVenue: async () => ({ lat: 1, lng: 2, stateRegion: 'NY', country: 'US' }),
  },
});

mock.module('../gmail.js', {
  namedExports: {
    searchMessages: async () => ({ messages: [], nextPageToken: undefined }),
    getMessageBody: async () => ({
      subject: '',
      body: '',
      from: '',
      date: '',
    }),
    buildTicketSearchQuery: () => 'q',
    buildBulkScanQueries: () => ['q'],
  },
});

let enrichmentRouter: typeof import('../routers/enrichment').enrichmentRouter;
let makeFakeDb: typeof import('./_fake-db').makeFakeDb;
let fakeCtx: typeof import('./_fake-db').fakeCtx;

before(async () => {
  ({ enrichmentRouter } = await import('../routers/enrichment'));
  ({ makeFakeDb, fakeCtx } = await import('./_fake-db'));
});

const USER_ID = `enrich-${Math.random()}`;
/** The user's yes to both AI questions, read before each AI call. */
const AGREED = [{ ai: new Date(), gmail: new Date() }];

function caller(userId = USER_ID, selectResults: unknown[][] = []) {
  return enrichmentRouter.createCaller(
    fakeCtx(makeFakeDb({ selectResults }), userId) as never,
  );
}

describe('enrichmentRouter procedures (mocked)', () => {
  it('matchFestivalArtists only takes an attraction with the name', async () => {
    const { matches } = await caller().matchFestivalArtists({ names: ['Syd', 'Rufus du Sol'] });
    assert.deepEqual(
      matches.map((m) => [m.name, m.tmAttractionId]),
      [['Syd', null], ['Rufus du Sol', 'tm-rufus']],
    );
  });

  it('searchTM maps events through mapEventToResult', async () => {
    const result = await caller().searchTM({ headliner: 'Phoebe' });
    assert.equal(result.length, 1);
    assert.equal(result[0]!.tmEventId, 'evt-1');
    assert.equal(result[0]!.kind, 'concert');
  });

  it('fetchTMEventByUrl extracts event id from URL path', async () => {
    const result = await caller().fetchTMEventByUrl({
      url: 'https://www.ticketmaster.com/event/abc123',
    });
    assert.equal(result.tmEventId, 'abc123');
  });

  it('fetchTMEventByUrl uses the interactive Ticketmaster budget', async () => {
    lastGetEventOpts = undefined;
    await caller().fetchTMEventByUrl({ url: 'G5vYZ_prUJ1x_' });
    assert.equal(lastGetEventOpts, FAKE_TM_INTERACTIVE);
  });

  it('fetchTMEventByUrl maps an exhausted 429 to a retryable TOO_MANY_REQUESTS', async () => {
    await assert.rejects(
      () => caller().fetchTMEventByUrl({ url: 'busy' }),
      (err: unknown) =>
        err instanceof TRPCError &&
        err.code === 'TOO_MANY_REQUESTS' &&
        !err.message.includes('429'),
    );
  });

  it('fetchTMEventByUrl maps a Ticketmaster timeout to TIMEOUT', async () => {
    await assert.rejects(
      () => caller().fetchTMEventByUrl({ url: 'slow' }),
      (err: unknown) =>
        err instanceof TRPCError && err.code === 'TIMEOUT' && !err.message.includes('aborted'),
    );
  });

  it('fetchTMEventByUrl extracts event id from query parameter', async () => {
    const result = await caller().fetchTMEventByUrl({
      url: 'https://tm.com/?eventId=qid42',
    });
    assert.equal(result.tmEventId, 'qid42');
  });

  it('fetchTMEventByUrl falls back to raw input when no pattern matches', async () => {
    const result = await caller().fetchTMEventByUrl({ url: 'plainEventId' });
    assert.equal(result.tmEventId, 'plainEventId');
  });

  it('fetchTMEventByUrl throws NOT_FOUND when getEvent returns null', async () => {
    await assert.rejects(
      () => caller().fetchTMEventByUrl({ url: 'missing' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('fetchSetlist returns setlist when match exists', async () => {
    const result = await caller().fetchSetlist({
      performerName: 'Phoebe',
      date: '2026-08-01',
    });
    assert.ok(result);
    assert.equal(result?.tourName, 'Tour');
  });

  it('fetchSetlist returns mbid even when setlist is missing', async () => {
    const result = await caller().fetchSetlist({
      performerName: 'Phoebe',
      date: 'no-setlist',
    });
    assert.equal(result?.setlist, null);
    assert.equal(result?.mbid, 'mbid-1');
  });

  it('fetchSetlist returns null when no artist match', async () => {
    const result = await caller().fetchSetlist({
      performerName: 'unknown',
      date: '2026-08-01',
    });
    assert.equal(result, null);
  });

  it('geocodeVenue passes through to the geocoder when the venue is not stored', async () => {
    const result = await caller(USER_ID, [[]]).geocodeVenue({
      venueName: 'X',
      city: 'C',
    });
    assert.deepEqual(result, { lat: 1, lng: 2, stateRegion: 'NY', country: 'US' });
  });

  it('geocodeVenue answers from a stored venue with coordinates, without geocoding', async () => {
    const stored = {
      name: 'The Fillmore',
      latitude: 37.78,
      longitude: -122.43,
      stateRegion: 'CA',
      country: 'US',
      googlePlaceId: 'gp-1',
      photoUrl: null,
    };
    const result = await caller(USER_ID, [[stored]]).geocodeVenue({
      venueName: 'the fillmore',
      city: 'San Francisco',
    });
    // The mocked geocoder answers { lat: 1, lng: 2 }; the stored row wins.
    assert.deepEqual(result, {
      name: 'The Fillmore',
      source: 'stored',
      lat: 37.78,
      lng: -122.43,
      stateRegion: 'CA',
      country: 'US',
      googlePlaceId: 'gp-1',
      photoUrl: undefined,
    });
  });

  it('geocodeVenue still geocodes a stored venue that has no coordinates', async () => {
    const stored = {
      name: 'X',
      latitude: null,
      longitude: null,
      stateRegion: null,
      country: null,
      googlePlaceId: null,
      photoUrl: null,
    };
    const result = await caller(USER_ID, [[stored]]).geocodeVenue({ venueName: 'X', city: 'C' });
    assert.deepEqual(result, { lat: 1, lng: 2, stateRegion: 'NY', country: 'US' });
  });

  it('searchPlaces accepts default venue type', async () => {
    const result = await caller().searchPlaces({ query: 'Greek' });
    assert.equal(result.length, 1);
  });

  it('searchPlaces accepts city type', async () => {
    const result = await caller().searchPlaces({ query: 'NYC', types: 'city' });
    assert.equal(result.length, 1);
  });

  it('placeDetails throws NOT_FOUND when missing', async () => {
    await assert.rejects(
      () => caller(USER_ID, [[]]).placeDetails({ placeId: 'missing' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('placeDetails returns details when found', async () => {
    const result = await caller(USER_ID, [[]]).placeDetails({ placeId: 'p1' });
    assert.equal(result.googlePlaceId, 'p1');
  });

  it('placeDetails takes the name from the suggestion the search returned', async () => {
    // searchPlaces remembers the suggestions it handed out; the details
    // call no longer asks Google for a display name (a Pro-SKU field).
    await caller().searchPlaces({ query: 'Greek' });
    const result = await caller(USER_ID, [[]]).placeDetails({ placeId: 'p1' });
    assert.equal(result.name, 'X');
  });

  it('placeDetails has no name for a place that was never suggested', async () => {
    const result = await caller(USER_ID, [[]]).placeDetails({ placeId: 'never-suggested' });
    assert.equal(result.name, null);
  });

  it('placeDetails answers from a stored venue without a paid details call', async () => {
    const stored = {
      name: 'Stored Hall',
      city: 'Oakland',
      stateRegion: 'CA',
      country: 'US',
      latitude: 37.8,
      longitude: -122.27,
      photoUrl: 'places/x/photos/y',
    };
    // The mocked getPlaceDetails returns city 'C' and 0/0 coordinates, so a
    // result carrying the stored values proves it was not called.
    const result = await caller(USER_ID, [[stored]]).placeDetails({ placeId: 'stored-place' });
    assert.deepEqual(result, {
      name: 'Stored Hall',
      city: 'Oakland',
      stateRegion: 'CA',
      country: 'US',
      latitude: 37.8,
      longitude: -122.27,
      googlePlaceId: 'stored-place',
      photoUrl: 'places/x/photos/y',
    });
  });

  it('rejects a malformed Places session token', async () => {
    await assert.rejects(
      () => caller().searchPlaces({ query: 'Greek', sessionToken: 'has spaces!' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );
  });

  it('parseChat returns the parsed structure (mocked)', async () => {
    parseShowInputCalls.length = 0;
    const result = await caller(USER_ID, [AGREED]).parseChat({ freeText: 'foo' });
    assert.equal(result.headliner, 'X');
    // Default call shape: freeText only, context with undefined recentShows
    // (we always pass a context object so the LLM wrapper has a stable
    // arity to optimize against).
    assert.equal(parseShowInputCalls.length, 1);
    assert.equal(parseShowInputCalls[0].freeText, 'foo');
    assert.equal((parseShowInputCalls[0].context as { recentShows?: unknown }).recentShows, undefined);
    assert.match(
      String((parseShowInputCalls[0].context as { today?: unknown }).today),
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });

  it('parseChat forwards recentShows context to parseShowInput', async () => {
    // Regression for mobile chat conversation memory: when the
    // client supplies `recentShows`, the router must hand it through
    // to parseShowInput so the LLM prompt can resolve pronouns.
    parseShowInputCalls.length = 0;
    await caller(USER_ID, [AGREED]).parseChat({
      freeText: 'I also saw him October 23, 2016',
      recentShows: [
        {
          headliner: 'Bon Iver',
          date: '2018-08-05',
          venue: 'Hollywood Bowl',
          kind: 'concert',
        },
      ],
    });
    assert.equal(parseShowInputCalls.length, 1);
    assert.deepEqual(
      (parseShowInputCalls[0].context as { recentShows?: unknown }).recentShows,
      [
        {
          headliner: 'Bon Iver',
          date: '2018-08-05',
          venue: 'Hollywood Bowl',
          kind: 'concert',
        },
      ],
    );
  });

  it("parseChat hands the client's day to the parser as today", async () => {
    // A date with no year ("Feb 7") resolves against this day.
    parseShowInputCalls.length = 0;
    const utcDay = new Date().toISOString().slice(0, 10);
    await caller(USER_ID, [AGREED]).parseChat({ freeText: 'Wolf Parade Feb 7', clientToday: utcDay });
    assert.equal((parseShowInputCalls[0].context as { today?: unknown }).today, utcDay);
  });

  it('parseChat moves a yearless date the model put in the past to the next one', async () => {
    const utcDay = new Date().toISOString().slice(0, 10);
    const [y, m, d] = utcDay.split('-').map(Number) as [number, number, number];
    // A month-day one week ago, which the model answered with this year.
    const past = new Date(Date.UTC(y, m - 1, d - 7));
    const mm = past.getUTCMonth();
    const dd = past.getUTCDate();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    parseShowInputDateHint = past.toISOString().slice(0, 10);
    try {
      const result = await caller(USER_ID, [AGREED]).parseChat({
        freeText: `Wolf Parade ${months[mm]} ${dd}`,
        clientToday: utcDay,
      });
      const expected = new Date(Date.UTC(past.getUTCFullYear() + 1, mm, dd)).toISOString().slice(0, 10);
      assert.equal(result.date_hint, expected);
    } finally {
      parseShowInputDateHint = null;
    }
  });

  it('extractCast returns the parsed list', async () => {
    const result = await caller(USER_ID, [AGREED]).extractCast({
      imageBase64: 'data:image/png;base64,xx',
    });
    assert.deepEqual(result.cast, []);
  });

  it('scanGmailForShow returns [] when there are no messages', async () => {
    const result = await caller(USER_ID, [AGREED]).scanGmailForShow({
      accessToken: 'tok',
      headliner: 'X',
    });
    assert.deepEqual(result, []);
  });

  it('bulkScanGmail returns a result when no messages found', async () => {
    const result = await caller(USER_ID, [AGREED]).bulkScanGmail({ accessToken: 'tok' });
    assert.ok(result);
  });

  it('extractFromPdf rejects when PDF text extraction yields empty', async () => {
    // pdf-parse reads the buffer; an invalid base64 will throw inside.
    await assert.rejects(() =>
      caller().extractFromPdf({ fileBase64: 'a' }),
    );
  });
});
