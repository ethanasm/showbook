/**
 * Unit tests for itunes.ts — preview clips for the row-play
 * button. Stubs globalThis.fetch with canned iTunes Search responses;
 * no real Apple API calls happen.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ITunesError, searchTrackPreview } from '../itunes';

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

describe('searchTrackPreview — happy path', () => {
  it('returns the matching song with its preview URL', async () => {
    let capturedUrl = '';
    globalThis.fetch = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse({
        resultCount: 1,
        results: [
          {
            artistName: 'No Doubt',
            trackName: 'Tragic Kingdom',
            previewUrl: 'https://audio-ssl.itunes.apple.com/preview-1.m4a',
            trackViewUrl: 'https://music.apple.com/us/album/tragic-kingdom/1?i=2&uo=4',
            trackTimeMillis: 331667,
            kind: 'song',
          },
        ],
      });
    }) as typeof globalThis.fetch;

    const result = await searchTrackPreview('No Doubt', 'Tragic Kingdom');
    assert.ok(result);
    assert.equal(result.artist, 'No Doubt');
    assert.equal(result.title, 'Tragic Kingdom');
    assert.equal(result.previewUrl, 'https://audio-ssl.itunes.apple.com/preview-1.m4a');
    // `app=itunes` opens the store, where the song is sold.
    assert.equal(
      result.storeUrl,
      'https://music.apple.com/us/album/tragic-kingdom/1?i=2&uo=4&app=itunes',
    );
    assert.equal(result.durationMs, 331667);
    // Query string includes both artist + title joined by space, plus the
    // song-entity filter that scopes results away from music-videos.
    assert.match(capturedUrl, /term=No%20Doubt%20Tragic%20Kingdom/);
    assert.match(capturedUrl, /entity=song/);
  });

  it('returns null durationMs when iTunes omits trackTimeMillis', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        resultCount: 1,
        results: [
          {
            artistName: 'X',
            trackName: 'Y',
            previewUrl: 'https://audio/y.m4a',
            trackViewUrl: 'https://music.apple.com/us/album/y/1?i=2',
            kind: 'song',
          },
        ],
      })) as typeof globalThis.fetch;

    const result = await searchTrackPreview('X', 'Y');
    assert.ok(result);
    assert.equal(result.durationMs, null);
  });
});

describe('searchTrackPreview — matching', () => {
  const song = (artistName: string, trackName: string, id: string) => ({
    artistName,
    trackName,
    previewUrl: `https://audio-ssl.itunes.apple.com/${id}.m4a`,
    trackViewUrl: `https://music.apple.com/us/album/x/1?i=${id}`,
    kind: 'song',
  });
  const answer = (...results: unknown[]) => {
    globalThis.fetch = (async () =>
      jsonResponse({ resultCount: results.length, results })) as typeof globalThis.fetch;
  };

  it('skips a cover that ranks first', async () => {
    answer(song('Some Tribute Band', 'Just a Girl', 'cover'), song('No Doubt', 'Just a Girl', 'real'));
    const result = await searchTrackPreview('No Doubt', 'Just a Girl');
    assert.match(result?.previewUrl ?? '', /real/);
  });

  it('rejects another song by the same artist', async () => {
    answer(song('No Doubt', "Don't Speak", 'other'));
    assert.equal(await searchTrackPreview('No Doubt', 'Unreleased Jam'), null);
  });

  it('accepts guests, live versions, accents and punctuation', async () => {
    answer(song('Beyoncé & JAŸ-Z', 'Crazy In Love (Live)', 'a'));
    assert.ok(await searchTrackPreview('Beyonce', 'Crazy in Love'));
    answer(song('Lana Del Rey', 'Doin’ Time', 'b'));
    assert.ok(await searchTrackPreview('Lana Del Rey', "Doin' Time"));
  });

  const rejected: Array<[string, string, string, string]> = [
    ['a longer title', 'Metallica', 'One', 'One Tree Hill'],
    ['a title that ends with the words', 'Foreigner', 'Home', 'Long, Long Way from Home'],
    ['an unknown bracketed part', 'Culture Club', 'Time', 'Time (Clock of the Heart)'],
    ['a karaoke version', 'Queen', 'Bohemian Rhapsody', 'Bohemian Rhapsody (Karaoke Version)'],
  ];
  for (const [name, artist, title, found] of rejected) {
    it(`rejects ${name}`, async () => {
      answer(song(artist, found, 'x'));
      assert.equal(await searchTrackPreview(artist, title), null);
    });
  }

  for (const credit of ['Queen Latifah', 'Queen Tribute Band', 'The Queen Experience']) {
    it(`does not take ${credit} for Queen`, async () => {
      answer(song(credit, 'Somebody to Love', 'x'));
      assert.equal(await searchTrackPreview('Queen', 'Somebody to Love'), null);
    });
  }

  it('prefers the exact title and credit over closer-ranked variants', async () => {
    answer(
      song('Tool', 'Sober (Live)', 'live'),
      song('Tool & Friends', 'Sober', 'guest'),
      song('Tool', 'Sober', 'studio'),
    );
    assert.match((await searchTrackPreview('Tool', 'Sober'))?.previewUrl ?? '', /studio/);
  });

  const accepted: Array<[string, string, string, string]> = [
    ['Mumford and Sons', 'Little Lion Man', 'Mumford & Sons', 'Little Lion Man'],
    ['The Beatles', 'Something', 'The Beatles', 'Something - Remastered 2009'],
    ['Beatles', 'Something', 'The Beatles', 'Something [Mono Mix] (2009 Remaster)'],
    ['Calvin Harris', 'One Kiss', 'Calvin Harris, Dua Lipa', 'One Kiss'],
    ['AC/DC', 'Thunderstruck', 'AC/DC', 'Thunderstruck'],
    ['Culture Club', 'Time (Clock of the Heart)', 'Culture Club', 'Time (Clock of the Heart)'],
  ];
  for (const [artist, title, credit, found] of accepted) {
    it(`accepts "${found}" by ${credit} for "${title}" by ${artist}`, async () => {
      answer(song(credit, found, 'ok'));
      assert.ok(await searchTrackPreview(artist, title));
    });
  }

  it('matches whole words only', async () => {
    answer(song('Airbourne', 'Home', 'x'));
    assert.equal(await searchTrackPreview('Air', 'Home'), null);
  });

  for (const [name, trackViewUrl] of [
    ['no store page', undefined],
    ['a page that is not Apple’s', 'https://example.com/song'],
    ['a page that is not https', 'http://music.apple.com/us/album/x/1'],
    ['a broken address', 'not a url'],
  ] as const) {
    it(`skips a clip with ${name}, and takes the next one`, async () => {
      answer({ ...song('Tool', 'Sober', 'nolink'), trackViewUrl }, song('Tool', 'Sober', 'linked'));
      assert.match((await searchTrackPreview('Tool', 'Sober'))?.previewUrl ?? '', /linked\.m4a/);
      answer({ ...song('Tool', 'Sober', 'nolink'), trackViewUrl });
      assert.equal(await searchTrackPreview('Tool', 'Sober'), null);
    });
  }

  it('matches names in other scripts', async () => {
    answer(song('宇多田ヒカル', 'First Love', 'jp'));
    assert.ok(await searchTrackPreview('宇多田ヒカル', 'First Love'));
  });
});

describe('searchTrackPreview — empty / non-song / no-preview', () => {
  it('returns null when iTunes has no results for the query', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ resultCount: 0, results: [] })) as typeof globalThis.fetch;

    const result = await searchTrackPreview('Unknown Artist', 'Unknown Song');
    assert.equal(result, null);
  });

  it('returns null when the top result is not a song (e.g. music-video)', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        resultCount: 1,
        results: [
          {
            artistName: 'X',
            trackName: 'Y',
            previewUrl: 'https://audio/y.m4a',
            kind: 'music-video',
          },
        ],
      })) as typeof globalThis.fetch;

    const result = await searchTrackPreview('X', 'Y');
    assert.equal(result, null);
  });

  it('returns null when the song result has no previewUrl', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        resultCount: 1,
        results: [
          {
            artistName: 'X',
            trackName: 'Y',
            kind: 'song',
          },
        ],
      })) as typeof globalThis.fetch;

    const result = await searchTrackPreview('X', 'Y');
    assert.equal(result, null);
  });

  it('returns null when artist+title are both empty', async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({ resultCount: 0, results: [] });
    }) as typeof globalThis.fetch;

    const result = await searchTrackPreview('', '');
    assert.equal(result, null);
    assert.equal(called, false, 'should short-circuit before fetch');
  });
});

describe('searchTrackPreview — error paths', () => {
  it('throws ITunesError(403) when Apple rate-limits the IP', async () => {
    globalThis.fetch = (async () =>
      new Response('rate limited', { status: 403 })) as typeof globalThis.fetch;

    await assert.rejects(
      () => searchTrackPreview('X', 'Y'),
      (err: unknown) => {
        assert.ok(err instanceof ITunesError);
        assert.equal(err.status, 403);
        return true;
      },
    );
  });

  // A thrown error is what stops the caller from storing "no preview" for
  // a song nobody managed to look up.
  const failures: Array<[string, () => Promise<Response>, number]> = [
    ['a server error', async () => new Response('server error', { status: 500 }), 500],
    ['a network failure', async () => { throw new TypeError('fetch failed'); }, 0],
    ['a non-JSON body', async () => new Response('<html>', { status: 200 }), 200],
  ];
  for (const [name, respond, status] of failures) {
    it(`throws ITunesError on ${name}`, async () => {
      globalThis.fetch = respond as typeof globalThis.fetch;
      await assert.rejects(
        () => searchTrackPreview('X', 'Y'),
        (err: unknown) => err instanceof ITunesError && err.status === status,
      );
    });
  }
});
