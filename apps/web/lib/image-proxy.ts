// Hostname allowlists and upstream fetcher shared by the three image
// proxy routes — `/api/venue-photo/[venueId]`,
// `/api/show-cover/[showId]`, and `/api/performer-photo/[performerId]`.
// Lives in `lib/` so the redirect-handling logic can be exercised by a
// unit test with an injected `fetch` (mock.module is unavailable in the
// project's node:test + tsx setup).

// Initial-URL allowlist for absolute image URLs persisted to
// `venues.photoUrl`, `shows.coverImageUrl`, and `performers.imageUrl`.
// The legitimate http(s)-prefixed values across all three columns are:
//   - Ticketmaster CDN (`selectBestImage` → `s1.ticketm.net`) — the
//     overwhelming majority; covers venue.photoUrl when no Google
//     Place ID exists, shows.coverImageUrl, and performer.imageUrl
//     populated via the Add flow + spotifyImport bulk
//     paths (which use `tmMatch.imageUrl`).
//   - Spotify CDN (`i.scdn.co`, `mosaic.scdn.co`) — written to
//     performers.imageUrl by the Phase-9 Spotify-follow-rail in
//     `apps/web/components/discover/SpotifyFollowRail.tsx`, which
//     forwards the Spotify artist's own `match.imageUrl` (rather than
//     the TM match's image) into `spotifyImport.importSelected`.
//     Mirrors the `i.scdn.co` / `mosaic.scdn.co` entries in
//     `next.config.ts` `images.remotePatterns`.
// Google Places resolves through `getPlacePhotoMediaUrl` and never
// lands here as a raw URL. Adding a host here without a security
// review re-opens the SSRF vector previously closed by tightening the
// input schemas and the proxy fetches.
//   - Wikimedia Commons (`commons.wikimedia.org`) — written to
//     performers.imageUrl for theatre cast resolved via Wikidata (P18).
//     The Special:Redirect/file URL (`commonsImageUrl` in
//     packages/api/src/wikidata.ts) 301-redirects to the thumb.wikimedia.org
//     or upload.wikimedia.org CDN, which the one-hop redirect handler below
//     follows. All three hosts serve only static, publicly-cacheable image
//     bytes — no internal network reachability — so this does not widen
//     the SSRF surface.
export const ALLOWED_PROXY_HOSTS: ReadonlySet<string> = new Set([
  's1.ticketm.net',
  'i.scdn.co',
  'mosaic.scdn.co',
  'commons.wikimedia.org',
]);

// Redirect-target allowlist for the one hop `fetchUpstream` will follow.
// The Google Places Photo (New) endpoint at
// `places.googleapis.com/v1/{name}/media` responds with HTTP 302 to its
// CDN by design — the proxy has to land on one of these to actually
// serve image bytes. Adding a host here without a security review
// expands the SSRF surface (a compromised upstream could redirect to
// anything in this set).
export const ALLOWED_REDIRECT_HOSTS: ReadonlySet<string> = new Set([
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  // TM CDN may redirect within its own domain.
  's1.ticketm.net',
  // Spotify's CDN serves bytes directly today but the redirect-allow
  // list mirrors the proxy-host list so an in-domain hop wouldn't 502
  // a legitimate artist photo.
  'i.scdn.co',
  'mosaic.scdn.co',
  // Wikimedia Commons Special:Redirect/file/<f>?width=N URLs 301 to a
  // thumbnail on thumb.wikimedia.org, or to the original on
  // upload.wikimedia.org when the file is narrower than Wikimedia's
  // thumbnail bucket; a requested width of 600 rounds up to 960 pixels.
  // Following that one hop is how we serve Wikidata-sourced cast headshots.
  // commons.wikimedia.org itself is deliberately absent: the legacy
  // Special:FilePath form now hops within Commons first, and allowing that
  // would mean following Commons-chosen chains.
  'thumb.wikimedia.org',
  'upload.wikimedia.org',
]);

// Allowlist of content-types we'll proxy back to the client. SVG is
// deliberately excluded — `image/svg+xml` would let a planted upstream
// execute scripts when navigated to directly (the proxy URL is same-
// origin as the rest of the app), and we don't legitimately serve SVG
// for venue hero photos.
export const ALLOWED_CONTENT_TYPE =
  /^image\/(?:png|jpeg|jpg|webp|gif|heic|heif|avif)(?:;.*)?$/i;

export function isProxyableUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  return ALLOWED_PROXY_HOSTS.has(parsed.hostname.toLowerCase());
}

/**
 * A venue picture for a list row or the map panel: the stored photo when it
 * can be loaded for free, else null (the monogram). A Google Places photo
 * costs $7 per 1,000 loads and is only shown on the venue's own page, through
 * `/api/venue-photo/[venueId]`. next/image serves https only.
 */
export function freeVenuePhotoSrc(photoUrl: string | null | undefined): string | null {
  return photoUrl?.startsWith('https://') && isProxyableUrl(photoUrl) ? photoUrl : null;
}

export type FetchUpstreamResult = {
  upstream: Response;
  contentType: string;
  ok: boolean;
  // The first response was a redirect, so the upstream accepted the URL.
  redirected: boolean;
  // When the failure is specifically a refused redirect target, the
  // caller logs `venue.photo.proxy.redirect_not_allowed` with this
  // hostname (empty string if the Location header was missing or
  // unparseable). Absent on success and on regular upstream failures
  // (4xx/5xx, content-type mismatch, etc.).
  refusedRedirectHost?: string;
};

const TIMEOUT_MS = 15_000;

// Wikimedia answers 429 to generic client user agents (`node`, `undici`)
// and asks automated clients to identify themselves; without this every
// Commons-backed photo can fail. Harmless for the other upstreams.
export const UPSTREAM_USER_AGENT =
  'Showbook/1.0 (+https://github.com/ethanasm/showbook; image proxy)';
const UPSTREAM_HEADERS = { 'User-Agent': UPSTREAM_USER_AGENT };

export async function fetchUpstream(
  mediaUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<FetchUpstreamResult> {
  let upstream = await fetchImpl(mediaUrl, {
    cache: 'no-store',
    headers: UPSTREAM_HEADERS,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'manual',
  });

  const redirected = upstream.status >= 300 && upstream.status < 400;
  if (redirected) {
    const location = upstream.headers.get('location');
    if (!location) {
      return { upstream, contentType: '', ok: false, redirected, refusedRedirectHost: '' };
    }
    let redirectHost: string;
    try {
      redirectHost = new URL(location).hostname.toLowerCase();
    } catch {
      return { upstream, contentType: '', ok: false, redirected, refusedRedirectHost: '' };
    }
    if (!ALLOWED_REDIRECT_HOSTS.has(redirectHost)) {
      return {
        upstream,
        contentType: '',
        ok: false,
        redirected,
        refusedRedirectHost: redirectHost,
      };
    }
    upstream = await fetchImpl(location, {
      cache: 'no-store',
      headers: UPSTREAM_HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // A second redirect lands us back here as a 3xx with no further
      // hop — keeps the SSRF guarantee that the proxy can never follow
      // more than one redirect.
      redirect: 'manual',
    });
  }

  const contentType = upstream.headers.get('content-type') ?? '';
  const ok =
    upstream.ok &&
    upstream.body !== null &&
    ALLOWED_CONTENT_TYPE.test(contentType);
  return { upstream, contentType, ok, redirected };
}
