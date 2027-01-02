// Ticketmaster Discovery API client
// https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/

import { recordLimitUse } from './limit-usage';
import type { SaleInput } from './performance-sales';
import { takeTicketmasterCall } from './spend';
import { timeZoneAt } from './venue-time-zone';
import { child } from '@showbook/observability';
import { addDays, instantInZone, isTimeZone, LAST_ZONE_ON_EARTH } from '@showbook/shared';

const log = child({ component: 'api.ticketmaster', provider: 'ticketmaster' });

const BASE_URL = "https://app.ticketmaster.com/discovery/v2";
function getApiKey(): string | undefined {
  return process.env.TICKETMASTER_API_KEY;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TMImage {
  ratio: string;
  url: string;
  width: number;
  height: number;
  fallback: boolean;
}

export interface TMVenue {
  id: string;
  name: string;
  postalCode?: string;
  timezone?: string;
  city?: { name: string };
  state?: { name: string; stateCode: string };
  country?: { name: string; countryCode: string };
  address?: { line1?: string };
  generalInfo?: { generalRule?: string; childRule?: string };
  location?: { longitude: string; latitude: string };
  images?: TMImage[];
}

export interface TMAttraction {
  id: string;
  name: string;
  url?: string;
  externalLinks?: {
    musicbrainz?: Array<{ id: string }>;
    spotify?: Array<{ url: string }>;
  };
  images?: TMImage[];
  classifications?: Array<{
    primary?: boolean;
    segment?: { name: string };
    genre?: { name: string };
    subGenre?: { name: string };
    type?: { name: string };
    subType?: { name: string };
  }>;
  upcomingEvents?: Record<string, number>;
}

export interface TMEvent {
  id: string;
  name: string;
  url?: string;
  images?: TMImage[];
  dates: {
    start: {
      localDate: string;
      localTime?: string;
      dateTime?: string;
      dateTBD?: boolean;
      dateTBA?: boolean;
      timeTBA?: boolean;
      noSpecificTime?: boolean;
    };
    end?: { dateTime?: string; approximate?: boolean; noSpecificTime?: boolean };
    timezone?: string;
    status?: { code: string };
  };
  sales?: {
    public?: {
      startDateTime?: string;
      endDateTime?: string;
      startTBD?: boolean;
      /** Not in the documentation, which names only the one above. */
      startTBA?: boolean;
    };
    presales?: Array<{
      name?: string;
      startDateTime?: string;
      endDateTime?: string;
      url?: string;
      description?: string;
    }>;
  };
  classifications?: Array<{
    primary?: boolean;
    segment?: { id: string; name: string };
    genre?: { id: string; name: string };
    subGenre?: { id: string; name: string };
    type?: { id: string; name: string };
    subType?: { id: string; name: string };
  }>;
  _embedded?: {
    venues?: TMVenue[];
    attractions?: TMAttraction[];
  };
}

interface TMPageResponse<T> {
  _embedded?: { events?: T[]; venues?: T[]; attractions?: T[] };
  page: {
    size: number;
    totalElements: number;
    totalPages: number;
    number: number;
  };
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class TMError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: string,
  ) {
    super(message);
    this.name = "TMError";
  }
}

/**
 * The calling user has used their daily share of the Ticketmaster key, or
 * all users together have used the pool it comes from (`spend.ts`: the
 * 5,000/day quota minus a reserve for the nightly crons). A `TMError(429)` so every caller that
 * already degrades on a Ticketmaster rate limit degrades the same way here;
 * the tRPC layer turns an uncaught one into the daily-limit response.
 */
export class TmDailyShareError extends TMError {
  constructor() {
    super('Ticketmaster daily share used up', 429);
    this.name = 'TmDailyShareError';
  }
}

/**
 * True once a call has spent its 429 retry budget. Batch jobs stop on it
 * (one warn, partial counts) instead of logging an error per row against
 * a key that will keep refusing, the same shape as
 * `setlist.corpus_fill.rate_limited`.
 */
export function isTmRateLimited(err: unknown): boolean {
  return err instanceof TMError && err.status === 429;
}

// ---------------------------------------------------------------------------
// Rate limiter
// ---------------------------------------------------------------------------

let lastRequestTime = 0;
const MIN_INTERVAL_MS = 200; // 5 req/sec

/** Per-attempt deadline for background callers (crons, ingest, enrichment). */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * 429 retries before giving up. Was unbounded: a sustained 429 (the shared
 * key's 5 req/s spike arrest under a busy cron, or the 5,000/day quota
 * running out) kept a request retrying every ~1.2s until TM relented,
 * which for the daily quota meant until the 04:30 UTC reset. Bounded, the
 * caller gets a TMError(429); batch jobs check `isTmRateLimited` and stop.
 */
const DEFAULT_MAX_429_RETRIES = 3;
const RETRY_429_DELAY_MS = 1000;
/**
 * Random extra wait per 429 retry. Callers that started in the same tick
 * (the import's 8-wide fan-out, matchFestivalArtists) get refused
 * together; without jitter they all retried at exactly +1s and were
 * refused together again, which a bounded budget turns into dropped
 * results.
 */
const RETRY_429_JITTER_MS = 500;

/**
 * Per-call knobs for interactive callers. Background jobs keep the
 * defaults; a search box should fail fast to an empty section instead of
 * holding the user for the full background budget.
 */
export interface TMRequestOptions {
  /** Abort each attempt after this many ms. Default 10s. */
  timeoutMs?: number;
  /** How many times to retry a 429 before throwing. Default 3. */
  max429Retries?: number;
}

/**
 * Budget for calls a person is actively waiting on (global search, the Add
 * page's Ticketmaster prefill). Warm TM answers in ~250-350ms, so 4s per
 * attempt is generous; one 429 retry covers a spike-arrest blip without
 * letting a sustained 429 hold the UI. Worst case is roughly 4s + 1s + 4s,
 * against 10s per attempt with unbounded 429 retries before.
 */
export const TM_INTERACTIVE: Readonly<TMRequestOptions> = Object.freeze({
  timeoutMs: 4_000,
  max429Retries: 1,
});

/**
 * Space requests MIN_INTERVAL_MS apart. Deliberately not a strict queue:
 * the Spotify / Apple Music import fans out up to 200 attraction lookups
 * 8-wide, and a queue would park an interactive search behind that whole
 * backlog. Overlapping callers can still burst past 5 req/s; the bounded
 * 429 retry below absorbs that.
 */
async function waitForSlot(): Promise<void> {
  const timeSinceLastRequest = Date.now() - lastRequestTime;
  // A clock set back leaves the last request in the future: wait one interval, not until then.
  if (timeSinceLastRequest < MIN_INTERVAL_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(MIN_INTERVAL_MS, MIN_INTERVAL_MS - timeSinceLastRequest)),
    );
  }
  lastRequestTime = Date.now();
}

async function rateLimitedFetch(
  url: string,
  opts: TMRequestOptions = {},
  attempt = 0,
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const max429Retries = opts.max429Retries ?? DEFAULT_MAX_429_RETRIES;
  // One unit of the calling user's daily share per logical call (retries of
  // the same call are not charged again). System work is not limited here.
  if (attempt === 0 && !(await takeTicketmasterCall())) {
    throw new TmDailyShareError();
  }
  await waitForSlot();

  const startedAt = Date.now();
  // Each try, answered or not: a call that reached them counts on their side.
  void recordLimitUse('ticketmaster_requests');
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const durationMs = Date.now() - startedAt;
  if (response.status === 429) {
    if (attempt >= max429Retries) {
      log.warn(
        { event: 'tm.request.rate_limited_exhausted', attempt, durationMs },
        'Ticketmaster 429 retry budget exhausted',
      );
      return response;
    }
    log.warn({ event: 'tm.request.rate_limited', attempt, durationMs }, 'Ticketmaster 429, retrying');
    await new Promise((resolve) =>
      setTimeout(resolve, RETRY_429_DELAY_MS + Math.random() * RETRY_429_JITTER_MS),
    );
    return rateLimitedFetch(url, opts, attempt + 1);
  }
  if (!response.ok) {
    log.warn({ event: 'tm.request.error', status: response.status, durationMs }, 'Ticketmaster non-OK response');
  } else {
    log.debug({ event: 'tm.request.ok', status: response.status, durationMs }, 'Ticketmaster request');
  }
  return response;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

let warnedNoKey = false;
function isApiKeyMissing(): boolean {
  const key = getApiKey();
  if (key && key.length > 0) return false;
  if (!warnedNoKey) {
    warnedNoKey = true;
    log.warn(
      { event: 'tm.request.skipped_no_key' },
      'TICKETMASTER_API_KEY not set; Ticketmaster calls will return empty results',
    );
  }
  return true;
}

function buildUrl(path: string, params: Record<string, string | undefined>): string {
  const url = new URL(`${BASE_URL}${path}`);
  url.searchParams.set("apikey", getApiKey() ?? "");
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

async function tmFetch<T>(url: string, opts?: TMRequestOptions): Promise<T> {
  const response = await rateLimitedFetch(url, opts);
  if (!response.ok) {
    const body = await response.text();
    throw new TMError(
      `Ticketmaster API error: ${response.status}`,
      response.status,
      body,
    );
  }
  return response.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function searchEvents(params: {
  keyword?: string;
  venueId?: string;
  attractionId?: string;
  latlong?: string;
  radius?: number;
  unit?: string;
  startDateTime?: string;
  endDateTime?: string;
  /** Only shows whose public sale opens after this. */
  onsaleStartDateTime?: string;
  classificationName?: string;
  size?: number;
  page?: number;
}, opts?: TMRequestOptions): Promise<{ events: TMEvent[]; totalElements: number; totalPages: number }> {
  if (isApiKeyMissing()) return { events: [], totalElements: 0, totalPages: 0 };
  const url = buildUrl("/events.json", {
    keyword: params.keyword,
    venueId: params.venueId,
    attractionId: params.attractionId,
    latlong: params.latlong,
    radius: params.radius?.toString(),
    unit: params.unit,
    startDateTime: params.startDateTime,
    endDateTime: params.endDateTime,
    onsaleStartDateTime: params.onsaleStartDateTime,
    classificationName: params.classificationName,
    size: params.size?.toString(),
    page: params.page?.toString(),
  });

  const data = await tmFetch<TMPageResponse<TMEvent>>(url, opts);
  return {
    events: data._embedded?.events ?? [],
    totalElements: data.page.totalElements,
    totalPages: data.page.totalPages,
  };
}

export async function getVenue(tmVenueId: string): Promise<TMVenue | null> {
  if (isApiKeyMissing()) return null;
  try {
    const url = buildUrl(`/venues/${encodeURIComponent(tmVenueId)}.json`, {});
    return await tmFetch<TMVenue>(url);
  } catch (err) {
    if (err instanceof TMError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function getEvent(
  tmEventId: string,
  opts?: TMRequestOptions,
): Promise<TMEvent | null> {
  if (isApiKeyMissing()) return null;
  try {
    const url = buildUrl(`/events/${encodeURIComponent(tmEventId)}.json`, {});
    return await tmFetch<TMEvent>(url, opts);
  } catch (err) {
    if (err instanceof TMError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function getAttraction(
  tmAttractionId: string,
): Promise<TMAttraction | null> {
  if (isApiKeyMissing()) return null;
  try {
    const url = buildUrl(`/attractions/${encodeURIComponent(tmAttractionId)}.json`, {});
    return await tmFetch<TMAttraction>(url);
  } catch (err) {
    if (err instanceof TMError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function searchVenues(params: {
  keyword: string;
  stateCode?: string;
  countryCode?: string;
  size?: number;
}): Promise<TMVenue[]> {
  if (isApiKeyMissing()) return [];
  const url = buildUrl("/venues.json", {
    keyword: params.keyword,
    stateCode: params.stateCode,
    countryCode: params.countryCode,
    size: (params.size ?? 5).toString(),
  });
  const data = await tmFetch<TMPageResponse<TMVenue>>(url);
  return data._embedded?.venues ?? [];
}

export async function searchAttractions(
  keyword: string,
): Promise<TMAttraction[]> {
  if (isApiKeyMissing()) return [];
  const url = buildUrl("/attractions.json", { keyword });
  const data = await tmFetch<TMPageResponse<TMAttraction>>(url);
  return data._embedded?.attractions ?? [];
}

// ---------------------------------------------------------------------------
// Pure helpers (no network)
// ---------------------------------------------------------------------------

export function normalizeFestivalText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Pull a stable festival name out of a TM event name like
 * `"Outside Lands 2026 - Friday Single Day"` → `"Outside Lands"`. Used to
 * give every event in a multi-day festival the same `headliner` so the
 * existing `groupEventsIntoRuns` cluster key collapses them into one run,
 * regardless of which artist tops the per-day bill.
 *
 * Strategy: take the prefix before the first separator (`-`, `–`, `|`),
 * strip year tokens (`2026`, `'26`) and day-of-week tokens, then iteratively
 * peel trailing festival-noise tokens (`Festival`, `Music & Arts`, etc.) so
 * TM's three names for Outside Lands — `"Outside Lands"`,
 * `"Outside Lands Festival - FRIDAY Platinum"`, and
 * `"Outside Lands Music & Arts Festival"` — all canonicalize to the same
 * `"Outside Lands"` cluster key. Falls back to the original string when
 * stripping leaves nothing usable.
 */
export function extractFestivalName(eventName: string): string {
  // Split on the separator alone and trim each side, rather than baking
  // `\s*` into the separator regex — `\s*[-–|]\s*` is polynomial-ReDoS-
  // ambiguous on inputs full of whitespace and no separator.
  const prefix = eventName.split(/[-–|]/)[0]?.trim() ?? eventName;
  let stripped = prefix
    .replace(/\b(20\d{2}|'\d{2})\b/g, "")
    .replace(/\b(mon|tue|wed|thu|fri|sat|sun)(day)?\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  // Strip a trailing "[Music & Arts | Music | Arts] Festival" / "Fest" tail
  // in one match so the engine doesn't pick the shortest leftmost
  // alternative ("Arts Festival" inside "Music & Arts Festival") and leave
  // the qualifier behind. The optional inner group eats the qualifier word
  // when present, then `festival` / `fest` anchors the end.
  const TRAILING_NOISE =
    /\s+(?:music\s*(?:&|and)\s*arts\s+|music\s+|arts\s+)?(?:festival|fest)$/i;
  const next = stripped.replace(TRAILING_NOISE, "").trim();
  if (next.length > 0) stripped = next;
  return stripped.length > 0 ? stripped : eventName.trim();
}

function hasFestivalSignal(value: string): boolean {
  const normalized = normalizeFestivalText(value);
  return normalized.includes("festival") || /\bfest\b/.test(normalized);
}

// Stable Ticketmaster classification IDs. These are the public, documented
// segment + genre identifiers — they appear in TM's own URLs (e.g.
// ticketmaster.com/discover/...?categoryId=KZFzniwnSyZfZ7v7na) and don't
// change over time. We key off these instead of segment/genre *names*
// because TM is inconsistent about the human-readable label on individual
// events (a Broadway tour like Phantom of the Opera might come back with
// genre "Theatrical Production" or "Performance Art" rather than the
// literal substring "theatre"/"musical"), which used to cause Arts & Theatre
// events to fall through to the "concert" default.
const TM_SEGMENT_ID = {
  music: "KZFzniwnSyZfZ7v7nJ",
  artsTheatre: "KZFzniwnSyZfZ7v7na",
  film: "KZFzniwnSyZfZ7v7nn",
  miscellaneous: "KZFzniwnSyZfZ7v7n1",
} as const;

// Comedy genre under the Arts & Theatre segment. Every other Arts & Theatre
// genre (Theatre, Musical, Children's Theatre, Dance, Opera, Magic & Illusion,
// Performance Art, Cultural, Variety, Fine Art, Multimedia, Circus & Specialty
// Acts, Lectures & Seminars, Pre-Game Shows) is a stage performance and maps
// to "theatre".
const TM_GENRE_ID_COMEDY = "KnvZfZ7vAe1";

export type InferredKind =
  | "concert"
  | "theatre"
  | "comedy"
  | "festival"
  | "film"
  | "unknown";

// Known festival names that TM consistently mis-segments. Outside Lands, for
// example, comes back with no music classification at all (its events landed
// in the "unknown" bucket alongside parking-pass / suite-deposit listings).
// Kept tiny and explicit so it's not a substring trap; expand only when we
// confirm a festival is being miscategorised in prod.
const KNOWN_FESTIVAL_NAMES = ["outside lands"];

function matchesKnownFestivalName(eventName: string): boolean {
  const normalized = normalizeFestivalText(eventName);
  return KNOWN_FESTIVAL_NAMES.some((name) => normalized.includes(name));
}

export function inferKind(
  classifications?: TMEvent["classifications"],
  context?: { eventName?: string | null },
): InferredKind {
  const eventName = context?.eventName ?? "";

  // Festival detection runs FIRST and is name-driven, not segment-gated. TM
  // is wildly inconsistent about how festivals are classified — Outside Lands
  // 2026 comes back with no music segment at all (events landed in the
  // miscellaneous "unknown" bucket pre-fix). Pulling the festival check ahead
  // of the segment switch means a festival name (or genre/subGenre/type label
  // that says "Festival") wins regardless of what TM tagged the segment as.
  const labelText = (classifications ?? [])
    .flatMap((c) => [c.genre?.name, c.subGenre?.name, c.type?.name, c.subType?.name])
    .filter((name): name is string => Boolean(name))
    .join(" ");
  if (hasFestivalSignal(`${labelText} ${eventName}`)) {
    return "festival";
  }
  if (matchesKnownFestivalName(eventName)) {
    return "festival";
  }

  // No classifications at all means TM didn't tell us what kind of event
  // this is. We don't want to silently bucket those as concerts (that's how
  // the Orpheum theatre productions ended up mislabelled), so flag them as
  // "unknown" and let a human / admin sort them out.
  if (!classifications || classifications.length === 0) return "unknown";

  const primary =
    classifications.find((c) => c.primary) ?? classifications[0];
  const segmentId = primary?.segment?.id;

  if (segmentId === TM_SEGMENT_ID.film) {
    return "film";
  }

  if (segmentId === TM_SEGMENT_ID.artsTheatre) {
    const isComedy = classifications.some(
      (c) => c.genre?.id === TM_GENRE_ID_COMEDY,
    );
    return isComedy ? "comedy" : "theatre";
  }

  if (segmentId === TM_SEGMENT_ID.music) {
    return "concert";
  }

  // Miscellaneous segment, or a segment ID we don't recognise. Don't
  // pretend we know — surface as "unknown" so it's visible on Discover but
  // can't accidentally be added to a watchlist.
  return "unknown";
}

export function extractMusicbrainzId(attraction: TMAttraction): string | undefined {
  return attraction.externalLinks?.musicbrainz?.[0]?.id;
}

/**
 * TM's Discovery API returns two events for a given physical show when both
 * primary box-office tickets and resale-marketplace listings exist: a
 * primary event whose `url` has the form
 * `https://www.ticketmaster.com/<slug>/event/<id>`, and a resale event
 * whose `url` is the bare `https://www.ticketmaster.com/event/<id>`.
 * The bare-format URL renders "Page Not Found" on ticketmaster.com — it's
 * only meaningful inside the resale flow. Filter to primary URLs before
 * persisting as `ticket_url`.
 */
export function isPrimaryEventUrl(
  url: string | null | undefined,
): url is string {
  if (!url) return false;
  return /:\/\/[^/]+\/[^/]+\/event\//.test(url);
}

/**
 * Walk a TM event list and return the URL of the first event whose `url`
 * is a primary (slug-format) Ticketmaster link. Returns null when no
 * candidate qualifies — callers should leave `ticket_url` null rather
 * than store the resale-marketplace fallback.
 */
export function pickPrimaryEventUrl(
  events: ReadonlyArray<{ url?: string }>,
): string | null {
  for (const e of events) {
    if (isPrimaryEventUrl(e.url)) return e.url;
  }
  return null;
}

// ---------------------------------------------------------------------------
// On-sale status (pure, no network)
// ---------------------------------------------------------------------------
//
// These derive a normalized on-sale status + public-sale date from a raw
// TM event. They live here (not in @showbook/jobs) because they operate
// purely on the `TMEvent` shape owned by this package, and both the
// discover-ingest pipeline and the live performer-upcoming lookup need them.
// `@showbook/jobs` re-exports them for backward compatibility.

export type OnSaleStatus =
  | 'announced'
  | 'presale'
  | 'on_sale'
  | 'sold_out'
  | 'cancelled';

// TM Discovery API uses American spelling 'canceled'; accept both defensively.
function isCanceled(event: TMEvent): boolean {
  const code = event.dates?.status?.code;
  return code === 'canceled' || code === 'cancelled';
}

// TM emits dates.status.code='offsale' during the presale-only period
// because the *public* sale isn't open; trusting that verbatim used to
// mark presales as sold out — exactly the contradiction surfaced by
// "SOLD OUT — On sale MAY 20". Only treat 'offsale' as sold_out *after*
// the presale-window check has had a chance to claim the event.
function isExplicitlyOffSale(event: TMEvent): boolean {
  return event.dates?.status?.code === 'offsale';
}

function isCurrentlyInPresale(event: TMEvent, now: Date): boolean {
  return (
    event.sales?.presales?.some((p) => {
      const start = p.startDateTime ? new Date(p.startDateTime) : null;
      const end = p.endDateTime ? new Date(p.endDateTime) : null;
      const startedOrUnknown = !start || start <= now;
      const notYetEnded = !end || end > now;
      return startedOrUnknown && notYetEnded;
    }) ?? false
  );
}

export function determineOnSaleStatus(event: TMEvent): OnSaleStatus {
  // A cancelled event is a distinct outcome from "sold out" — the show
  // isn't happening at all. TM surfaces this as dates.status.code
  // ='canceled' (and we accept the British spelling defensively).
  if (isCanceled(event)) return 'cancelled';

  const now = new Date();
  const publicSale = event.sales?.public;
  const publicStart = publicSale?.startDateTime ? new Date(publicSale.startDateTime) : null;
  const publicEnd = publicSale?.endDateTime ? new Date(publicSale.endDateTime) : null;

  // The public sale hasn't opened yet — the event can't be sold out.
  // Distinguish presale (a currently-active entry in sales.presales[])
  // from announced (no presale window or all presale windows have passed).
  if (publicStart && publicStart > now) {
    return isCurrentlyInPresale(event, now) ? 'presale' : 'announced';
  }

  // Public sale has started (or there's no public-sale info at all).
  // From here, explicit 'offsale' or a past endDateTime means sold out.
  if (isExplicitlyOffSale(event)) return 'sold_out';
  if (publicEnd && publicEnd < now) return 'sold_out';

  return 'on_sale';
}

/** Longest believable gap between a sale opening and the show: 3 years. */
const MAX_ON_SALE_LEAD_MS = 3 * 365 * 24 * 60 * 60 * 1000;

/** The zone an event is played in, if its answer gives one or says where that is. */
export function eventTimeZone(event: TMEvent): string | null {
  const venue = event._embedded?.venues?.[0];
  const named = [event.dates?.timezone, venue?.timezone].find(isTimeZone);
  if (named) return named;
  const [latitude, longitude] = [Number(venue?.location?.latitude), Number(venue?.location?.longitude)];
  // 0, 0 stands for no coordinates.
  return latitude || longitude ? timeZoneAt(latitude, longitude) : null;
}

/** The instant a settled date is over on the venue's own clock, or everywhere when its zone isn't known. */
function endOfDay(event: TMEvent): Date | null {
  const date = event.dates?.start?.localDate;
  if (!date || !isDateSettled(event) || Number.isNaN(Date.parse(date))) return null;
  return instantInZone(addDays(date, 1), '00:00', eventTimeZone(event) ?? LAST_ZONE_ON_EARTH);
}

/**
 * A time from Ticketmaster at which a sale opens or ends, or null when it
 * can't be this show's. `dayEnds` is when the show's day is over, or null while
 * its date is a placeholder, which says nothing about how late a sale can be.
 */
function saleTime(
  value: string | undefined,
  localDate: string | undefined,
  dayEnds: Date | null,
  edge: 'opens' | 'ends' = 'opens',
): Date | null {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  // Ticketmaster sometimes uses 1900-01-01 as a placeholder. Treat it as
  // missing so the UI does not show a bogus on-sale date.
  if (date.getUTCFullYear() < 2000) return null;

  // It also ships leftovers from an artist's earlier tours: a 2009 sale date
  // on a show two decades later. No sale opens years before the show, even
  // counting postponements, so treat those as missing too.
  const showDate = new Date(localDate ?? '');
  if (showDate.getTime() - date.getTime() > MAX_ON_SALE_LEAD_MS) return null;

  // And 9999-12-30 or a leftover from a later show. A sale can open on the
  // day itself and not after it. Without a date, it is years off at most.
  if (edge === 'opens' && dayEnds ? date >= dayEnds : date.getTime() > Date.now() + MAX_ON_SALE_LEAD_MS) return null;

  return date;
}

/** False while there is no new date: then the one it names is the old one or a placeholder. */
const isDateSettled = ({ dates }: TMEvent): boolean =>
  dates?.status?.code !== 'postponed' && !dates?.start?.dateTBD && !dates?.start?.dateTBA;

export function parseOnSaleDate(event: TMEvent): Date | null {
  const sale = event.sales?.public;
  if (sale?.startTBD || sale?.startTBA) return null;
  return saleTime(sale?.startDateTime, event.dates?.start?.localDate, endOfDay(event));
}

export interface TmListing {
  eventId: string;
  localDate: string;
  /** False while there is no new date: then it is the old one or a placeholder. */
  dateSettled: boolean;
  localTime: string | null;
  timeZone: string | null;
  endsAt: Date | null;
  status: 'scheduled' | 'postponed' | 'cancelled';
  sourceStatus: string | null;
  ticketUrl: string | null;
  /** Where it is played now, with Ticketmaster's id for it. */
  venue: TMVenue | null;
  /** Null when the answer said nothing about sales, which isn't the same as none. */
  sales: SaleInput[] | null;
}

function httpsUrl(value: string | undefined): string | null {
  return value && URL.canParse(value) && new URL(value).protocol === 'https:' ? value : null;
}

/**
 * What an event says about one performance and when its tickets are sold.
 * Nothing is guessed: a time Ticketmaster marks as not settled is left out.
 * Throws if the answer isn't shaped as documented.
 */
export function readTmListing(event: TMEvent): TmListing | null {
  const { start, end, status } = event.dates ?? {};
  if (!start?.localDate) return null;
  const code = status?.code ?? null;
  const dateSettled = isDateSettled(event);
  // A placeholder date says nothing about which sale times are believable.
  const showDate = dateSettled ? start.localDate : undefined;
  const dayEnds = endOfDay(event);

  const window = (
    kind: SaleInput['kind'],
    sale: { name?: string; startDateTime?: string; endDateTime?: string; url?: string },
    toBeAnnounced = false,
  ): SaleInput => {
    const startsAt = toBeAnnounced ? null : saleTime(sale.startDateTime, showDate, dayEnds);
    const endsAt = saleTime(sale.endDateTime, showDate, dayEnds, 'ends');
    return {
      kind,
      name: kind === 'presale' ? sale.name?.trim().slice(0, 200) || null : null,
      startsAt,
      endsAt: endsAt && startsAt && endsAt <= startsAt ? null : endsAt,
      url: httpsUrl(sale.url),
    };
  };
  const { sales } = event;
  const endsAt = end?.dateTime && !end.approximate && !end.noSpecificTime ? new Date(end.dateTime) : null;
  return {
    eventId: event.id,
    localDate: start.localDate,
    dateSettled,
    localTime: start.timeTBA || start.noSpecificTime ? null : (start.localTime ?? null),
    timeZone: eventTimeZone(event),
    endsAt: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt : null,
    status: isCanceled(event) ? 'cancelled' : dateSettled ? 'scheduled' : 'postponed',
    sourceStatus: code,
    // The other links are resale ones that don't open.
    ticketUrl: isPrimaryEventUrl(event.url) ? event.url! : null,
    venue: event._embedded?.venues?.[0] ?? null,
    sales: sales
      ? [
          ...(sales.public ? [window('public', sales.public, sales.public.startTBD || sales.public.startTBA)] : []),
          ...(sales.presales ?? []).map((presale) => window('presale', presale)),
        ]
      : null,
  };
}

export function selectBestImage(images?: TMImage[]): string | null {
  if (!images || images.length === 0) return null;

  const valid = images.filter((img) => !img.fallback);
  if (valid.length === 0) return null;

  // Prefer 3_2 ratio, then largest width
  const preferred = valid.filter((img) => img.ratio === "3_2");
  const pool = preferred.length > 0 ? preferred : valid;

  pool.sort((a, b) => b.width - a.width);
  return pool[0].url;
}

/**
 * Pick the best usable image across a candidate list of TM attractions
 * for a given productionName. Walks the list twice:
 *
 *   1. Exact (case-insensitive, trimmed) name matches whose `images[]`
 *      yields a usable URL via `selectBestImage`.
 *   2. `"<name> (<suffix>)"` variants — TM frequently leaves the bare
 *      record without promo art and maintains the region/year-suffixed
 *      record (e.g. `"Cabaret at the Kit Kat Club"` is image-less while
 *      `"Cabaret at the Kit Kat Club (NY)"` carries the real poster).
 *      The trailing-`)` check prevents `"Cabaret Extreme"` from sneaking
 *      in just because its name starts with `"Cabaret"`.
 *
 * Returns null if no candidate yields a usable image — the caller logs
 * `show.cover.no_match` and the row stays uncovered until the next pass.
 */
export function pickAttractionImage(
  candidates: TMAttraction[],
  productionName: string,
): string | null {
  const target = productionName.trim().toLowerCase();
  if (!target) return null;

  for (const a of candidates) {
    if (a.name.trim().toLowerCase() !== target) continue;
    const url = selectBestImage(a.images);
    if (url) return url;
  }

  const suffixPrefix = `${target} (`;
  for (const a of candidates) {
    const n = a.name.trim().toLowerCase();
    if (!n.startsWith(suffixPrefix) || !n.endsWith(')')) continue;
    const url = selectBestImage(a.images);
    if (url) return url;
  }

  return null;
}
