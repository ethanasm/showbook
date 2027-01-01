/**
 * Tests for geocode.ts. Stubs both global fetch (Nominatim) and the
 * google-places module by setting GOOGLE_PLACES_API_KEY to control which
 * code path runs and intercepting all fetches.
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { geocodeVenue, geocodeVenueDetailed, resetGeocodeRouter } from '../geocode';
import { runAsUser } from '../cost-actor';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_KEY = process.env.GOOGLE_PLACES_API_KEY;

type FetchHandler = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function stubFetch(handler: FetchHandler) {
  globalThis.fetch = handler as typeof globalThis.fetch;
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

beforeEach(() => {
  // The router is module-level so its breaker cooldowns and Nominatim pacing
  // survive across calls — which means they'd survive across tests too, and a
  // test that trips the circuit would silently skip Google in the next one.
  resetGeocodeRouter();
  // Default: no Google key — geocodeVenue's first try{} short-circuits to []
  // from autocomplete and we drop straight to Nominatim.
  delete process.env.GOOGLE_PLACES_API_KEY;
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_KEY === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
  else process.env.GOOGLE_PLACES_API_KEY = ORIGINAL_KEY;
});

// ── Google Places path ────────────────────────────────────────────────

// Plan §C: pass the venue's stateRegion into the Google autocomplete query
// so ambiguous names (e.g. "Warfield" — there are venues with that name in
// multiple US states) disambiguate to the right place. Without this, prod
// has been silently dropping the Place ID and photo for TM-picked venues.
test('geocodeVenue: includes stateRegion in the autocomplete input when provided', async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'gk';
  let autocompleteInput: string | null = null;
  stubFetch(async (url, init) => {
    const u = String(url);
    if (u.includes('places:autocomplete')) {
      const body =
        init?.body && typeof init.body === 'string'
          ? (JSON.parse(init.body) as { input?: string })
          : null;
      autocompleteInput = body?.input ?? null;
      return jsonResponse({
        suggestions: [{ placePrediction: { placeId: 'p-w' } }],
      });
    }
    if (u.includes('/places/p-w')) {
      return jsonResponse({
        location: { latitude: 37.7795, longitude: -122.4195 },
        addressComponents: [
          { types: ['administrative_area_level_1'], longText: 'CA' },
        ],
        photos: [{ name: 'places/p-w/photos/abc' }],
      });
    }
    throw new Error(`unexpected fetch: ${u}`);
  });

  await geocodeVenue('Warfield', 'San Francisco', 'CA');
  assert.equal(autocompleteInput, 'Warfield, San Francisco, CA');
});

test('geocodeVenue: one Places session, Essentials-only details, name from the suggestion', async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'gk';
  let calls = 0;
  let autocompleteToken: unknown;
  let detailsToken: string | null = null;
  let detailsMask: string | undefined;
  stubFetch(async (url, init) => {
    calls++;
    const u = String(url);
    if (u.includes('places:autocomplete')) {
      autocompleteToken = (JSON.parse(String(init?.body)) as { sessionToken?: string }).sessionToken;
      return jsonResponse({
        suggestions: [
          {
            placePrediction: {
              placeId: 'p-1',
              text: { text: 'The Fillmore, Geary Boulevard, San Francisco, CA, USA' },
              structuredFormat: {
                mainText: { text: 'The Fillmore' },
                secondaryText: { text: 'Geary Boulevard, San Francisco, CA, USA' },
              },
            },
          },
        ],
      });
    }
    if (u.includes('/places/p-1')) {
      detailsToken = new URL(u).searchParams.get('sessionToken');
      detailsMask = (init?.headers as Record<string, string>)['X-Goog-FieldMask'];
      // No displayName: the mask does not ask for it, so Google does not
      // send it.
      return jsonResponse({
        location: { latitude: 37.78, longitude: -122.43 },
        addressComponents: [
          { types: ['locality'], longText: 'San Francisco' },
          { types: ['administrative_area_level_1'], longText: 'CA' },
          { types: ['country'], longText: 'US' },
        ],
        photos: [{ name: 'places/p-1/photos/abc' }],
      });
    }
    throw new Error(`unexpected fetch: ${u}`);
  });

  const result = await geocodeVenue('The Fillmore', 'San Francisco');
  assert.deepEqual(result, {
    name: 'The Fillmore',
    lat: 37.78,
    lng: -122.43,
    stateRegion: 'CA',
    country: 'US',
    googlePlaceId: 'p-1',
    photoUrl: 'places/p-1/photos/abc',
    source: 'google',
  });
  assert.equal(calls, 2);
  // The same token on both calls is what makes Google bill them as one
  // session; a UUID satisfies its URL-safe requirement.
  assert.match(String(autocompleteToken), /^[0-9a-f-]{36}$/);
  assert.equal(detailsToken, autocompleteToken);
  assert.equal(detailsMask, 'location,addressComponents,photos');
});

test('geocodeVenueDetailed: a refused Places charge falls to Nominatim and says so', async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'gk';
  const saved = process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
  // A user with no Places budget left: the sub-cap is one details call and
  // this user has already made it.
  process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1';
  const urls: string[] = [];
  stubFetch(async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('places:autocomplete')) {
      return jsonResponse({ suggestions: [{ placePrediction: { placeId: 'p-9', text: { text: 'Hall' } } }] });
    }
    if (u.includes('/places/p-9')) {
      return jsonResponse({ location: { latitude: 10, longitude: 20 } });
    }
    if (u.includes('nominatim')) return jsonResponse([{ lat: '1.5', lon: '2.5' }]);
    throw new Error(`unexpected fetch: ${u}`);
  });

  try {
    const userId = `geo-refused-${Math.random()}`;
    const first = await runAsUser({ userId }, () => geocodeVenueDetailed('Hall', 'Town'));
    assert.equal(first.placesRefused, false);
    assert.equal(first.result?.source, 'google');

    resetGeocodeRouter();
    urls.length = 0;
    const second = await runAsUser({ userId }, () => geocodeVenueDetailed('Other Hall', 'Town'));
    assert.equal(second.placesRefused, true);
    assert.equal(second.result?.source, 'nominatim');
    assert.deepEqual(
      { lat: second.result?.lat, lng: second.result?.lng },
      { lat: 1.5, lng: 2.5 },
    );
    // The refused details call never reached Google.
    assert.equal(urls.filter((u) => u.includes('/places/p-9')).length, 0);
  } finally {
    if (saved === undefined) delete process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
    else process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = saved;
  }
});

test('geocodeVenue: falls through to Nominatim when Google details lat is 0', async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'gk';
  stubFetch(async (url) => {
    const u = String(url);
    if (u.includes('places:autocomplete')) {
      return jsonResponse({
        suggestions: [{ placePrediction: { placeId: 'p-x' } }],
      });
    }
    if (u.includes('/places/p-x')) {
      // No location → latitude defaults to 0, falsy, so no return.
      return jsonResponse({});
    }
    if (u.includes('nominatim')) {
      return jsonResponse([
        {
          lat: '40.7',
          lon: '-74.0',
          address: { state: 'NY', country: 'US' },
        },
      ]);
    }
    throw new Error(`unexpected fetch: ${u}`);
  });

  const result = await geocodeVenue('NoLoc', 'NYC');
  assert.deepEqual(result, {
    lat: 40.7,
    lng: -74.0,
    stateRegion: 'NY',
    country: 'US',
    source: 'nominatim',
  });
});

test('geocodeVenue: catches Google Places throw and falls through to Nominatim', async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'gk';
  stubFetch(async (url) => {
    const u = String(url);
    if (u.includes('places:autocomplete')) {
      throw new Error('places down');
    }
    if (u.includes('nominatim')) {
      return jsonResponse([{ lat: '1.0', lon: '2.0' }]);
    }
    throw new Error(`unexpected fetch: ${u}`);
  });

  const result = await geocodeVenue('Foo', 'Bar');
  assert.deepEqual(result, {
    lat: 1.0,
    lng: 2.0,
    stateRegion: undefined,
    country: undefined,
    source: 'nominatim',
  });
});

// ── Nominatim path ──────────────────────────────────────────────────────

test('geocodeVenue: returns Nominatim result on first query', async () => {
  let urlSeen = '';
  stubFetch(async (url, init) => {
    urlSeen = String(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    assert.equal(headers['User-Agent'], 'Showbook/1.0');
    return jsonResponse([
      {
        lat: '37.5',
        lon: '-122.0',
        address: { state: 'California', country: 'United States' },
      },
    ]);
  });

  const result = await geocodeVenue('The Foo', 'Palo Alto, CA');
  assert.deepEqual(result, {
    lat: 37.5,
    lng: -122.0,
    stateRegion: 'California',
    country: 'United States',
    source: 'nominatim',
  });
  assert.ok(urlSeen.includes('nominatim'));
});

test('geocodeVenue: tries multiple variants when first returns empty', async () => {
  const queriesSeen: string[] = [];
  stubFetch(async (url) => {
    const u = String(url);
    queriesSeen.push(decodeURIComponent(new URL(u).searchParams.get('q') ?? ''));
    if (queriesSeen.length === 1) return jsonResponse([]);
    if (queriesSeen.length === 2) return jsonResponse([]);
    return jsonResponse([{ lat: '1', lon: '2' }]);
  });

  const result = await geocodeVenue('The Fillmore', 'San Francisco, CA');
  assert.equal(queriesSeen.length, 3);
  // First: full name. Second: stripped "The". Third: short city.
  assert.equal(queriesSeen[0], 'The Fillmore, San Francisco, CA');
  assert.equal(queriesSeen[1], 'Fillmore, San Francisco, CA');
  assert.equal(queriesSeen[2], 'The Fillmore San Francisco');
  assert.deepEqual(result, { lat: 1, lng: 2, stateRegion: undefined, country: undefined, source: 'nominatim' });
});

test('geocodeVenue: continues to next query on non-OK Nominatim response', async () => {
  let n = 0;
  stubFetch(async () => {
    n++;
    if (n === 1) return new Response('boom', { status: 500 });
    return jsonResponse([{ lat: '5', lon: '6' }]);
  });

  const result = await geocodeVenue('Foo', 'Bar');
  assert.deepEqual(result, { lat: 5, lng: 6, stateRegion: undefined, country: undefined, source: 'nominatim' });
});

test('geocodeVenue: continues on fetch throw', async () => {
  let n = 0;
  stubFetch(async () => {
    n++;
    if (n === 1) throw new Error('network');
    return jsonResponse([{ lat: '7', lon: '8' }]);
  });

  const result = await geocodeVenue('Foo', 'Bar');
  assert.deepEqual(result, { lat: 7, lng: 8, stateRegion: undefined, country: undefined, source: 'nominatim' });
});

test('geocodeVenue: returns null when all queries return empty', async () => {
  stubFetch(async () => jsonResponse([]));
  const result = await geocodeVenue('Mystery Venue', 'Nowhere');
  assert.equal(result, null);
});

test('geocodeVenue: returns null when all queries throw', async () => {
  stubFetch(async () => {
    throw new Error('net');
  });
  const result = await geocodeVenue('X', 'Y');
  assert.equal(result, null);
});

// ── Routing behaviour (provider-router) ───────────────────────────────

test('a repeatedly failing Google stops being called and Nominatim serves', async () => {
  // The breaker is the point of routing rather than a hand-rolled try/catch:
  // once Google has failed enough times, we stop paying for the call at all.
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  let googleCalls = 0;

  stubFetch(async (input) => {
    // Match the host exactly rather than by substring: `places.googleapis.com`
    // can appear anywhere in a URL (a path, a query parameter), so `includes`
    // would route a Nominatim call to the Google branch given the right input.
    const host = new URL(String(input)).hostname;
    if (host === 'places.googleapis.com') {
      googleCalls += 1;
      return jsonResponse({ error: 'boom' }, { status: 500 });
    }
    return jsonResponse([{ lat: '51.5', lon: '-0.1', address: { country: 'UK' } }]);
  });

  for (let i = 0; i < 5; i += 1) {
    const result = await geocodeVenue(`Venue ${i}`, 'London');
    assert.equal(result?.lat, 51.5, 'Nominatim keeps answering throughout');
    assert.equal(result?.googlePlaceId, undefined, 'and without a Place ID');
  }

  assert.ok(
    googleCalls < 5,
    `expected the circuit to open and skip Google, but it was called ${googleCalls} times`,
  );
});

test('a Nominatim 429 with Retry-After opens the circuit immediately', async () => {
  // The header is believed on the first refusal rather than after three —
  // this is a public endpoint with a usage policy, and it just told us to stop.
  let nominatimCalls = 0;
  stubFetch(async () => {
    nominatimCalls += 1;
    return jsonResponse(
      { error: 'rate limited' },
      { status: 429, headers: { 'Retry-After': '120' } },
    );
  });

  assert.equal(await geocodeVenue('The Fillmore', 'San Francisco'), null);
  const firstRound = nominatimCalls;
  assert.ok(firstRound > 0);

  assert.equal(await geocodeVenue('Great American', 'San Francisco'), null);
  assert.equal(nominatimCalls, firstRound, 'second call skipped — circuit is open');
});

test('resetGeocodeRouter clears breaker state', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls += 1;
    return jsonResponse({ error: 'nope' }, { status: 429, headers: { 'Retry-After': '300' } });
  });

  await geocodeVenue('A', 'B');
  const afterOpen = calls;
  await geocodeVenue('C', 'D');
  assert.equal(calls, afterOpen, 'circuit open');

  resetGeocodeRouter();
  await geocodeVenue('E', 'F');
  assert.ok(calls > afterOpen, 'reset re-enables the provider');
});

test('accounts over their own limit do not switch Google off for everybody else', async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY = '1';
  let googleCalls = 0;
  stubFetch(async (input) => {
    if (new URL(String(input)).hostname !== 'places.googleapis.com') {
      return jsonResponse([{ lat: '51.5', lon: '-0.1' }]);
    }
    googleCalls += 1;
    return jsonResponse({ suggestions: [] });
  });
  try {
    const ask = (userId: string) =>
      runAsUser({ userId, exempt: false }, () => geocodeVenueDetailed('Hall', 'London'));
    await ask('over-limit');
    for (let i = 0; i < 4; i += 1) {
      const { result, placesRefused } = await ask('over-limit');
      assert.equal(placesRefused, true);
      assert.equal(result?.lat, 51.5, 'Nominatim still answers');
    }
    assert.equal(googleCalls, 1);
    await ask('somebody-else');
    assert.equal(googleCalls, 2);
  } finally {
    delete process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY;
  }
});
