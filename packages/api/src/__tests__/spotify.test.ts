/**
 * Unit tests for spotify.ts. Stubs globalThis.fetch with canned
 * responses; no real Spotify API calls happen.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  SpotifyError,
  getArtistAlbums,
  getFollowedArtists,
  refreshSpotifyToken,
  searchSpotifyArtist,
} from '../spotify';

let origFetch: typeof globalThis.fetch;

beforeEach(() => {
  origFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = origFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SpotifyError', () => {
  it('captures message + status + detail', () => {
    const err = new SpotifyError('boom', 401, 'expired');
    assert.equal(err.name, 'SpotifyError');
    assert.equal(err.message, 'boom');
    assert.equal(err.status, 401);
    assert.equal(err.detail, 'expired');
    assert.ok(err instanceof Error);
  });
});

describe('getFollowedArtists', () => {
  it('returns artists from a single page', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        artists: {
          items: [
            {
              id: 'a1',
              name: 'Phoebe Bridgers',
              images: [
                { url: 'https://img/a1-large.jpg', width: 640 },
                { url: 'https://img/a1-medium.jpg', width: 320 },
                { url: 'https://img/a1-small.jpg', width: 160 },
              ],
              genres: ['indie folk'],
            },
          ],
          next: null,
        },
      })) as typeof globalThis.fetch;

    const result = await getFollowedArtists('token-abc');
    assert.equal(result.length, 1);
    assert.equal(result[0]?.id, 'a1');
    assert.equal(result[0]?.name, 'Phoebe Bridgers');
    // Picks the image closest to 320px wide
    assert.equal(result[0]?.imageUrl, 'https://img/a1-medium.jpg');
    assert.deepEqual(result[0]?.genres, ['indie folk']);
  });

  it('pages through `next` URLs and concatenates', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({
          artists: {
            items: [{ id: 'a1', name: 'One', images: [], genres: [] }],
            next: 'https://api.spotify.com/v1/me/following?type=artist&after=a1&limit=50',
          },
        });
      }
      return jsonResponse({
        artists: {
          items: [{ id: 'a2', name: 'Two', images: [], genres: [] }],
          next: null,
        },
      });
    }) as typeof globalThis.fetch;

    const result = await getFollowedArtists('token');
    assert.equal(result.length, 2);
    assert.equal(result[0]?.id, 'a1');
    assert.equal(result[1]?.id, 'a2');
    assert.equal(calls, 2);
  });

  it('passes Bearer token in Authorization header', async () => {
    let capturedAuth = '';
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      capturedAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      return jsonResponse({ artists: { items: [], next: null } });
    }) as typeof globalThis.fetch;

    await getFollowedArtists('my-secret-token');
    assert.equal(capturedAuth, 'Bearer my-secret-token');
  });

  it('handles missing image and genres arrays', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        artists: {
          items: [{ id: 'a1', name: 'Bare' }],
          next: null,
        },
      })) as typeof globalThis.fetch;

    const result = await getFollowedArtists('t');
    assert.equal(result[0]?.imageUrl, null);
    assert.deepEqual(result[0]?.genres, []);
  });

  it('throws SpotifyError on non-OK response', async () => {
    globalThis.fetch = (async () =>
      new Response('expired', { status: 401 })) as typeof globalThis.fetch;

    await assert.rejects(
      getFollowedArtists('expired-token'),
      (err: SpotifyError) => {
        assert.equal(err.name, 'SpotifyError');
        assert.equal(err.status, 401);
        assert.equal(err.detail, 'expired');
        return true;
      },
    );
  });

  it('caps at 1000 artists even if Spotify keeps paging', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        artists: {
          // 50 items per page, infinite next
          items: Array.from({ length: 50 }, (_, i) => ({
            id: `a${i}`,
            name: `Artist ${i}`,
            images: [],
            genres: [],
          })),
          next: 'https://api.spotify.com/v1/me/following?type=artist&after=x&limit=50',
        },
      })) as typeof globalThis.fetch;

    const result = await getFollowedArtists('t');
    assert.equal(result.length, 1000);
  });
});

describe('spotifyFetch 429 handling', () => {
  it('retries on 429 then succeeds', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls < 3) {
        // Retry-After: 0 keeps the test fast (sleep is Math.min(0,5)*1000).
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
      return jsonResponse({ items: [] });
    }) as typeof globalThis.fetch;

    const result = await getArtistAlbums('artist-1', 'token');
    assert.deepEqual(result, []);
    assert.equal(calls, 3, 'two 429 retries then a success');
  });

  it('throws SpotifyError(429) after exhausting the retry budget', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('rate limited', {
        status: 429,
        headers: { 'Retry-After': '0' },
      });
    }) as typeof globalThis.fetch;

    await assert.rejects(getArtistAlbums('artist-1', 'token'), (err: unknown) => {
      assert.ok(err instanceof SpotifyError);
      assert.equal((err as SpotifyError).status, 429);
      return true;
    });
    // Initial attempt + 5 bounded retries = 6 fetches; it does not recurse
    // forever.
    assert.equal(calls, 6);
  });
});

describe('searchSpotifyArtist', () => {
  it('returns null when no result has the name', async () => {
    let capturedUrl: string | null = null;
    globalThis.fetch = (async (input: string | URL | Request) => {
      capturedUrl = String(input);
      return jsonResponse({
        artists: {
          items: [
            {
              id: 'top-hit',
              name: 'Some Other Band',
              images: [{ url: 'https://img/top.jpg', width: 320 }],
              genres: ['indie'],
            },
          ],
        },
      });
    }) as typeof globalThis.fetch;

    const result = await searchSpotifyArtist('token', 'Mystery Band');
    const url = capturedUrl as string | null;
    assert.ok(url);
    assert.ok(
      url.includes('/search?type=artist'),
      'hits /search?type=artist',
    );
    assert.ok(
      url.includes('q=Mystery%20Band'),
      'URL-encodes the name into q',
    );
    assert.equal(result, null);
  });

  it('accepts another spelling of the name', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        artists: {
          items: [
            { id: 'other', name: 'Some Other Band', images: [] },
            {
              id: 'rufus',
              name: 'RÜFÜS DU SOL',
              images: [{ url: 'https://img/top.jpg', width: 320 }],
              genres: ['indie'],
            },
          ],
        },
      })) as typeof globalThis.fetch;
    assert.deepEqual(await searchSpotifyArtist('token', 'Rufus du Sol'), {
      id: 'rufus',
      name: 'RÜFÜS DU SOL',
      imageUrl: 'https://img/top.jpg',
      genres: ['indie'],
    });
  });

  it('prefers an exact case-insensitive name match over Spotify ranking', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        artists: {
          items: [
            { id: 'tribute', name: 'The Beatles Tribute', images: [] },
            { id: 'real', name: 'The Beatles', images: [] },
            { id: 'cover', name: 'beatles cover band', images: [] },
          ],
        },
      })) as typeof globalThis.fetch;

    const result = await searchSpotifyArtist('token', 'the beatles');
    assert.equal(
      result?.id,
      'real',
      'should pick exact name match (case-insensitive) over Spotify top result',
    );
  });

  it('returns null when Spotify has no hits', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ artists: { items: [] } })) as typeof globalThis.fetch;

    const result = await searchSpotifyArtist('token', 'Nobody Anywhere');
    assert.equal(result, null);
  });

  it('returns null for whitespace-only input without hitting the network', async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({ artists: { items: [] } });
    }) as typeof globalThis.fetch;

    const result = await searchSpotifyArtist('token', '   ');
    assert.equal(result, null);
    assert.equal(called, false, 'should short-circuit before fetch');
  });

  it('throws SpotifyError on non-2xx response', async () => {
    globalThis.fetch = (async () =>
      new Response('bad', { status: 500 })) as typeof globalThis.fetch;

    await assert.rejects(searchSpotifyArtist('token', 'Whoever'), (err: unknown) => {
      assert.ok(err instanceof SpotifyError);
      assert.equal((err as SpotifyError).status, 500);
      return true;
    });
  });
});

// -----------------------------------------------------------------------
// Transient-transport retry (spotify.request.retry). The 2026-08-07
// hype-playlist failure was a single connect-phase ETIMEDOUT on the token
// refresh aborting the whole export — a retry on a fresh connection
// clears it, mirroring places/wikidata/setlistfm.
// -----------------------------------------------------------------------

function transientFetchError(): TypeError {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
  });
}

describe('transient network retry', () => {
  it('retries a read after a transient transport failure', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) throw transientFetchError();
      return jsonResponse({
        artists: { items: [{ id: 'a1', name: 'Big Thief', images: [], genres: [] }] },
      });
    }) as typeof globalThis.fetch;

    const result = await searchSpotifyArtist('token', 'Big Thief');
    assert.equal(result?.id, 'a1');
    assert.equal(calls, 2, 'first attempt failed, second succeeded');
  });

  it('retries the token refresh after a transient transport failure', async () => {
    const origId = process.env.SPOTIFY_CLIENT_ID;
    const origSecret = process.env.SPOTIFY_CLIENT_SECRET;
    process.env.SPOTIFY_CLIENT_ID = 'test-client';
    process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
    try {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        if (calls === 1) throw transientFetchError();
        return jsonResponse({
          access_token: 'fresh',
          expires_in: 3600,
          scope: 'user-top-read',
          token_type: 'Bearer',
        });
      }) as typeof globalThis.fetch;

      const tokens = await refreshSpotifyToken('refresh-token');
      assert.equal(tokens.accessToken, 'fresh');
      // Spotify omitted refresh_token on the refresh grant — keep the input.
      assert.equal(tokens.refreshToken, 'refresh-token');
      assert.equal(calls, 2);
    } finally {
      process.env.SPOTIFY_CLIENT_ID = origId;
      process.env.SPOTIFY_CLIENT_SECRET = origSecret;
    }
  });

  it('does not retry a non-transient throw', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error('programming error');
    }) as typeof globalThis.fetch;

    await assert.rejects(searchSpotifyArtist('token', 'Whoever'), /programming error/);
    assert.equal(calls, 1, 'non-transient errors must not be retried');
  });

  it('gives up after exhausting the retry budget', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw transientFetchError();
    }) as typeof globalThis.fetch;

    await assert.rejects(
      searchSpotifyArtist('token', 'Whoever'),
      (err: unknown) => err instanceof TypeError,
    );
    assert.equal(calls, 3, 'three attempts total');
  });
});
