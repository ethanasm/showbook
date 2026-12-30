/**
 * Unit tests for apps/web/lib/image-proxy.ts
 *
 * Locks in three behaviours:
 *
 *  1. The Google Places Photo (New) endpoint at
 *     `places.googleapis.com/v1/{name}/media` responds with HTTP 302 to a
 *     `lh3.googleusercontent.com` CDN URL by design. `fetchUpstream` must
 *     follow that one hop or every Places-backed venue photo 502s and
 *     `RemoteImage` falls back to a monogram (the bug that regressed
 *     venue images on 2026-05-17, fourth occurrence).
 *
 *  2. The SSRF defense-in-depth posture from commit aa1203c: a redirect
 *     target outside `ALLOWED_REDIRECT_HOSTS` must be refused with
 *     `refusedRedirectHost` set, so the routes log
 *     `<surface>.proxy.redirect_not_allowed` and return 502.
 *
 *  3. The initial-URL guard `isProxyableUrl` must reject internal,
 *     non-http(s), and unknown hosts so the show-cover and
 *     performer-photo routes (added 2026-05-20) can't be steered at
 *     internal services by a planted `shows.coverImageUrl` /
 *     `performers.imageUrl` value.
 *
 * `fetch` is dependency-injected (mock.module isn't available in this
 * project's node:test + tsx environment).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchUpstream,
  freeVenuePhotoSrc,
  isProxyableUrl,
  ALLOWED_PROXY_HOSTS,
  ALLOWED_REDIRECT_HOSTS,
  UPSTREAM_USER_AGENT,
} from '../image-proxy';

function imageResponse(): Response {
  // 1x1 JPEG-ish bytes — content isn't decoded by the proxy, only
  // streamed through. The content-type is what matters for `ok`.
  return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
    status: 200,
    headers: { 'content-type': 'image/jpeg' },
  });
}

function redirectResponse(location: string, status = 302): Response {
  return new Response(null, {
    status,
    headers: { location },
  });
}

// `fetch`'s argument type tolerates both string URLs and URL objects;
// the proxy only ever passes strings, so the test mock can too.
function makeMockFetch(
  responses: Array<{ urlMatches: (url: string) => boolean; response: Response }>,
) {
  const calls: string[] = [];
  const fn = async (input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push(url);
    for (const r of responses) {
      if (r.urlMatches(url)) return r.response;
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  return Object.assign(fn as unknown as typeof fetch, { calls });
}

describe('image-proxy: allowlists', () => {
  it('ALLOWED_PROXY_HOSTS contains s1.ticketm.net (TM CDN)', () => {
    assert.ok(ALLOWED_PROXY_HOSTS.has('s1.ticketm.net'));
  });

  it('ALLOWED_PROXY_HOSTS contains Spotify CDN hosts (performers.imageUrl from SpotifyFollowRail)', () => {
    // The Phase-9 Spotify-follow-rail forwards `match.imageUrl` (the
    // Spotify-side artist photo) into `spotifyImport.importSelected`,
    // so `i.scdn.co` URLs end up persisted to `performers.imageUrl`
    // and must be proxyable. Mirrors `next.config.ts` remotePatterns.
    assert.ok(ALLOWED_PROXY_HOSTS.has('i.scdn.co'));
    assert.ok(ALLOWED_PROXY_HOSTS.has('mosaic.scdn.co'));
  });

  it('ALLOWED_PROXY_HOSTS contains Wikimedia Commons (theatre cast headshots)', () => {
    // Wikidata-resolved cast photos persist as
    // commons.wikimedia.org/wiki/Special:Redirect/file/... URLs.
    assert.ok(ALLOWED_PROXY_HOSTS.has('commons.wikimedia.org'));
  });

  it('ALLOWED_REDIRECT_HOSTS contains both Commons CDN hosts', () => {
    // Special:Redirect/file/<f>?width=N 301s to a thumbnail on
    // thumb.wikimedia.org, or to the original on upload.wikimedia.org when
    // the file is narrower than the thumbnail bucket (600 rounds up to 960).
    assert.ok(ALLOWED_REDIRECT_HOSTS.has('thumb.wikimedia.org'));
    assert.ok(ALLOWED_REDIRECT_HOSTS.has('upload.wikimedia.org'));
  });

  it('ALLOWED_REDIRECT_HOSTS does not contain commons.wikimedia.org', () => {
    // Allowing Commons to redirect to itself would let one stored URL walk
    // an arbitrary chain of Commons pages; the one hop must land on a CDN.
    assert.equal(ALLOWED_REDIRECT_HOSTS.has('commons.wikimedia.org'), false);
  });

  it('isProxyableUrl accepts a Commons Special:Redirect/file URL and rejects other wikimedia hosts', () => {
    assert.equal(
      isProxyableUrl(
        'https://commons.wikimedia.org/wiki/Special:Redirect/file/Cole.png?width=600',
      ),
      true,
    );
    // The CDN hosts are only redirect targets, not initial hosts.
    assert.equal(isProxyableUrl('https://upload.wikimedia.org/x.png'), false);
    assert.equal(isProxyableUrl('https://thumb.wikimedia.org/x.png'), false);
  });

  it('ALLOWED_REDIRECT_HOSTS contains the Google Places photo CDN hosts', () => {
    for (const host of [
      'lh3.googleusercontent.com',
      'lh4.googleusercontent.com',
      'lh5.googleusercontent.com',
      'lh6.googleusercontent.com',
    ]) {
      assert.ok(
        ALLOWED_REDIRECT_HOSTS.has(host),
        `${host} should be allowed as a redirect target`,
      );
    }
  });

  it('isProxyableUrl accepts TM CDN', () => {
    assert.equal(isProxyableUrl('https://s1.ticketm.net/foo/bar.jpg'), true);
  });

  it('isProxyableUrl accepts Spotify CDN hosts', () => {
    assert.equal(
      isProxyableUrl('https://i.scdn.co/image/ab6761610000e5eb0aa1f0e0e0e0e0e0e0e0e0e0'),
      true,
    );
    assert.equal(
      isProxyableUrl('https://mosaic.scdn.co/640/ab123'),
      true,
    );
  });

  it('isProxyableUrl rejects internal / unknown hosts', () => {
    assert.equal(isProxyableUrl('https://internal-host.local/x'), false);
    assert.equal(isProxyableUrl('https://example.com/x'), false);
  });

  it('isProxyableUrl rejects classic SSRF targets (cloud metadata, loopback, RFC1918)', () => {
    // AWS / GCP / Azure instance metadata endpoint.
    assert.equal(isProxyableUrl('http://169.254.169.254/latest/meta-data/'), false);
    // Loopback in every common form.
    assert.equal(isProxyableUrl('http://127.0.0.1:3002/api/admin/sql'), false);
    assert.equal(isProxyableUrl('http://localhost:5433/'), false);
    assert.equal(isProxyableUrl('http://[::1]/'), false);
    // RFC1918 private networks (Docker bridge, k8s pod nets, home LANs).
    assert.equal(isProxyableUrl('http://10.0.0.1/'), false);
    assert.equal(isProxyableUrl('http://192.168.0.1/'), false);
    assert.equal(isProxyableUrl('http://172.16.0.1/'), false);
  });

  it('isProxyableUrl rejects non-http(s) schemes', () => {
    assert.equal(isProxyableUrl('file:///etc/passwd'), false);
    assert.equal(isProxyableUrl('ftp://s1.ticketm.net/x'), false);
  });

  it('isProxyableUrl rejects malformed URLs', () => {
    assert.equal(isProxyableUrl('not a url'), false);
    assert.equal(isProxyableUrl(''), false);
  });
});

describe('image-proxy: fetchUpstream — happy path', () => {
  it('returns 200 image bytes when upstream serves them directly', async () => {
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://s1.ticketm.net/'),
        response: imageResponse(),
      },
    ]);

    const result = await fetchUpstream(
      'https://s1.ticketm.net/foo.jpg',
      mockFetch,
    );

    assert.equal(result.ok, true);
    assert.equal(result.contentType, 'image/jpeg');
    assert.equal(result.refusedRedirectHost, undefined);
    assert.equal(mockFetch.calls.length, 1);
  });

  it('follows a 302 from places.googleapis.com to lh3.googleusercontent.com', async () => {
    const cdnUrl = 'https://lh3.googleusercontent.com/places/photo-abc';
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://places.googleapis.com/'),
        response: redirectResponse(cdnUrl),
      },
      {
        urlMatches: (u) => u === cdnUrl,
        response: imageResponse(),
      },
    ]);

    const result = await fetchUpstream(
      'https://places.googleapis.com/v1/places/X/photos/Y/media?key=k',
      mockFetch,
    );

    assert.equal(result.ok, true);
    assert.equal(result.contentType, 'image/jpeg');
    assert.equal(result.refusedRedirectHost, undefined);
    assert.equal(mockFetch.calls.length, 2);
    // First call lands on places.googleapis.com, second on the CDN.
    assert.ok(mockFetch.calls[0].startsWith('https://places.googleapis.com/'));
    assert.equal(mockFetch.calls[1], cdnUrl);
  });

  it('handles 301 (permanent) redirects the same as 302', async () => {
    const cdnUrl = 'https://lh4.googleusercontent.com/places/permanent';
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://places.googleapis.com/'),
        response: redirectResponse(cdnUrl, 301),
      },
      { urlMatches: (u) => u === cdnUrl, response: imageResponse() },
    ]);

    const result = await fetchUpstream(
      'https://places.googleapis.com/v1/places/X/photos/Y/media',
      mockFetch,
    );

    assert.equal(result.ok, true);
  });
});

describe('image-proxy: fetchUpstream — Wikimedia Commons', () => {
  // Redirect shapes recorded with `curl -sI -A 'Showbook/1.0'` on
  // 2026-12-12.
  const redirectUrl =
    'https://commons.wikimedia.org/wiki/Special:Redirect/file/Self-portrait.jpg?width=600';
  const thumbUrl =
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d1/Self-portrait.jpg/960px-Self-portrait.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail';

  it('follows the one 301 from Special:Redirect/file to thumb.wikimedia.org', async () => {
    const mockFetch = makeMockFetch([
      { urlMatches: (u) => u === redirectUrl, response: redirectResponse(thumbUrl, 301) },
      { urlMatches: (u) => u === thumbUrl, response: imageResponse() },
    ]);

    const result = await fetchUpstream(redirectUrl, mockFetch);

    assert.equal(result.ok, true);
    assert.equal(result.refusedRedirectHost, undefined);
    assert.deepEqual(mockFetch.calls, [redirectUrl, thumbUrl]);
  });

  it('follows the one 301 to upload.wikimedia.org for a file narrower than the thumbnail bucket', async () => {
    const originalUrl =
      'https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail_unscaled';
    const mockFetch = makeMockFetch([
      { urlMatches: (u) => u.startsWith('https://commons.wikimedia.org/'), response: redirectResponse(originalUrl, 301) },
      { urlMatches: (u) => u === originalUrl, response: imageResponse() },
    ]);

    const result = await fetchUpstream(
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/Example.jpg?width=600',
      mockFetch,
    );

    assert.equal(result.ok, true);
    assert.equal(mockFetch.calls.length, 2);
  });

  it('refuses the legacy Special:FilePath URL, whose first hop stays on Commons', async () => {
    // Special:FilePath now 302s to /w/index.php?title=Special:Redirect/...
    // on the same host before the CDN hop. The proxy still follows only one
    // hop, to a CDN, so this stored shape is refused; migration 0066
    // rewrote those rows to Special:Redirect/file.
    const legacyUrl =
      'https://commons.wikimedia.org/wiki/Special:FilePath/Self-portrait.jpg?width=600';
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u === legacyUrl,
        response: redirectResponse(
          'https://commons.wikimedia.org/w/index.php?title=Special:Redirect/file/Self-portrait.jpg&width=600',
        ),
      },
    ]);

    const result = await fetchUpstream(legacyUrl, mockFetch);

    assert.equal(result.ok, false);
    assert.equal(result.refusedRedirectHost, 'commons.wikimedia.org');
    assert.equal(mockFetch.calls.length, 1);
  });

  it('does not follow a second hop from a Commons CDN host', async () => {
    const mockFetch = makeMockFetch([
      { urlMatches: (u) => u === redirectUrl, response: redirectResponse(thumbUrl, 301) },
      { urlMatches: (u) => u === thumbUrl, response: redirectResponse('https://evil.example.com/x') },
    ]);

    const result = await fetchUpstream(redirectUrl, mockFetch);

    assert.equal(result.ok, false);
    // A 3xx from the CDN is reported as a plain upstream failure, not a
    // refused first hop.
    assert.equal(result.upstream.status, 302);
    assert.equal(result.refusedRedirectHost, undefined);
    assert.equal(mockFetch.calls.length, 2);
  });
});

describe('image-proxy: fetchUpstream — SSRF guard', () => {
  it('refuses a redirect to a host outside ALLOWED_REDIRECT_HOSTS', async () => {
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://places.googleapis.com/'),
        response: redirectResponse('https://evil.example.com/payload'),
      },
    ]);

    const result = await fetchUpstream(
      'https://places.googleapis.com/v1/places/X/photos/Y/media',
      mockFetch,
    );

    assert.equal(result.ok, false);
    assert.equal(result.refusedRedirectHost, 'evil.example.com');
    // Second fetch must NOT have happened — the SSRF guard short-circuits.
    assert.equal(mockFetch.calls.length, 1);
  });

  it('refuses a redirect with an unparseable Location header', async () => {
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://places.googleapis.com/'),
        response: redirectResponse('not a url at all'),
      },
    ]);

    const result = await fetchUpstream(
      'https://places.googleapis.com/v1/places/X/photos/Y/media',
      mockFetch,
    );

    assert.equal(result.ok, false);
    assert.equal(result.refusedRedirectHost, '');
    assert.equal(mockFetch.calls.length, 1);
  });

  it('refuses a redirect with no Location header', async () => {
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://places.googleapis.com/'),
        response: new Response(null, { status: 302 }),
      },
    ]);

    const result = await fetchUpstream(
      'https://places.googleapis.com/v1/places/X/photos/Y/media',
      mockFetch,
    );

    assert.equal(result.ok, false);
    assert.equal(result.refusedRedirectHost, '');
  });

  it('does NOT follow a second redirect (chained-redirect rejection)', async () => {
    // First call: 302 → allowed CDN. Second call: another 302 (to anywhere).
    // The second fetch uses `redirect: 'manual'`, so it returns the 3xx
    // and `fetchUpstream` reports `ok: false` because `upstream.ok` is
    // false on a 3xx and the content-type isn't a bitmap image.
    const cdnUrl = 'https://lh3.googleusercontent.com/places/abc';
    const mockFetch = makeMockFetch([
      {
        urlMatches: (u) => u.startsWith('https://places.googleapis.com/'),
        response: redirectResponse(cdnUrl),
      },
      {
        urlMatches: (u) => u === cdnUrl,
        response: redirectResponse('https://evil.example.com/x'),
      },
    ]);

    const result = await fetchUpstream(
      'https://places.googleapis.com/v1/places/X/photos/Y/media',
      mockFetch,
    );

    assert.equal(result.ok, false);
    // refusedRedirectHost is only set on the *first*-hop refusal — a
    // second redirect just falls through the regular "not ok" path.
    assert.equal(result.refusedRedirectHost, undefined);
    assert.equal(mockFetch.calls.length, 2);
  });
});

describe('image-proxy: fetchUpstream — content-type guard', () => {
  it('rejects SVG content-type even on a 200 response (XSS guard)', async () => {
    const mockFetch = makeMockFetch([
      {
        urlMatches: () => true,
        response: new Response('<svg onload="alert(1)"/>', {
          status: 200,
          headers: { 'content-type': 'image/svg+xml' },
        }),
      },
    ]);

    const result = await fetchUpstream(
      'https://s1.ticketm.net/x.svg',
      mockFetch,
    );

    assert.equal(result.ok, false);
    assert.equal(result.refusedRedirectHost, undefined);
  });

  it('rejects non-image content-types', async () => {
    const mockFetch = makeMockFetch([
      {
        urlMatches: () => true,
        response: new Response('hello', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      },
    ]);

    const result = await fetchUpstream(
      'https://s1.ticketm.net/x.html',
      mockFetch,
    );

    assert.equal(result.ok, false);
  });

  it('accepts image/png, image/webp, image/avif (bitmap formats)', async () => {
    for (const ct of ['image/png', 'image/webp', 'image/avif']) {
      const mockFetch = makeMockFetch([
        {
          urlMatches: () => true,
          response: new Response(new Uint8Array([0]), {
            status: 200,
            headers: { 'content-type': ct },
          }),
        },
      ]);

      const result = await fetchUpstream(
        'https://s1.ticketm.net/x',
        mockFetch,
      );

      assert.equal(result.ok, true, `${ct} should be allowed`);
    }
  });
});

describe('image-proxy: upstream user agent', () => {
  it('identifies itself on the first request and the redirect hop', async () => {
    // Wikimedia 429s generic agents like `node`; both hops must carry ours.
    const agents: Array<string | undefined> = [];
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      agents.push((init?.headers as Record<string, string> | undefined)?.['User-Agent']);
      return new URL(url).hostname === 'commons.wikimedia.org'
        ? redirectResponse('https://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg', 301)
        : imageResponse();
    }) as unknown as typeof fetch;
    const result = await fetchUpstream(
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/X.jpg',
      fetchImpl,
    );
    assert.equal(result.ok, true);
    assert.deepEqual(agents, [UPSTREAM_USER_AGENT, UPSTREAM_USER_AGENT]);
    assert.match(UPSTREAM_USER_AGENT, /^Showbook\//);
  });
});

describe('freeVenuePhotoSrc', () => {
  it('passes a stored https image from an allowed host, and nothing else', () => {
    const tm = 'https://s1.ticketm.net/dam/a.jpg';
    assert.equal(freeVenuePhotoSrc(tm), tm);
    // A Google Places photo name: loading it costs money.
    assert.equal(freeVenuePhotoSrc('places/abc/photos/def'), null);
    // next/image throws on these.
    assert.equal(freeVenuePhotoSrc('http://s1.ticketm.net/dam/a.jpg'), null);
    assert.equal(freeVenuePhotoSrc('https://example.com/a.jpg'), null);
    assert.equal(freeVenuePhotoSrc(null), null);
  });
});
