/**
 * Tests for google-places.ts — pure unit tests with stubbed global fetch.
 * No real network calls.
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  autocomplete,
  getPlaceDetails,
  getPlaceLocation,
  getPlacePhotoMediaUrl,
  getPlacePhoto,
  getPlacePhotoName,
  pickBestPhotoName,
} from '../google-places';
import { runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';
import { skuPriceMicros, userDailyUsage } from '../spend';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_KEY = process.env.GOOGLE_PLACES_API_KEY;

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

beforeEach(() => {
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_KEY === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
  else process.env.GOOGLE_PLACES_API_KEY = ORIGINAL_KEY;
});

// ── autocomplete ────────────────────────────────────────────────────────

test('autocomplete: returns [] when API key is missing', async () => {
  delete process.env.GOOGLE_PLACES_API_KEY;
  const result = await autocomplete('The Fillmore');
  assert.deepEqual(result, []);
});

test('autocomplete: returns [] when input is too short', async () => {
  const result = await autocomplete('a');
  assert.deepEqual(result, []);
});

test('autocomplete: returns [] when input is empty', async () => {
  const result = await autocomplete('');
  assert.deepEqual(result, []);
});

test('autocomplete: returns [] on non-OK response and reads body', async () => {
  let urlSeen = '';
  stubFetch(async (url) => {
    urlSeen = String(url);
    return new Response('forbidden', { status: 403 });
  });
  const result = await autocomplete('The Fillmore');
  assert.deepEqual(result, []);
  assert.ok(urlSeen.includes('places:autocomplete'));
});

test('autocomplete: maps placePrediction suggestions with structuredFormat', async () => {
  stubFetch(async (_url, init) => {
    // Verify request shape
    assert.equal(init?.method, 'POST');
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers['X-Goog-Api-Key'], 'test-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.input, 'Fillmore');
    // No type filter by default — see autocomplete() JSDoc.
    assert.equal(body.includedPrimaryTypes, undefined);

    return jsonResponse({
      suggestions: [
        {
          placePrediction: {
            placeId: 'place-1',
            structuredFormat: {
              mainText: { text: 'The Fillmore' },
              secondaryText: { text: '1805 Geary Blvd, San Francisco' },
            },
          },
        },
        {
          placePrediction: {
            placeId: 'place-2',
            text: { text: 'Other Place' },
          },
        },
        // Non-placePrediction entries are filtered out.
        { queryPrediction: { text: { text: 'just a query' } } },
      ],
    });
  });

  const result = await autocomplete('Fillmore');
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    placeId: 'place-1',
    displayName: 'The Fillmore',
    formattedAddress: '1805 Geary Blvd, San Francisco',
  });
  assert.deepEqual(result[1], {
    placeId: 'place-2',
    displayName: 'Other Place',
    formattedAddress: '',
  });
});

test('autocomplete: returns [] when suggestions field is missing', async () => {
  stubFetch(async () => jsonResponse({}));
  const result = await autocomplete('Foo');
  assert.deepEqual(result, []);
});

test('autocomplete: passes custom types through to body', async () => {
  let bodySeen: any;
  stubFetch(async (_url, init) => {
    bodySeen = JSON.parse(String(init?.body));
    return jsonResponse({ suggestions: [] });
  });
  await autocomplete('Foo', ['restaurant', 'bar']);
  assert.deepEqual(bodySeen.includedPrimaryTypes, ['restaurant', 'bar']);
});

test('autocomplete: omits includedPrimaryTypes when types is undefined or empty', async () => {
  const bodies: any[] = [];
  stubFetch(async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse({ suggestions: [] });
  });
  await autocomplete('Foo');
  await autocomplete('Foo', []);
  assert.equal(bodies[0].includedPrimaryTypes, undefined);
  assert.equal(bodies[1].includedPrimaryTypes, undefined);
});

test('autocomplete: handles missing structuredFormat — falls back to text.text', async () => {
  stubFetch(async () =>
    jsonResponse({
      suggestions: [
        { placePrediction: { placeId: 'p1', text: { text: 'Plain Name' } } },
      ],
    }),
  );
  const result = await autocomplete('Plain');
  assert.equal(result[0].displayName, 'Plain Name');
  assert.equal(result[0].formattedAddress, '');
});

test('autocomplete: handles entirely missing display fields — yields empty strings', async () => {
  stubFetch(async () =>
    jsonResponse({
      suggestions: [{ placePrediction: { placeId: 'p1' } }],
    }),
  );
  const result = await autocomplete('Foo');
  assert.equal(result[0].displayName, '');
  assert.equal(result[0].formattedAddress, '');
});

// ── getPlaceDetails ─────────────────────────────────────────────────────

test('getPlaceDetails: returns null when API key is missing', async () => {
  delete process.env.GOOGLE_PLACES_API_KEY;
  const result = await getPlaceDetails('place-1');
  assert.equal(result, null);
});

test('getPlaceDetails: returns null on non-OK response', async () => {
  stubFetch(async () => new Response('not found', { status: 404 }));
  const result = await getPlaceDetails('place-1');
  assert.equal(result, null);
});

test('getPlaceDetails: parses location, address components, photos', async () => {
  let urlSeen = '';
  stubFetch(async (url, init) => {
    urlSeen = String(url);
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers['X-Goog-Api-Key'], 'test-key');
    // Pinned: every field is Essentials or IDs-only. Adding a Pro field
    // (displayName, primaryType, ...) re-prices the call from $5 to $17 per
    // 1,000 and the spend meter would under-count.
    assert.equal(headers['X-Goog-FieldMask'], 'location,addressComponents,photos');
    return jsonResponse({
      location: { latitude: 37.784, longitude: -122.433 },
      addressComponents: [
        { types: ['locality'], longText: 'San Francisco' },
        { types: ['administrative_area_level_1'], longText: 'California', shortText: 'CA' },
        { types: ['country'], longText: 'United States' },
      ],
      photos: [{ name: 'places/abc/photos/xyz' }],
    });
  });

  const result = await getPlaceDetails('place-fillmore');
  assert.ok(urlSeen.includes('/places/place-fillmore'));
  assert.ok(urlSeen.includes('languageCode=en'));
  assert.ok(!urlSeen.includes('sessionToken'));
  assert.deepEqual(result, {
    city: 'San Francisco',
    stateRegion: 'California',
    country: 'United States',
    latitude: 37.784,
    longitude: -122.433,
    googlePlaceId: 'place-fillmore',
    photoUrl: 'places/abc/photos/xyz',
  });
});

test('getPlaceDetails: falls back to admin_area_level_2 for city, default country US, 0 lat/lng, null photo', async () => {
  stubFetch(async () =>
    jsonResponse({
      addressComponents: [
        { types: ['administrative_area_level_2'], longText: 'Some County' },
      ],
    }),
  );
  const result = await getPlaceDetails('place-2');
  assert.equal(result?.city, 'Some County');
  assert.equal(result?.stateRegion, null);
  assert.equal(result?.country, 'US');
  assert.equal(result?.latitude, 0);
  assert.equal(result?.longitude, 0);
  assert.equal(result?.photoUrl, null);
});

test('getPlaceDetails: uses shortText when longText absent on a component', async () => {
  stubFetch(async () =>
    jsonResponse({
      addressComponents: [{ types: ['country'], shortText: 'GB' }],
    }),
  );
  const result = await getPlaceDetails('place-3');
  assert.equal(result?.country, 'GB');
});

test('getPlaceDetails: handles fully empty body', async () => {
  stubFetch(async () => jsonResponse({}));
  const result = await getPlaceDetails('place-4');
  assert.deepEqual(result, {
    city: '',
    stateRegion: null,
    country: 'US',
    latitude: 0,
    longitude: 0,
    googlePlaceId: 'place-4',
    photoUrl: null,
  });
});

// ── getPlacePhotoName ───────────────────────────────────────────────────

test('getPlacePhotoName: returns null when API key is missing', async () => {
  delete process.env.GOOGLE_PLACES_API_KEY;
  const result = await getPlacePhotoName('place-1');
  assert.equal(result, null);
});

test('getPlacePhotoName: returns null on non-OK response', async () => {
  stubFetch(async () => new Response('not found', { status: 404 }));
  const result = await getPlacePhotoName('place-1');
  assert.equal(result, null);
});

test('getPlacePhotoName: requests ONLY the photos field (free IDs-Only SKU)', async () => {
  // Cost regression guard: any extra field in this mask (e.g. displayName)
  // re-prices every nightly refresh call at the Pro SKU. See google-places.ts.
  let urlSeen = '';
  let maskSeen = '';
  stubFetch(async (url, init) => {
    urlSeen = String(url);
    const headers = init?.headers as Record<string, string>;
    maskSeen = headers['X-Goog-FieldMask'];
    assert.equal(headers['X-Goog-Api-Key'], 'test-key');
    return jsonResponse({
      photos: [{ name: 'places/abc/photos/hero', widthPx: 3000, heightPx: 2000 }],
    });
  });

  const result = await getPlacePhotoName('place-fillmore');
  assert.ok(urlSeen.includes('/places/place-fillmore'));
  assert.equal(maskSeen, 'photos');
  assert.equal(result, 'places/abc/photos/hero');
});

test('getPlacePhotoName: applies pickBestPhotoName hero selection', async () => {
  stubFetch(async () =>
    jsonResponse({
      photos: [
        { name: 'p/portrait', widthPx: 2000, heightPx: 3000 },
        { name: 'p/hero', widthPx: 3200, heightPx: 2000 },
      ],
    }),
  );
  assert.equal(await getPlacePhotoName('place-2'), 'p/hero');
});

test('getPlacePhoto: returns the photographer and Maps link of the photo it picks', async () => {
  stubFetch(async () =>
    jsonResponse({
      photos: [
        {
          name: 'p/portrait',
          widthPx: 2000,
          heightPx: 3000,
          authorAttributions: [{ displayName: 'Someone Else' }],
        },
        {
          name: 'p/hero',
          widthPx: 3200,
          heightPx: 2000,
          authorAttributions: [
            { displayName: ' Ana Ruiz ', uri: '//maps.google.com/maps/contrib/1' },
          ],
          googleMapsUri: 'https://www.google.com/maps/place//photo',
        },
      ],
    }),
  );
  assert.deepEqual(await getPlacePhoto('place-credit'), {
    name: 'p/hero',
    author: 'Ana Ruiz',
    authorUrl: 'https://maps.google.com/maps/contrib/1',
    sourceUrl: 'https://www.google.com/maps/place//photo',
  });
});

test('getPlacePhoto: a refused request is null, or an error when asked for', async () => {
  stubFetch(async () => new Response('slow down', { status: 429 }));
  assert.equal(await getPlacePhoto('place-429'), null);
  await assert.rejects(() => getPlacePhoto('place-429', { throwOnError: true }), /429/);
});

test('getPlacePhoto: a photo without an author, or with an unsafe link, still counts', async () => {
  stubFetch(async () =>
    jsonResponse({
      photos: [{ name: 'p/hero', widthPx: 3200, heightPx: 2000, googleMapsUri: 'javascript:alert(1)' }],
    }),
  );
  assert.deepEqual(await getPlacePhoto('place-plain'), {
    name: 'p/hero',
    author: null,
    authorUrl: null,
    sourceUrl: null,
  });
});

test('getPlacePhotoName: returns null when the place has no photos', async () => {
  stubFetch(async () => jsonResponse({}));
  assert.equal(await getPlacePhotoName('place-3'), null);
});

test('getPlacePhotoName: retries on a transient error then succeeds', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 2) {
      const err = new TypeError('fetch failed');
      (err as { cause?: unknown }).cause = { code: 'ECONNRESET' };
      throw err;
    }
    return jsonResponse({ photos: [{ name: 'p/recovered', widthPx: 3000, heightPx: 2000 }] });
  });
  assert.equal(await getPlacePhotoName('place-flaky'), 'p/recovered');
  assert.equal(calls, 2);
});

// ── fetchWithRetry (transient network errors) ──────────────────────────

function transientError(code: string): Error {
  // Shape undici uses: `TypeError: fetch failed` with `err.cause.code`.
  const err = new TypeError('fetch failed');
  (err as { cause?: unknown }).cause = { code };
  return err;
}

test('getPlaceDetails: retries on a transient ECONNRESET then succeeds', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 3) throw transientError('ECONNRESET');
    return jsonResponse({ addressComponents: [{ types: ['locality'], longText: 'Recovered City' }] });
  });
  const result = await getPlaceDetails('place-flaky');
  assert.equal(calls, 3);
  assert.equal(result?.city, 'Recovered City');
});

test('getPlaceDetails: propagates a transient error that survives every attempt', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    throw transientError('ECONNRESET');
  });
  await assert.rejects(getPlaceDetails('place-down'), /fetch failed/);
  assert.equal(calls, 3); // exhausted all attempts
});

test('getPlaceDetails: does not retry a non-transient error', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    throw new Error('boom'); // not a recognised transport failure
  });
  await assert.rejects(getPlaceDetails('place-x'), /boom/);
  assert.equal(calls, 1); // thrown on the first attempt, no retry
});

test('autocomplete: retries on a transient socket error then succeeds', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 2) throw transientError('UND_ERR_SOCKET');
    return jsonResponse({
      suggestions: [{ placePrediction: { placeId: 'p1', text: { text: 'Venue One' } } }],
    });
  });
  const result = await autocomplete('venue');
  assert.equal(calls, 2);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.placeId, 'p1');
});

// ── getPlacePhotoMediaUrl ───────────────────────────────────────────────

test('getPlacePhotoMediaUrl: returns null when API key is missing', () => {
  delete process.env.GOOGLE_PLACES_API_KEY;
  assert.equal(getPlacePhotoMediaUrl('places/abc/photos/xyz'), null);
});

test('getPlacePhotoMediaUrl: returns null when photoName is empty', () => {
  assert.equal(getPlacePhotoMediaUrl(''), null);
});

test('getPlacePhotoMediaUrl: builds the media url with default maxWidthPx', () => {
  const url = getPlacePhotoMediaUrl('places/abc/photos/xyz');
  assert.ok(url);
  assert.ok(url!.startsWith('https://places.googleapis.com/v1/places/abc/photos/xyz/media'));
  assert.ok(url!.includes('maxWidthPx=1200'));
  assert.ok(url!.includes('key=test-key'));
});

test('getPlacePhotoMediaUrl: strips leading slashes from photoName', () => {
  const url = getPlacePhotoMediaUrl('///places/abc/photos/xyz', 800);
  assert.ok(url);
  assert.ok(url!.includes('/v1/places/abc/photos/xyz/media'));
  assert.ok(url!.includes('maxWidthPx=800'));
});

test('getPlacePhotoMediaUrl: url-encodes the API key', () => {
  process.env.GOOGLE_PLACES_API_KEY = 'a key & special';
  const url = getPlacePhotoMediaUrl('p/x');
  assert.ok(url);
  assert.ok(url!.includes('key=a%20key%20%26%20special'));
});

// ── pickBestPhotoName ──────────────────────────────────────────────────

test('pickBestPhotoName: returns null for empty / non-array input', () => {
  assert.equal(pickBestPhotoName(undefined), null);
  assert.equal(pickBestPhotoName(null), null);
  assert.equal(pickBestPhotoName([]), null);
});

test('pickBestPhotoName: picks first landscape >=1.3 ratio and >=1600 width', () => {
  const photos = [
    { name: 'p/portrait', widthPx: 3000, heightPx: 4000 },         // ratio 0.75 (portrait)
    { name: 'p/small-landscape', widthPx: 1200, heightPx: 800 },   // landscape but < 1600 wide
    { name: 'p/good-hero', widthPx: 3000, heightPx: 2000 },        // ratio 1.5, 3000 wide ← pick
    { name: 'p/another-good', widthPx: 4800, heightPx: 2700 },     // also good, but later
  ];
  assert.equal(pickBestPhotoName(photos), 'p/good-hero');
});

test('pickBestPhotoName: falls back to photos[0] when none of the top 5 qualify', () => {
  const photos = [
    { name: 'p/portrait-1', widthPx: 2000, heightPx: 3000 },
    { name: 'p/portrait-2', widthPx: 1800, heightPx: 2400 },
    { name: 'p/tiny-landscape', widthPx: 800, heightPx: 600 },
  ];
  assert.equal(pickBestPhotoName(photos), 'p/portrait-1');
});

test('pickBestPhotoName: only considers the top 5 candidates', () => {
  const photos = [
    { name: 'p/portrait', widthPx: 1000, heightPx: 2000 },
    { name: 'p/portrait', widthPx: 1000, heightPx: 2000 },
    { name: 'p/portrait', widthPx: 1000, heightPx: 2000 },
    { name: 'p/portrait', widthPx: 1000, heightPx: 2000 },
    { name: 'p/portrait', widthPx: 1000, heightPx: 2000 },
    { name: 'p/late-but-good', widthPx: 4000, heightPx: 2500 },
  ];
  // The good landscape is at index 5, so it's ignored; falls back to photos[0].
  assert.equal(pickBestPhotoName(photos), 'p/portrait');
});

test('pickBestPhotoName: skips entries missing dimensions but still returns photos[0] fallback', () => {
  const photos = [
    { name: 'p/no-dims' },
    { name: 'p/zero-height', widthPx: 2000, heightPx: 0 },
    { name: 'p/good', widthPx: 3000, heightPx: 1800 },
  ];
  assert.equal(pickBestPhotoName(photos), 'p/good');
});


// ── Session tokens, charging, and the coordinate refresh ────────────────

test('autocomplete + getPlaceDetails: carry the session token Google bills a session by', async () => {
  const token = '2f1c7a0e-7c0b-4d57-9a55-0f6f5e6f2b11';
  let autocompleteBody: Record<string, unknown> = {};
  let detailsUrl = '';
  stubFetch(async (url, init) => {
    const u = String(url);
    if (u.includes('places:autocomplete')) {
      autocompleteBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ suggestions: [] });
    }
    detailsUrl = u;
    return jsonResponse({});
  });

  await autocomplete('fillmore', undefined, { sessionToken: token });
  await getPlaceDetails('place-s', { sessionToken: token });
  assert.equal(autocompleteBody.sessionToken, token);
  assert.equal(new URL(detailsUrl).searchParams.get('sessionToken'), token);
});

test('autocomplete: sends no sessionToken field when none is given', async () => {
  let body: Record<string, unknown> = {};
  stubFetch(async (_url, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return jsonResponse({ suggestions: [] });
  });
  await autocomplete('fillmore');
  assert.equal('sessionToken' in body, false);
});

test('getPlaceDetails: url-encodes the place id', async () => {
  let urlSeen = '';
  stubFetch(async (url) => {
    urlSeen = String(url);
    return jsonResponse({});
  });
  await getPlaceDetails('a/b?c');
  assert.ok(urlSeen.includes('/places/a%2Fb%3Fc?'));
});

test('a user past their Places sub-cap is refused before any request is sent', async () => {
  const saved = {
    details: process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY,
    auto: process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY,
  };
  process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '2';
  process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY = '3';
  let fetches = 0;
  stubFetch(async (url) => {
    fetches++;
    return String(url).includes('places:autocomplete')
      ? jsonResponse({ suggestions: [] })
      : jsonResponse({});
  });
  const userId = `places-cap-${Math.random()}`;
  try {
    await runAsUser({ userId }, async () => {
      await getPlaceDetails('p1');
      await getPlaceLocation('p2');
      // Details and the coordinate refresh draw on the same sub-cap.
      await assert.rejects(() => getPlaceDetails('p3'), (err) => isDailyLimitError(err) && err.limit === 'places');
      await assert.rejects(() => getPlaceLocation('p4'), (err) => isDailyLimitError(err));
      assert.equal(fetches, 2);

      for (let i = 0; i < 3; i++) await autocomplete('query');
      await assert.rejects(() => autocomplete('query'), (err) => isDailyLimitError(err) && err.limit === 'places');
      assert.equal(fetches, 5);
    });
    // Another user is unaffected: there is no shared pool.
    await runAsUser({ userId: `${userId}-other` }, () => getPlaceDetails('p5'));
    assert.equal(fetches, 6);
  } finally {
    if (saved.details === undefined) delete process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
    else process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = saved.details;
    if (saved.auto === undefined) delete process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY;
    else process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY = saved.auto;
  }
});

test('an exempt account is never refused by the Places sub-caps', async () => {
  const saved = process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
  process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1';
  let fetches = 0;
  stubFetch(async () => {
    fetches++;
    return jsonResponse({});
  });
  try {
    await runAsUser({ userId: `places-exempt-${Math.random()}`, exempt: true }, async () => {
      for (let i = 0; i < 5; i++) await getPlaceDetails(`p${i}`);
    });
    assert.equal(fetches, 5);
  } finally {
    if (saved === undefined) delete process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
    else process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = saved;
  }
});

test('getPlacePhotoName is not charged: the IDs-only SKU is free', async () => {
  const saved = process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
  process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1';
  stubFetch(async () => jsonResponse({ photos: [{ name: 'places/x/photos/y' }] }));
  try {
    await runAsUser({ userId: `places-photo-${Math.random()}` }, async () => {
      for (let i = 0; i < 4; i++) {
        assert.equal(await getPlacePhotoName('p'), 'places/x/photos/y');
      }
    });
  } finally {
    if (saved === undefined) delete process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
    else process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = saved;
  }
});

test('getPlaceLocation: asks for coordinates only and parses them', async () => {
  let mask: string | undefined;
  stubFetch(async (_url, init) => {
    mask = (init?.headers as Record<string, string>)['X-Goog-FieldMask'];
    return jsonResponse({ location: { latitude: 51.5, longitude: -0.12 } });
  });
  assert.deepEqual(await getPlaceLocation('place-l'), { latitude: 51.5, longitude: -0.12 });
  assert.equal(mask, 'location');
});

test('getPlaceLocation: null without a key, on a non-OK response, a bad shape or no location', async () => {
  delete process.env.GOOGLE_PLACES_API_KEY;
  assert.equal(await getPlaceLocation('place-l'), null);
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';

  stubFetch(async () => new Response('gone', { status: 404 }));
  assert.equal(await getPlaceLocation('place-l'), null);

  stubFetch(async () => jsonResponse({ location: 'nowhere' }));
  assert.equal(await getPlaceLocation('place-l'), null);

  stubFetch(async () => jsonResponse({}));
  assert.equal(await getPlaceLocation('place-l'), null);
});

// A retry is a second request, and the first may have reached Google and
// been billed before the connection dropped.
test('every retried Places request is charged, not only the first', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 3) throw transientError('ECONNRESET');
    return jsonResponse({ addressComponents: [{ types: ['locality'], longText: 'City' }] });
  });
  const userId = `places-retry-${Math.random()}`;
  await runAsUser({ userId }, () => getPlaceDetails('place-flaky'));
  assert.equal(calls, 3);
  assert.equal(
    Math.round((await userDailyUsage(userId)).spentUsd * 1e6),
    3 * skuPriceMicros('places.details'),
  );
});

test('a retry the user cannot pay for is not sent', async () => {
  const saved = process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
  process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1';
  let calls = 0;
  stubFetch(async () => {
    calls++;
    throw transientError('ECONNRESET');
  });
  const userId = `places-retry-cap-${Math.random()}`;
  try {
    await assert.rejects(
      () => runAsUser({ userId }, () => getPlaceDetails('place-down')),
      (err) => isDailyLimitError(err) && err.limit === 'places',
    );
    assert.equal(calls, 1);
  } finally {
    if (saved === undefined) delete process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY;
    else process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = saved;
  }
});

test('retries of the free photo-name lookup stay free', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 2) throw transientError('ECONNRESET');
    return jsonResponse({ photos: [] });
  });
  const userId = `places-retry-free-${Math.random()}`;
  await runAsUser({ userId }, () => getPlacePhotoName('place-photo'));
  assert.equal(calls, 2);
  assert.equal((await userDailyUsage(userId)).spentUsd, 0);
});
