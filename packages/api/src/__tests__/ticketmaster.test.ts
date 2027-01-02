/**
 * Unit tests for ticketmaster.ts. Stubs global fetch — no real network.
 *
 * Notes:
 *   - The module reads TICKETMASTER_API_KEY into a const at import time.
 *     ES-module import statements are hoisted above any sibling code, so
 *     to ensure the env var is set BEFORE the module evaluates we use a
 *     dynamic await import() with a top-level-await disabled-fallback:
 *     we await it in a beforeEach/`init` test that runs first. Cache-busted
 *     dynamic imports re-evaluate the module so we capture different
 *     API_KEY snapshots.
 *   - selectBestImage is also covered here (inferKind has its own
 *     dedicated file in ticketmaster-kind.test.ts; we add a couple of
 *     additional inferKind branches that file misses).
 */

process.env.TICKETMASTER_API_KEY = 'test-tm-key';

import { test, beforeEach, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import type {
  searchEvents as SearchEventsFn,
  getVenue as GetVenueFn,
  getEvent as GetEventFn,
  getAttraction as GetAttractionFn,
  searchVenues as SearchVenuesFn,
  searchAttractions as SearchAttractionsFn,
  selectBestImage as SelectBestImageFn,
  pickAttractionImage as PickAttractionImageFn,
  isPrimaryEventUrl as IsPrimaryEventUrlFn,
  pickPrimaryEventUrl as PickPrimaryEventUrlFn,
  extractMusicbrainzId as ExtractMusicbrainzIdFn,
  inferKind as InferKindFn,
  TMImage,
  TMAttraction,
  TMError as TMErrorClass,
} from '../ticketmaster';

// Loaded in `before` once env is set so API_KEY capture sees 'test-tm-key'.
let searchEvents: typeof SearchEventsFn;
let getVenue: typeof GetVenueFn;
let getEvent: typeof GetEventFn;
let getAttraction: typeof GetAttractionFn;
let searchVenues: typeof SearchVenuesFn;
let searchAttractions: typeof SearchAttractionsFn;
let selectBestImage: typeof SelectBestImageFn;
let pickAttractionImage: typeof PickAttractionImageFn;
let isPrimaryEventUrl: typeof IsPrimaryEventUrlFn;
let pickPrimaryEventUrl: typeof PickPrimaryEventUrlFn;
let extractMusicbrainzId: typeof ExtractMusicbrainzIdFn;
let inferKind: typeof InferKindFn;
let TMError: typeof TMErrorClass;

before(async () => {
  process.env.TICKETMASTER_API_KEY = 'test-tm-key';
  // Cache-bust query string is opaque to TS; import-then-cast preserves
  // the typed exports below without an `// @ts-expect-error` directive.
  const spec = '../ticketmaster?bust=primary' as string;
  const mod = (await import(spec)) as typeof import('../ticketmaster');
  searchEvents = mod.searchEvents;
  getVenue = mod.getVenue;
  getEvent = mod.getEvent;
  getAttraction = mod.getAttraction;
  searchVenues = mod.searchVenues;
  searchAttractions = mod.searchAttractions;
  selectBestImage = mod.selectBestImage;
  pickAttractionImage = mod.pickAttractionImage;
  isPrimaryEventUrl = mod.isPrimaryEventUrl;
  pickPrimaryEventUrl = mod.pickPrimaryEventUrl;
  extractMusicbrainzId = mod.extractMusicbrainzId;
  inferKind = mod.inferKind;
  TMError = mod.TMError;
});

const ORIGINAL_FETCH = globalThis.fetch;

type FetchStub = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function stubFetch(handler: FetchStub) {
  globalThis.fetch = handler as typeof globalThis.fetch;
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

let urlsSeen: string[] = [];

beforeEach(() => {
  urlsSeen = [];
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

// ── TMError ─────────────────────────────────────────────────────────────

test('TMError exposes status, detail, message, and name', () => {
  const err = new TMError('boom', 500, 'detail body');
  assert.equal(err.message, 'boom');
  assert.equal(err.status, 500);
  assert.equal(err.detail, 'detail body');
  assert.equal(err.name, 'TMError');
  assert.ok(err instanceof Error);
});

// ── searchEvents ────────────────────────────────────────────────────────

test('searchEvents: builds URL with all string params and apikey, returns events', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({
      _embedded: {
        events: [{ id: 'e1', name: 'Event 1', dates: { start: { localDate: '2026-08-01' } } }],
      },
      page: { size: 20, totalElements: 100, totalPages: 5, number: 0 },
    });
  });

  const result = await searchEvents({
    keyword: 'radiohead',
    venueId: 'KovZ',
    attractionId: 'KovA',
    latlong: '37.7,-122.4',
    radius: 25,
    unit: 'km',
    startDateTime: '2026-08-01T00:00:00Z',
    endDateTime: '2026-08-30T00:00:00Z',
    classificationName: 'music',
    size: 20,
    page: 0,
  });

  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].id, 'e1');
  assert.equal(result.totalElements, 100);
  assert.equal(result.totalPages, 5);

  const u = new URL(urlsSeen[0]);
  assert.equal(u.pathname, '/discovery/v2/events.json');
  assert.equal(u.searchParams.get('apikey'), 'test-tm-key');
  assert.equal(u.searchParams.get('keyword'), 'radiohead');
  assert.equal(u.searchParams.get('venueId'), 'KovZ');
  assert.equal(u.searchParams.get('attractionId'), 'KovA');
  assert.equal(u.searchParams.get('latlong'), '37.7,-122.4');
  assert.equal(u.searchParams.get('radius'), '25');
  assert.equal(u.searchParams.get('unit'), 'km');
  assert.equal(u.searchParams.get('startDateTime'), '2026-08-01T00:00:00Z');
  assert.equal(u.searchParams.get('endDateTime'), '2026-08-30T00:00:00Z');
  assert.equal(u.searchParams.get('classificationName'), 'music');
  assert.equal(u.searchParams.get('size'), '20');
  assert.equal(u.searchParams.get('page'), '0');
});

test('searchEvents: omits undefined params from the URL and returns empty events array', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({
      _embedded: {},
      page: { size: 0, totalElements: 0, totalPages: 0, number: 0 },
    });
  });

  const result = await searchEvents({ keyword: 'X' });
  assert.deepEqual(result, { events: [], totalElements: 0, totalPages: 0 });
  const u = new URL(urlsSeen[0]);
  assert.equal(u.searchParams.has('venueId'), false);
  assert.equal(u.searchParams.has('radius'), false);
  assert.equal(u.searchParams.has('size'), false);
});

test('searchEvents: handles missing _embedded entirely', async () => {
  stubFetch(async () =>
    jsonResponse({
      page: { size: 0, totalElements: 0, totalPages: 0, number: 0 },
    }),
  );
  const result = await searchEvents({});
  assert.deepEqual(result.events, []);
});

// ── getVenue / getEvent / getAttraction ─────────────────────────────────

test('getVenue: returns the venue object on success', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({ id: 'V1', name: 'The Fillmore' });
  });
  const venue = await getVenue('V1');
  assert.equal(venue?.id, 'V1');
  assert.ok(urlsSeen[0].includes('/venues/V1.json'));
  assert.ok(urlsSeen[0].includes('apikey=test-tm-key'));
});

test('getVenue: returns null on 404', async () => {
  stubFetch(async () => new Response('nf', { status: 404, statusText: 'Not Found' }));
  const venue = await getVenue('missing');
  assert.equal(venue, null);
});

test('getVenue: throws TMError on non-404 errors', async () => {
  stubFetch(async () => new Response('boom', { status: 500, statusText: 'ISE' }));
  await assert.rejects(getVenue('x'), (err: unknown) => {
    assert.ok(err instanceof TMError);
    assert.equal((err as TMErrorClass).status, 500);
    return true;
  });
});

test('getEvent: returns the event on success', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({
      id: 'E1',
      name: 'Show',
      dates: { start: { localDate: '2026-08-01' } },
    });
  });
  const event = await getEvent('E1');
  assert.equal(event?.id, 'E1');
  assert.ok(urlsSeen[0].includes('/events/E1.json'));
});

test('getEvent: returns null on 404', async () => {
  stubFetch(async () => new Response('nf', { status: 404, statusText: 'Not Found' }));
  const event = await getEvent('missing');
  assert.equal(event, null);
});

test('getEvent: rethrows TMError on non-404 errors', async () => {
  stubFetch(async () => new Response('boom', { status: 502, statusText: 'BG' }));
  await assert.rejects(getEvent('x'));
});

test('getAttraction: returns attraction on success', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({ id: 'A1', name: 'Radiohead' });
  });
  const a = await getAttraction('A1');
  assert.equal(a?.id, 'A1');
  assert.ok(urlsSeen[0].includes('/attractions/A1.json'));
});

test('getAttraction: returns null on 404', async () => {
  stubFetch(async () => new Response('nf', { status: 404, statusText: 'NF' }));
  const a = await getAttraction('missing');
  assert.equal(a, null);
});

test('getAttraction: rethrows non-404 errors', async () => {
  stubFetch(async () => new Response('bad', { status: 500, statusText: 'ISE' }));
  await assert.rejects(getAttraction('x'));
});

// ── path-id encoding (defense against API-key steering) ─────────────────

test('getEvent: URL-encodes the id so callers cannot escape the path', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({ id: 'E1', name: 'X', dates: { start: { localDate: '2026-01-01' } } });
  });
  await getEvent('../../venues/V1.json?leak=');
  const u = new URL(urlsSeen[0]);
  assert.equal(u.pathname, '/discovery/v2/events/..%2F..%2Fvenues%2FV1.json%3Fleak%3D.json');
  assert.equal(u.searchParams.get('apikey'), 'test-tm-key');
  assert.equal(u.searchParams.get('leak'), null);
});

test('getVenue: URL-encodes the id', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({ id: 'V1', name: 'X' });
  });
  await getVenue('a/b?c=d');
  const u = new URL(urlsSeen[0]);
  assert.equal(u.pathname, '/discovery/v2/venues/a%2Fb%3Fc%3Dd.json');
  assert.equal(u.searchParams.get('c'), null);
});

test('getAttraction: URL-encodes the id', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({ id: 'A1', name: 'X' });
  });
  await getAttraction('a b#frag');
  const u = new URL(urlsSeen[0]);
  assert.equal(u.pathname, '/discovery/v2/attractions/a%20b%23frag.json');
  assert.equal(u.hash, '');
});

// ── searchVenues / searchAttractions ────────────────────────────────────

test('searchVenues: defaults size=5 when not provided, includes optional codes', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({
      _embedded: { venues: [{ id: 'V1', name: 'A' }, { id: 'V2', name: 'B' }] },
      page: { size: 5, totalElements: 2, totalPages: 1, number: 0 },
    });
  });

  const venues = await searchVenues({ keyword: 'fillmore', stateCode: 'CA', countryCode: 'US' });
  assert.equal(venues.length, 2);
  const u = new URL(urlsSeen[0]);
  assert.equal(u.pathname, '/discovery/v2/venues.json');
  assert.equal(u.searchParams.get('size'), '5');
  assert.equal(u.searchParams.get('stateCode'), 'CA');
  assert.equal(u.searchParams.get('countryCode'), 'US');
});

test('searchVenues: respects custom size and returns [] when no _embedded', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({
      page: { size: 10, totalElements: 0, totalPages: 0, number: 0 },
    });
  });

  const venues = await searchVenues({ keyword: 'q', size: 10 });
  assert.deepEqual(venues, []);
  assert.ok(urlsSeen[0].includes('size=10'));
});

test('searchAttractions: queries the attractions endpoint with keyword', async () => {
  stubFetch(async (url) => {
    urlsSeen.push(String(url));
    return jsonResponse({
      _embedded: { attractions: [{ id: 'A1', name: 'Radiohead' }] },
      page: { size: 20, totalElements: 1, totalPages: 1, number: 0 },
    });
  });

  const attractions = await searchAttractions('radiohead');
  assert.equal(attractions.length, 1);
  assert.equal(attractions[0].id, 'A1');
  const u = new URL(urlsSeen[0]);
  assert.equal(u.pathname, '/discovery/v2/attractions.json');
  assert.equal(u.searchParams.get('keyword'), 'radiohead');
});

test('searchAttractions: returns [] when _embedded is missing', async () => {
  stubFetch(async () =>
    jsonResponse({ page: { size: 0, totalElements: 0, totalPages: 0, number: 0 } }),
  );
  const a = await searchAttractions('nothing');
  assert.deepEqual(a, []);
});

// ── rate limiter / 429 retry ────────────────────────────────────────────

test('rateLimitedFetch: retries on 429 and eventually returns the success body', { timeout: 10_000 }, async () => {
  let n = 0;
  stubFetch(async () => {
    n++;
    if (n === 1) return new Response('rate limit', { status: 429, statusText: 'Too Many' });
    return jsonResponse({ id: 'V42', name: 'Recovered' });
  });

  const venue = await getVenue('V42');
  assert.equal(n, 2);
  assert.equal(venue?.id, 'V42');
});

test('rateLimitedFetch: a sustained 429 gives up after 3 retries instead of looping forever', { timeout: 15_000 }, async () => {
  // Used to recurse on every 429 with no cap: a spent daily quota held
  // each request until TM's 04:30 UTC reset.
  let n = 0;
  stubFetch(async () => {
    n++;
    return new Response('Rate limit quota violation', { status: 429 });
  });

  await assert.rejects(
    () => getVenue('V-429'),
    (err: unknown) => err instanceof TMError && err.status === 429,
  );
  assert.equal(n, 4, 'one attempt plus three retries');
});

test('TM_INTERACTIVE: getEvent retries a 429 once, then surfaces it', { timeout: 10_000 }, async () => {
  const { TM_INTERACTIVE } = (await import('../ticketmaster?bust=primary' as string)) as typeof import('../ticketmaster');
  let n = 0;
  stubFetch(async () => {
    n++;
    return new Response('Spike arrest violation', { status: 429 });
  });

  await assert.rejects(
    () => getEvent('E-429', TM_INTERACTIVE),
    (err: unknown) => err instanceof TMError && err.status === 429,
  );
  assert.equal(n, 2, 'one attempt plus one retry');
});

test('searchEvents: timeoutMs bounds each attempt', { timeout: 10_000 }, async () => {
  // A TM that never answers: only the abort signal ends the request.
  stubFetch((_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    }),
  );

  // AbortSignal.timeout's timer is unref'd and the stub holds no handle, so
  // without a ref'd timer node:test can see a drained event loop before the
  // abort fires ("Promise resolution is still pending but the event loop has
  // already resolved"), which then fails every later test in the file.
  const keepAlive = setInterval(() => {}, 1_000);
  const t0 = Date.now();
  try {
    await assert.rejects(
      () => searchEvents({ keyword: 'Wolf Parade' }, { timeoutMs: 50 }),
      (err: unknown) => err instanceof Error && err.name === 'TimeoutError',
    );
  } finally {
    clearInterval(keepAlive);
  }
  // 50ms deadline plus up to 200ms of rate-limit spacing; far below the
  // 10s background default.
  assert.ok(Date.now() - t0 < 2_000, `took ${Date.now() - t0}ms`);
});

test('rateLimitedFetch: enforces MIN_INTERVAL between calls (covers wait branch)', async () => {
  stubFetch(async () => jsonResponse({ id: 'X', name: 'X' }));
  // Burn through any prior cooldown first.
  await getVenue('A');
  const t0 = Date.now();
  await getVenue('B');
  const elapsed = Date.now() - t0;
  // MIN_INTERVAL is 200ms. Allow scheduler slack but assert it waited.
  assert.ok(
    elapsed >= 100,
    `expected rate-limit delay to be >=100ms, got ${elapsed}ms`,
  );
});

// ── selectBestImage ─────────────────────────────────────────────────────

function img(overrides: Partial<TMImage>): TMImage {
  return { ratio: '16_9', url: 'https://example.com/x.jpg', width: 100, height: 56, fallback: false, ...overrides };
}

test('selectBestImage: returns null for null/undefined or empty array', () => {
  assert.equal(selectBestImage(undefined), null);
  assert.equal(selectBestImage([]), null);
});

test('selectBestImage: returns null when all images are fallbacks', () => {
  assert.equal(selectBestImage([img({ fallback: true })]), null);
});

test('selectBestImage: prefers 3_2 ratio over other ratios, picking widest', () => {
  const result = selectBestImage([
    img({ ratio: '16_9', width: 1920, url: 'wide.jpg' }),
    img({ ratio: '3_2', width: 600, url: 'small-3-2.jpg' }),
    img({ ratio: '3_2', width: 1200, url: 'best.jpg' }),
  ]);
  assert.equal(result, 'best.jpg');
});

test('selectBestImage: falls back to widest non-3_2 when no 3_2 exists', () => {
  const result = selectBestImage([
    img({ ratio: '16_9', width: 800, url: 'small.jpg' }),
    img({ ratio: '4_3', width: 1600, url: 'big.jpg' }),
    img({ ratio: '1_1', width: 400, url: 'tiny.jpg' }),
  ]);
  assert.equal(result, 'big.jpg');
});

// ── pickAttractionImage ─────────────────────────────────────────────────

function attraction(overrides: Partial<TMAttraction> = {}): TMAttraction {
  return { id: 'a', name: 'A', ...overrides };
}

test('pickAttractionImage: returns null when no candidates', () => {
  assert.equal(pickAttractionImage([], 'Anything'), null);
});

test('pickAttractionImage: returns null when productionName is empty / whitespace', () => {
  const a = attraction({ name: 'X', images: [img({ url: 'a.jpg' })] });
  assert.equal(pickAttractionImage([a], ''), null);
  assert.equal(pickAttractionImage([a], '   '), null);
});

test('pickAttractionImage: returns the URL of an exact-name match with usable images', () => {
  const a = attraction({ name: 'Ragtime', images: [img({ ratio: '3_2', width: 800, url: 'r.jpg' })] });
  assert.equal(pickAttractionImage([a], 'Ragtime'), 'r.jpg');
});

test('pickAttractionImage: matches exact name case-insensitively, ignoring leading/trailing whitespace', () => {
  const a = attraction({ name: '  RAGTIME  ', images: [img({ url: 'r.jpg' })] });
  assert.equal(pickAttractionImage([a], '  ragtime '), 'r.jpg');
});

test('pickAttractionImage: when the exact-name match has no usable images, falls through to a `<name> (...)` variant with images', () => {
  // Mirrors the prod 2026-05-21 regression: "Cabaret at the Kit Kat Club"
  // is a stale TM record with no art, and the maintained record is
  // "Cabaret at the Kit Kat Club (NY)" with the real poster.
  const stale = attraction({ id: 'stale', name: 'Cabaret at the Kit Kat Club', images: [] });
  const real = attraction({
    id: 'real',
    name: 'Cabaret at the Kit Kat Club (NY)',
    images: [img({ ratio: '3_2', width: 1200, url: 'ny.jpg' })],
  });
  assert.equal(
    pickAttractionImage([stale, real], 'Cabaret at the Kit Kat Club'),
    'ny.jpg',
  );
});

test('pickAttractionImage: prefers an exact-name match with images over a `<name> (...)` variant with images', () => {
  const exact = attraction({ id: 'e', name: 'Show', images: [img({ url: 'exact.jpg' })] });
  const variant = attraction({ id: 'v', name: 'Show (UK)', images: [img({ url: 'variant.jpg' })] });
  assert.equal(pickAttractionImage([exact, variant], 'Show'), 'exact.jpg');
});

test('pickAttractionImage: does not match unrelated names that merely start with the productionName', () => {
  // The trailing-`)` + parenthesis-open check is what makes
  // "Cabaret Extreme" ineligible to satisfy a "Cabaret at the Kit Kat Club"
  // request — otherwise the loose prefix scan would accept it as long as
  // it carried any image.
  const cabaret = attraction({ name: 'Cabaret at the Kit Kat Club', images: [] });
  const extreme = attraction({ name: 'Cabaret Extreme', images: [img({ url: 'extreme.jpg' })] });
  assert.equal(
    pickAttractionImage([cabaret, extreme], 'Cabaret at the Kit Kat Club'),
    null,
  );
});

test('pickAttractionImage: returns null when every candidate yields no usable image', () => {
  const a = attraction({ name: 'X', images: [img({ fallback: true })] });
  const b = attraction({ name: 'X (NY)', images: [img({ fallback: true })] });
  assert.equal(pickAttractionImage([a, b], 'X'), null);
});

// ── isPrimaryEventUrl / pickPrimaryEventUrl ────────────────────────────

test('isPrimaryEventUrl: rejects bare /event/<id> (TM resale-marketplace shape)', () => {
  // These are the URLs the Discovery API hands back for resale-only
  // listings (outlets: tmMarketPlace, seatmap.staticUrl on
  // content.resale.ticketmaster.com). They render Page Not Found in
  // browsers — never persist them as ticket_url.
  assert.equal(
    isPrimaryEventUrl('https://www.ticketmaster.com/event/Z7r9jZ1A7qUAE'),
    false,
  );
  assert.equal(
    isPrimaryEventUrl('https://www.ticketmaster.com/event/Z7r9jZ1A7Opas'),
    false,
  );
});

test('isPrimaryEventUrl: accepts slug-format /<slug>/event/<id>', () => {
  assert.equal(
    isPrimaryEventUrl(
      'https://www.ticketmaster.com/ragtime-new-york-new-york-06-03-2026/event/Z1r9uZruZqGZ17Jd8p',
    ),
    true,
  );
});

test('isPrimaryEventUrl: rejects nullish / empty inputs', () => {
  assert.equal(isPrimaryEventUrl(null), false);
  assert.equal(isPrimaryEventUrl(undefined), false);
  assert.equal(isPrimaryEventUrl(''), false);
});

test('pickPrimaryEventUrl: skips resale events to pick the primary one', () => {
  // Mirrors the Discovery response shape for Ragtime at the Vivian
  // Beaumont: TM lists the resale event first, then the primary one.
  const events = [
    { url: 'https://www.ticketmaster.com/event/Z7r9jZ1A7qUAE' },
    {
      url: 'https://www.ticketmaster.com/ragtime-new-york-new-york-06-03-2026/event/Z1r9uZruZqGZ17Jd8p',
    },
  ];
  assert.equal(
    pickPrimaryEventUrl(events),
    'https://www.ticketmaster.com/ragtime-new-york-new-york-06-03-2026/event/Z1r9uZruZqGZ17Jd8p',
  );
});

test('pickPrimaryEventUrl: returns null when the only candidates are resale', () => {
  // Better to store null and let the daily backfill retry tomorrow
  // (or hide the tickets-jump icon entirely) than to persist a URL
  // that 404s in the browser.
  const events = [
    { url: 'https://www.ticketmaster.com/event/Z7r9jZ1A7qUAE' },
  ];
  assert.equal(pickPrimaryEventUrl(events), null);
});

test('pickPrimaryEventUrl: returns null on empty input', () => {
  assert.equal(pickPrimaryEventUrl([]), null);
});

// ── extractMusicbrainzId ────────────────────────────────────────────────

test('extractMusicbrainzId: returns the first MBID when present', () => {
  const a = attraction({
    externalLinks: { musicbrainz: [{ id: 'mbid-1' }, { id: 'mbid-2' }] },
  });
  assert.equal(extractMusicbrainzId(a), 'mbid-1');
});

test('extractMusicbrainzId: returns undefined when externalLinks is missing', () => {
  assert.equal(extractMusicbrainzId(attraction()), undefined);
});

test('extractMusicbrainzId: returns undefined when musicbrainz array is empty', () => {
  assert.equal(
    extractMusicbrainzId(attraction({ externalLinks: { musicbrainz: [] } })),
    undefined,
  );
});

// ── inferKind branches missed by ticketmaster-kind.test.ts ──────────────

test('inferKind: returns "unknown" when classifications is undefined', () => {
  assert.equal(inferKind(undefined), 'unknown');
});

test('inferKind: returns "unknown" when classifications is empty', () => {
  assert.equal(inferKind([]), 'unknown');
});

test('inferKind: when no classification is primary, picks the first', () => {
  assert.equal(
    inferKind([
      { primary: false, segment: { id: 'KZFzniwnSyZfZ7v7nJ', name: 'Music' }, genre: { id: 'g', name: 'Rock' } },
      { primary: false, segment: { id: 'KZFzniwnSyZfZ7v7nn', name: 'Film' } },
    ]),
    'concert',
  );
});

test('inferKind: known festival name "Outside Lands" maps to festival even without festival tokens', () => {
  assert.equal(
    inferKind(
      [{ primary: true, segment: { id: 'KZFzniwnSyZfZ7v7nJ', name: 'Music' }, genre: { id: 'g', name: 'Indie' } }],
      { eventName: 'Outside Lands 2026' },
    ),
    'festival',
  );
});

test('inferKind: handles null eventName gracefully', () => {
  assert.equal(
    inferKind(
      [{ primary: true, segment: { id: 'KZFzniwnSyZfZ7v7nJ', name: 'Music' }, genre: { id: 'g', name: 'Rock' } }],
      { eventName: null },
    ),
    'concert',
  );
});

// ── tmFetch error path: response.text is consumed on non-OK ────────────

test('tmFetch: TMError carries status and detail (response body)', async () => {
  stubFetch(async () => new Response('detailed error body', { status: 500, statusText: 'ISE' }));
  await assert.rejects(getVenue('x'), (err: unknown) => {
    assert.ok(err instanceof TMError);
    assert.equal((err as TMErrorClass).status, 500);
    assert.equal((err as TMErrorClass).detail, 'detailed error body');
    return true;
  });
});

// Note: ticketmaster.ts reads TICKETMASTER_API_KEY into a module-scope
// const at import time. The "?? '' " fallback when the env var is unset
// is exercised only on the very first module evaluation; once cached,
// the binding is fixed. Re-importing with a query-string suffix does NOT
// produce a fresh module under tsx/Node's ESM loader, so we cannot
// re-run the constant initializer in-process. The branch is covered
// indirectly: any caller in a deployment without the env var would hit
// it, and unit-level coverage of the logic is not load-bearing.

// ── Per-user daily share of the key ─────────────────────────────────────

test('a user past their daily Ticketmaster share is refused before any request is sent', async () => {
  const { runAsUser, runAsSystem } = await import('../cost-actor');
  const mod = (await import('../ticketmaster?bust=primary' as string)) as typeof import('../ticketmaster');
  const saved = process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY;
  process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '2';
  let fetches = 0;
  stubFetch(async () => {
    fetches++;
    return jsonResponse({ _embedded: { attractions: [] } });
  });
  const userId = `tm-share-${Math.random()}`;
  try {
    await runAsUser({ userId }, async () => {
      await searchAttractions('one');
      await searchAttractions('two');
      await assert.rejects(searchAttractions('three'), (err: unknown) => {
        // A TMError(429), so every caller that already degrades on a
        // Ticketmaster rate limit degrades the same way.
        assert.ok(err instanceof TMError);
        assert.equal((err as TMErrorClass).status, 429);
        assert.equal((err as Error).name, 'TmDailyShareError');
        assert.equal(mod.isTmRateLimited(err), true);
        return true;
      });
    });
    assert.equal(fetches, 2);

    // Per user: someone else, the nightly crons (system) and an exempt
    // account are not held back by this user's share.
    await runAsUser({ userId: `${userId}-other` }, () => searchAttractions('four'));
    await runAsSystem(() => searchAttractions('five'));
    await searchAttractions('six');
    await runAsUser({ userId: `${userId}-exempt`, exempt: true }, async () => {
      for (let i = 0; i < 5; i++) await searchAttractions(`exempt ${i}`);
    });
    assert.equal(fetches, 10);
  } finally {
    if (saved === undefined) delete process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY;
    else process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = saved;
  }
});

test('a clock set back does not hold the next request until it catches up', async () => {
  const now = Date.now;
  const fetched = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ id: 'e1' }))) as typeof fetch;
  try {
    Date.now = () => now() + 60 * 60 * 1000;
    await getEvent('e1');
    Date.now = now;
    const startedAt = performance.now();
    await Promise.race([
      getEvent('e1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('still waiting')), 3_000).unref()),
    ]);
    assert.ok(performance.now() - startedAt < 2_000);
  } finally {
    Date.now = now;
    globalThis.fetch = fetched;
  }
});
