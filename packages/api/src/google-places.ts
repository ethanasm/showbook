import { z } from 'zod';
import { child } from '@showbook/observability';
import { isTransientFetchError, transientErrorCode } from './transient-fetch';
import { chargePaidCall, type PaidSku } from './spend';

const log = child({ component: 'api.google-places' });

const BASE_URL = 'https://places.googleapis.com/v1';

function getApiKey() {
  return process.env.GOOGLE_PLACES_API_KEY ?? '';
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retry transient network failures a couple of times with short backoff.
// HTTP error *responses* (4xx/5xx) don't throw from `fetch`, so they bypass
// this and are handled by each caller's `res.ok` check. A non-transient throw
// (or a transient one that survives every attempt — i.e. a real Google Places
// outage) propagates so it still surfaces under the `error_volume` health gauge.
//
// `sku` is the billable SKU of the request, or null for the free photo-name
// lookup. The caller charges the first attempt before calling this. A retry
// is a second request, and the first one may have reached Google and been
// billed before the connection dropped or the deadline passed, so every
// retry is charged again first. If the actor cannot pay for it, the charge
// throws `DailyLimitError` and the retry is not sent.
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  call: string,
  sku: PaidSku | null,
  attempts = 3,
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1 && sku) await chargePaidCall(sku);
    try {
      // Each attempt gets its own 8s deadline on a fresh connection.
      return await fetch(url, { ...init, signal: AbortSignal.timeout(8_000) });
    } catch (err) {
      lastErr = err;
      if (attempt >= attempts || !isTransientFetchError(err)) throw err;
      log.warn(
        { event: 'places.request.retry', call, code: transientErrorCode(err) },
        'Transient Google Places network error; retrying',
      );
      await sleep(attempt * 300);
    }
  }
  throw lastErr;
}

export interface PlaceSuggestion {
  placeId: string;
  displayName: string;
  formattedAddress: string;
}

/**
 * What a details call returns. There is no `name`: Google's `displayName` is
 * a Pro-SKU field, and one Pro field bills the whole call at $17/1k instead
 * of $5/1k. Callers take the venue's name from the autocomplete suggestion
 * the user picked (`PlaceSuggestion.displayName`), which costs nothing extra.
 */
export interface PlaceDetails {
  city: string;
  stateRegion: string | null;
  country: string;
  latitude: number;
  longitude: number;
  googlePlaceId: string;
  photoUrl: string | null;
}

// Google Places API (New) response shapes. Only the fields actually consumed
// are typed; everything else is permitted via passthrough so an additive
// upstream change doesn't blow up our parse.
const AutocompleteResponseSchema = z
  .object({
    suggestions: z
      .array(
        z
          .object({
            placePrediction: z
              .object({
                placeId: z.string(),
                text: z.object({ text: z.string() }).partial().optional(),
                structuredFormat: z
                  .object({
                    mainText: z.object({ text: z.string() }).partial().optional(),
                    secondaryText: z.object({ text: z.string() }).partial().optional(),
                  })
                  .partial()
                  .optional(),
              })
              .optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

const AddressComponentSchema = z
  .object({
    types: z.array(z.string()).optional(),
    longText: z.string().optional(),
    shortText: z.string().optional(),
  })
  .passthrough();

const PhotoSchema = z
  .object({
    name: z.string().optional(),
    widthPx: z.number().optional(),
    heightPx: z.number().optional(),
    authorAttributions: z
      .array(z.object({ displayName: z.string().optional(), uri: z.string().optional() }).passthrough())
      .optional(),
    googleMapsUri: z.string().optional(),
  })
  .passthrough();

const PlaceDetailsResponseSchema = z
  .object({
    location: z
      .object({ latitude: z.number(), longitude: z.number() })
      .partial()
      .optional(),
    addressComponents: z.array(AddressComponentSchema).optional(),
    photos: z.array(PhotoSchema).optional(),
  })
  .passthrough();

const PlacePhotosResponseSchema = z
  .object({
    photos: z.array(PhotoSchema).optional(),
  })
  .passthrough();

/**
 * Session tokens are opaque strings Google requires to be URL- and
 * filename-safe; it recommends a version 4 UUID. The same pattern validates
 * tokens arriving from the clients.
 */
export const PLACES_SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export interface PlacesSessionOptions {
  /**
   * Autocomplete session token. The client makes one per search box session
   * and sends it with every keystroke request and with the details call that
   * ends the session. With an Essentials details call ending it, Google bills
   * the first 12 autocomplete requests of the session and nothing for the
   * rest; without a token every request is billed.
   */
  sessionToken?: string;
}

/**
 * COST CONTRACT: every request here is a billable Autocomplete Request
 * ($2.83/1k) charged to the current cost actor before it is sent, and
 * refused with `DailyLimitError` once the actor's daily budget or
 * autocomplete sub-cap is used up.
 */
export async function autocomplete(
  input: string,
  types?: string[],
  opts: PlacesSessionOptions = {},
): Promise<PlaceSuggestion[]> {
  const API_KEY = getApiKey();
  if (!API_KEY || input.length < 2) return [];

  await chargePaidCall('places.autocomplete');

  // Places API (New): each place has a single primary type from a leaf
  // category (e.g. `performing_arts_theater`, `concert_hall`). Filtering
  // by the umbrella `establishment` excludes those leaves, which is why
  // a broad venue search needs to send no filter at all. Callers that
  // genuinely want a narrow filter (city picker, etc.) pass explicit
  // types.
  const body: Record<string, unknown> = { input };
  if (types && types.length > 0) {
    body.includedPrimaryTypes = types;
  }
  if (opts.sessionToken) {
    body.sessionToken = opts.sessionToken;
  }

  const res = await fetchWithRetry(
    `${BASE_URL}/places:autocomplete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': API_KEY,
      },
      body: JSON.stringify(body),
    },
    'autocomplete',
    'places.autocomplete',
  );

  if (!res.ok) {
    const errorText = await res.text();
    log.error({ event: 'places.autocomplete.error', status: res.status, body: errorText.substring(0, 200) }, 'autocomplete error');
    return [];
  }

  const raw = await res.json();
  const parsed = AutocompleteResponseSchema.safeParse(raw);
  if (!parsed.success) {
    log.error(
      { event: 'places.autocomplete.parse_failed', issues: parsed.error.issues.slice(0, 5) },
      'autocomplete response did not match expected shape',
    );
    return [];
  }

  const suggestions = parsed.data.suggestions ?? [];

  return suggestions.flatMap((s) => {
    const p = s.placePrediction;
    if (!p) return [];
    return [
      {
        placeId: p.placeId,
        displayName:
          p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
        formattedAddress: p.structuredFormat?.secondaryText?.text ?? '',
      },
    ];
  });
}

// Fields a paid details call may request. COST CONTRACT: every field here is
// in Google's "Place Details Essentials" SKU ($5/1k) or the free IDs-only SKU
// (`photos`). Google bills a call at the highest SKU among the fields asked
// for, so adding any Pro field (`displayName`, `primaryType`, `googleMapsUri`,
// ...) re-prices every call to $17/1k and makes the spend meter, which charges
// $5/1k, under-count. Verified against Google's Place Details (New) field
// list on 2026-12-12. A unit test pins this mask.
export const PLACE_DETAILS_FIELD_MASK = 'location,addressComponents,photos';

/**
 * Coordinates, address parts and best photo name for a place. A billable
 * Essentials details call, charged to the current cost actor before it is
 * sent (`DailyLimitError` when over budget). Pass the autocomplete session's
 * token so the call closes that session.
 */
export async function getPlaceDetails(
  placeId: string,
  opts: PlacesSessionOptions = {},
): Promise<PlaceDetails | null> {
  const API_KEY = getApiKey();
  if (!API_KEY) return null;

  await chargePaidCall('places.details');

  const query = new URLSearchParams({ languageCode: 'en' });
  if (opts.sessionToken) query.set('sessionToken', opts.sessionToken);
  const res = await fetchWithRetry(
    `${BASE_URL}/places/${encodeURIComponent(placeId)}?${query.toString()}`,
    {
      headers: {
        'X-Goog-Api-Key': API_KEY,
        'X-Goog-FieldMask': PLACE_DETAILS_FIELD_MASK,
      },
    },
    'getPlaceDetails',
    'places.details',
  );

  if (!res.ok) return null;

  const raw = await res.json();
  const parsed = PlaceDetailsResponseSchema.safeParse(raw);
  if (!parsed.success) {
    log.error(
      { event: 'places.details.parse_failed', placeId, issues: parsed.error.issues.slice(0, 5) },
      'place details response did not match expected shape',
    );
    return null;
  }
  const data = parsed.data;

  const components = data.addressComponents ?? [];
  const find = (type: string): string | null => {
    const comp = components.find((c) => c.types?.includes(type));
    return comp?.longText ?? comp?.shortText ?? null;
  };

  return {
    city: find('locality') ?? find('administrative_area_level_2') ?? '',
    stateRegion: find('administrative_area_level_1'),
    country: find('country') ?? 'US',
    latitude: data.location?.latitude ?? 0,
    longitude: data.location?.longitude ?? 0,
    googlePlaceId: placeId,
    photoUrl: pickBestPhotoName(data.photos),
  };
}

const PlaceLocationResponseSchema = z
  .object({
    location: z.object({ latitude: z.number(), longitude: z.number() }).partial().optional(),
  })
  .passthrough();

/**
 * Coordinates only, for the 30-day refresh of stored Google coordinates
 * (Google's Places policies allow caching latitude/longitude for 30
 * consecutive calendar days; a place ID may be kept indefinitely). A billable
 * Essentials details call ($5/1k), charged like `getPlaceDetails`.
 */
export async function getPlaceLocation(
  placeId: string,
): Promise<{ latitude: number; longitude: number } | null> {
  const API_KEY = getApiKey();
  if (!API_KEY) return null;

  await chargePaidCall('places.details');

  const res = await fetchWithRetry(
    `${BASE_URL}/places/${encodeURIComponent(placeId)}`,
    { headers: { 'X-Goog-Api-Key': API_KEY, 'X-Goog-FieldMask': 'location' } },
    'getPlaceLocation',
    'places.details',
  );
  if (!res.ok) return null;

  const parsed = PlaceLocationResponseSchema.safeParse(await res.json());
  if (!parsed.success) {
    log.error(
      { event: 'places.details.parse_failed', placeId, call: 'getPlaceLocation', issues: parsed.error.issues.slice(0, 5) },
      'place location response did not match expected shape',
    );
    return null;
  }
  const { latitude, longitude } = parsed.data.location ?? {};
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  return { latitude, longitude };
}

export interface PlacePhoto {
  name: string;
  author: string | null;
  authorUrl: string | null;
  /** The photo itself on Google Maps. */
  sourceUrl: string | null;
}

/** Google's contributor links can come without a scheme ("//maps.google.com/..."). */
function httpsUrl(uri: string | undefined): string | null {
  if (!uri) return null;
  const url = uri.startsWith('//') ? `https:${uri}` : uri;
  return url.startsWith('https://') ? url : null;
}

// Photo-only Place Details lookup for the nightly venue-photo refresh.
//
// COST CONTRACT — the field mask here is what keeps the refresh free. The
// `photos` field belongs to Google's "Place Details Essentials (IDs Only)"
// SKU, which is $0 at unlimited volume, so this call is not metered. The
// getPlaceDetails() mask above adds Essentials fields ($5/1k); until
// 2026-12 it also asked for `displayName`, a Pro field, which billed the
// entire call at $17/1k — that is what turned the full-corpus nightly
// refresh into ~$10/day in 2026-06. Only IDs-Only fields (id, name, photos,
// attributions) may ever be added to this mask; anything else silently
// re-prices every nightly call.
//
// The author and the photo's Maps link are part of `photos`, so the credit
// comes with the name at no cost.
//
// Null means no photo, or a request Google refused. Pass `throwOnError` to
// tell the two apart.
export async function getPlacePhoto(
  placeId: string,
  { throwOnError = false }: { throwOnError?: boolean } = {},
): Promise<PlacePhoto | null> {
  const API_KEY = getApiKey();
  if (!API_KEY) return null;

  const res = await fetchWithRetry(
    `${BASE_URL}/places/${encodeURIComponent(placeId)}`,
    {
      headers: {
        'X-Goog-Api-Key': API_KEY,
        'X-Goog-FieldMask': 'photos',
      },
    },
    'getPlacePhotoName',
    null,
  );

  if (!res.ok) {
    if (throwOnError) throw new Error(`Place photos ${res.status}`);
    return null;
  }

  const raw = await res.json();
  const parsed = PlacePhotosResponseSchema.safeParse(raw);
  if (!parsed.success) {
    log.error(
      { event: 'places.details.parse_failed', placeId, call: 'getPlacePhotoName', issues: parsed.error.issues.slice(0, 5) },
      'place photos response did not match expected shape',
    );
    if (throwOnError) throw new Error('Place photos response not understood');
    return null;
  }
  const photos = parsed.data.photos ?? [];
  const name = pickBestPhotoName(photos);
  if (!name) return null;
  const photo = photos.find((p) => p.name === name);
  const author = photo?.authorAttributions?.[0];
  return {
    name,
    author: author?.displayName?.trim() || null,
    authorUrl: httpsUrl(author?.uri),
    sourceUrl: httpsUrl(photo?.googleMapsUri),
  };
}

/** `getPlacePhoto` for callers that only serve the picture. */
export async function getPlacePhotoName(placeId: string): Promise<string | null> {
  return (await getPlacePhoto(placeId))?.name ?? null;
}

// Iterate the top 5 Places photos and pick the first that looks like a hero:
// landscape (ratio >= 1.3) and large enough (width >= 1600px). Google's
// top-ranked photo is usually fine, but for ~20% of venues it's a portrait
// food shot or a tight marquee close-up — this picks the next viable
// landscape instead. Falls back to photos[0] when nothing matches so we
// never regress to "no photo at all".
//
// Accepts `unknown` so callers parsing arbitrary JSON can hand the
// `photos` field directly; the guards below cope with any shape.
export function pickBestPhotoName(photos: unknown): string | null {
  if (!Array.isArray(photos) || photos.length === 0) return null;
  const MIN_RATIO = 1.3;
  const MIN_WIDTH = 1600;
  const candidates = photos.slice(0, 5);
  for (const photo of candidates) {
    const name = (photo as { name?: unknown })?.name;
    const w = Number((photo as { widthPx?: unknown })?.widthPx);
    const h = Number((photo as { heightPx?: unknown })?.heightPx);
    if (typeof name !== 'string' || !name || !Number.isFinite(w) || !Number.isFinite(h) || h <= 0) continue;
    if (w / h >= MIN_RATIO && w >= MIN_WIDTH) return name;
  }
  const first = photos[0] as { name?: unknown } | undefined;
  return typeof first?.name === 'string' ? first.name : null;
}

export function getPlacePhotoMediaUrl(photoName: string, maxWidthPx = 1200): string | null {
  const API_KEY = getApiKey();
  if (!API_KEY || !photoName) return null;
  const normalized = photoName.replace(/^\/+/, '');
  return `${BASE_URL}/${normalized}/media?maxWidthPx=${maxWidthPx}&key=${encodeURIComponent(API_KEY)}`;
}
