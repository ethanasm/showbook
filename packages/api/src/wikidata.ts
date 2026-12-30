import { z } from 'zod';
import { child } from '@showbook/observability';
import { stripHtml } from './gmail';
import { isTransientFetchError, transientErrorCode } from './transient-fetch';

const log = child({ component: 'api.wikidata' });

// Wikidata's public MediaWiki action API. No key required, but the
// Wikimedia User-Agent policy asks for a descriptive UA with contact
// info — anonymous default UAs are rate-limited / blocked.
const API_URL = 'https://www.wikidata.org/w/api.php';
const COMMONS_API_URL = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT =
  'Showbook/1.0 (https://showbook.ethanasm.me; theatre cast enrichment)';

// Wikidata property + entity ids we read.
const P_IMAGE = 'P18'; // image (Wikimedia Commons filename)
const P_MUSICBRAINZ = 'P434'; // MusicBrainz artist id
const P_INSTANCE_OF = 'P31'; // instance of
const Q_HUMAN = 'Q5';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  call: string,
  attempts = 3,
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
      });
    } catch (err) {
      lastErr = err;
      if (attempt >= attempts || !isTransientFetchError(err)) throw err;
      log.warn(
        { event: 'wikidata.request.retry', call, code: transientErrorCode(err) },
        'Transient Wikidata network error; retrying',
      );
      await sleep(attempt * 300);
    }
  }
  throw lastErr;
}

export interface WikidataPerson {
  wikidataQid: string;
  name: string;
  /** Short disambiguating description, e.g. "American actor". */
  description: string | null;
  imageUrl: string | null;
  musicbrainzId: string | null;
}

export interface WikidataEntityData {
  imageUrl: string | null;
  musicbrainzId: string | null;
}

// A Wikimedia Commons file is served from a stable redirecting URL:
// Special:Redirect/file/<file>?width=N answers one 301, to a resized copy
// on thumb.wikimedia.org (or the original on upload.wikimedia.org when the
// file is narrower than the thumbnail: Wikimedia rounds width=600 up to its
// 960px bucket, so a 730px original is served as-is). We persist this URL to
// `performers.image_url`; the image proxy (apps/web/lib/image-proxy.ts)
// allowlists commons.wikimedia.org and follows exactly one hop to either
// CDN host.
//
// Not Special:FilePath: as of December 2026 it 302s to
// /w/index.php?title=Special:Redirect/file/... first, a second hop the
// proxy refuses. Keep the width: without it the redirect lands on the
// original upload, which runs to tens of MB for some headshots.
// Migration 0066 rewrote rows stored in the old form.
export function commonsImageUrl(filename: string, width = 600): string {
  const normalized = filename.replace(/ /g, '_');
  return `https://commons.wikimedia.org/wiki/Special:Redirect/file/${encodeURIComponent(
    normalized,
  )}?width=${width}`;
}

/** The file name in a URL `commonsImageUrl` made, or null for any other URL. */
export function commonsFilename(imageUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    return null;
  }
  const prefix = '/wiki/Special:Redirect/file/';
  if (url.hostname !== 'commons.wikimedia.org' || !url.pathname.startsWith(prefix)) return null;
  try {
    return decodeURIComponent(url.pathname.slice(prefix.length)) || null;
  } catch {
    return null;
  }
}

export interface CommonsFileCredit {
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
}

const MetadataValueSchema = z.object({ value: z.union([z.string(), z.number()]) }).optional();
const ImageInfoResponseSchema = z.object({
  query: z.object({
    pages: z.array(
      z.object({
        imageinfo: z
          .array(
            z.object({
              extmetadata: z
                .object({
                  Artist: MetadataValueSchema,
                  Attribution: MetadataValueSchema,
                  LicenseShortName: MetadataValueSchema,
                  LicenseUrl: MetadataValueSchema,
                })
                .optional(),
            }),
          )
          .optional(),
      }),
    ),
  }),
});

/** Commons metadata is HTML written by anyone; keep one line of its text. */
function metadataText(field: z.infer<typeof MetadataValueSchema>, maxLength = 120): string | null {
  if (!field) return null;
  // "Unknown author" is stored twice, the second time in a hidden element.
  const html = String(field.value)
    .slice(0, 4_000)
    // `stripHtml` drops numeric entities, which would eat letters in names.
    .replace(/&#(\d{2,6});/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]{2,5});/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/<(\w+)[^<>]*display:\s*none[^<>]*>[^<]*<\/\1>/gi, '');
  const text = stripHtml(html).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/**
 * Author and license of a Commons file. The uploader's own credit line
 * (`Attribution`) wins over the author field when there is one. Throws when
 * Commons can't be reached or refuses; null fields mean Commons didn't say.
 */
export async function fetchCommonsCredit(filename: string): Promise<CommonsFileCredit> {
  const params = new URLSearchParams({
    action: 'query',
    titles: `File:${filename}`,
    redirects: '1',
    prop: 'imageinfo',
    iiprop: 'extmetadata',
    iiextmetadatafilter: 'Artist|Attribution|LicenseShortName|LicenseUrl',
    format: 'json',
    formatversion: '2',
  });
  const res = await fetchWithRetry(`${COMMONS_API_URL}?${params.toString()}`, 'commons.imageinfo');
  if (!res.ok) throw new Error(`Commons imageinfo ${res.status}`);
  const parsed = ImageInfoResponseSchema.parse(await res.json());
  const meta = parsed.query.pages[0]?.imageinfo?.[0]?.extmetadata;
  const licenseUrl = meta?.LicenseUrl ? String(meta.LicenseUrl.value) : '';
  return {
    author: metadataText(meta?.Attribution) ?? metadataText(meta?.Artist),
    license: metadataText(meta?.LicenseShortName, 40),
    licenseUrl: /^https?:\/\//.test(licenseUrl) ? licenseUrl.replace(/^http:/, 'https:') : null,
  };
}

const SearchResponseSchema = z
  .object({
    search: z
      .array(
        z
          .object({
            id: z.string(),
            label: z.string().optional(),
            description: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

// The wbgetentities claims envelope is deeply nested and varies by
// datatype, so we validate only the outer shape and pull claim values
// with defensive guards (same approach as pickBestPhotoName in
// google-places.ts).
const EntitiesResponseSchema = z
  .object({
    entities: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

function firstClaimValue(entity: unknown, property: string): unknown {
  const claims = (entity as { claims?: Record<string, unknown> })?.claims;
  const statements = claims?.[property];
  if (!Array.isArray(statements) || statements.length === 0) return undefined;
  return (statements[0] as { mainsnak?: { datavalue?: { value?: unknown } } })
    ?.mainsnak?.datavalue?.value;
}

function isHuman(entity: unknown): boolean {
  const claims = (entity as { claims?: Record<string, unknown> })?.claims;
  const statements = claims?.[P_INSTANCE_OF];
  if (!Array.isArray(statements)) return false;
  return statements.some(
    (s) =>
      (s as { mainsnak?: { datavalue?: { value?: { id?: unknown } } } })
        ?.mainsnak?.datavalue?.value?.id === Q_HUMAN,
  );
}

function extractEntityData(entity: unknown): WikidataEntityData {
  const image = firstClaimValue(entity, P_IMAGE);
  const mbid = firstClaimValue(entity, P_MUSICBRAINZ);
  return {
    imageUrl: typeof image === 'string' && image ? commonsImageUrl(image) : null,
    musicbrainzId: typeof mbid === 'string' && mbid ? mbid : null,
  };
}

// Fetch claims for up to 50 QIDs in one call. Returns a map keyed by QID.
async function fetchEntityClaims(
  qids: string[],
): Promise<Map<string, unknown>> {
  const result = new Map<string, unknown>();
  if (qids.length === 0) return result;

  const params = new URLSearchParams({
    action: 'wbgetentities',
    ids: qids.slice(0, 50).join('|'),
    props: 'claims',
    format: 'json',
    formatversion: '2',
  });

  const res = await fetchWithRetry(
    `${API_URL}?${params.toString()}`,
    'wbgetentities',
  );
  if (!res.ok) {
    log.error(
      { event: 'wikidata.request.error', call: 'wbgetentities', status: res.status },
      'wbgetentities error',
    );
    return result;
  }

  const raw = await res.json();
  const parsed = EntitiesResponseSchema.safeParse(raw);
  if (!parsed.success) {
    log.error(
      {
        event: 'wikidata.request.parse_failed',
        call: 'wbgetentities',
        issues: parsed.error.issues.slice(0, 5),
      },
      'wbgetentities response did not match expected shape',
    );
    return result;
  }

  const entities = parsed.data.entities ?? {};
  for (const [qid, entity] of Object.entries(entities)) {
    result.set(qid, entity);
  }
  return result;
}

/**
 * Typeahead search for people on Wikidata. Returns humans only, enriched
 * with a headshot (P18) and MusicBrainz id (P434) where present, plus the
 * short description used to disambiguate same-named results in the picker.
 *
 * Two calls: `wbsearchentities` (label + description prefix match) then a
 * single batched `wbgetentities` for claims. Errors degrade to `[]` so the
 * typeahead never throws (mirrors performers.searchExternal's TM branch).
 */
export async function searchWikidataPeople(
  query: string,
  limit = 8,
): Promise<WikidataPerson[]> {
  const trimmed = query.trim();
  if (trimmed.length < 1) return [];

  const params = new URLSearchParams({
    action: 'wbsearchentities',
    search: trimmed,
    language: 'en',
    uselang: 'en',
    type: 'item',
    limit: String(Math.min(limit * 2, 20)),
    format: 'json',
    formatversion: '2',
  });

  let candidates: { id: string; label?: string; description?: string }[];
  try {
    const res = await fetchWithRetry(
      `${API_URL}?${params.toString()}`,
      'wbsearchentities',
    );
    if (!res.ok) {
      log.error(
        {
          event: 'wikidata.request.error',
          call: 'wbsearchentities',
          status: res.status,
        },
        'wbsearchentities error',
      );
      return [];
    }
    const raw = await res.json();
    const parsed = SearchResponseSchema.safeParse(raw);
    if (!parsed.success) {
      log.error(
        {
          event: 'wikidata.request.parse_failed',
          call: 'wbsearchentities',
          issues: parsed.error.issues.slice(0, 5),
        },
        'wbsearchentities response did not match expected shape',
      );
      return [];
    }
    candidates = parsed.data.search ?? [];
  } catch (err) {
    log.error(
      { err, event: 'wikidata.request.error', call: 'wbsearchentities' },
      'wbsearchentities failed',
    );
    return [];
  }

  if (candidates.length === 0) return [];

  const claimsByQid = await fetchEntityClaims(candidates.map((c) => c.id));

  const people: WikidataPerson[] = [];
  for (const c of candidates) {
    const entity = claimsByQid.get(c.id);
    // Keep humans only — drops works, characters, organisations that
    // share a label with the actor we're after.
    if (!entity || !isHuman(entity)) continue;
    const { imageUrl, musicbrainzId } = extractEntityData(entity);
    people.push({
      wikidataQid: c.id,
      name: c.label ?? trimmed,
      description: c.description ?? null,
      imageUrl,
      musicbrainzId,
    });
    if (people.length >= limit) break;
  }
  return people;
}

/**
 * Resolve a single QID's headshot (P18) + MusicBrainz id (P434). Used by
 * the performer-photo proxy's lazy self-heal and the resolver/backfill
 * when only the QID is known. Returns null image/mbid on any failure.
 */
export async function resolveWikidataEntity(
  qid: string,
): Promise<WikidataEntityData> {
  const claimsByQid = await fetchEntityClaims([qid]);
  const entity = claimsByQid.get(qid);
  if (!entity) return { imageUrl: null, musicbrainzId: null };
  return extractEntityData(entity);
}
