/**
 * Unit tests for the Wikidata client. `globalThis.fetch` is stubbed and
 * routed by the `action=` query param so search + entity-claims calls can
 * be scripted independently. Covers the human filter, P18 image URL
 * construction, P434 MBID extraction, transient-retry, and error → [].
 */

import { describe, it, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: () => {},
      warn: () => {},
      error: () => {},
      child() {
        return this;
      },
    }),
  },
});

let searchWikidataPeople: typeof import('../wikidata').searchWikidataPeople;
let resolveWikidataEntity: typeof import('../wikidata').resolveWikidataEntity;
let commonsImageUrl: typeof import('../wikidata').commonsImageUrl;
let commonsFilename: typeof import('../wikidata').commonsFilename;
let fetchCommonsCredit: typeof import('../wikidata').fetchCommonsCredit;

before(async () => {
  const mod = await import('../wikidata');
  searchWikidataPeople = mod.searchWikidataPeople;
  resolveWikidataEntity = mod.resolveWikidataEntity;
  commonsImageUrl = mod.commonsImageUrl;
  commonsFilename = mod.commonsFilename;
  fetchCommonsCredit = mod.fetchCommonsCredit;
});

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as unknown as Response;
}

const ORIGINAL_FETCH = globalThis.fetch;

interface Routes {
  search?: (url: string) => Response;
  entities?: (url: string) => Response;
}

let routes: Routes = {};

function installFetch(r: Routes) {
  routes = r;
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('wbsearchentities')) {
      if (!routes.search) throw new Error('unexpected search call');
      return routes.search(url);
    }
    if (url.includes('wbgetentities')) {
      if (!routes.entities) throw new Error('unexpected entities call');
      return routes.entities(url);
    }
    throw new Error(`unrouted url ${url}`);
  }) as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

describe('commonsImageUrl', () => {
  it('builds a Special:Redirect/file URL with underscores + width', () => {
    // Special:FilePath now 302s to /w/index.php?title=Special:Redirect/...,
    // which 301s again; the image proxy follows only one hop, so we store
    // the Special:Redirect/file form, which 301s straight to the CDN.
    assert.equal(
      commonsImageUrl('Cole Escola 2025.png', 400),
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/Cole_Escola_2025.png?width=400',
    );
  });

  it('percent-encodes characters that are unsafe in a path segment', () => {
    assert.equal(
      commonsImageUrl('Bernadette Peters (2012)?.jpg'),
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/Bernadette_Peters_(2012)%3F.jpg?width=600',
    );
  });
});

describe('searchWikidataPeople', () => {
  beforeEach(() => {
    routes = {};
  });

  it('returns humans only, enriched with image + mbid + description', async () => {
    installFetch({
      search: () =>
        jsonResponse({
          search: [
            { id: 'Q1', label: 'Cole Escola', description: 'American actor' },
            { id: 'Q2', label: 'Some Film', description: '2024 film' },
          ],
        }),
      entities: () =>
        jsonResponse({
          entities: {
            Q1: {
              claims: {
                P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
                P18: [{ mainsnak: { datavalue: { value: 'Cole.png' } } }],
                P434: [{ mainsnak: { datavalue: { value: 'mb-cole' } } }],
              },
            },
            Q2: {
              claims: {
                P31: [{ mainsnak: { datavalue: { value: { id: 'Q11424' } } } }],
              },
            },
          },
        }),
    });

    const people = await searchWikidataPeople('Cole Escola');
    assert.equal(people.length, 1);
    assert.deepEqual(people[0], {
      wikidataQid: 'Q1',
      name: 'Cole Escola',
      description: 'American actor',
      imageUrl:
        'https://commons.wikimedia.org/wiki/Special:Redirect/file/Cole.png?width=600',
      musicbrainzId: 'mb-cole',
    });
  });

  it('returns [] on an empty query without calling fetch', async () => {
    const people = await searchWikidataPeople('   ');
    assert.deepEqual(people, []);
  });

  it('returns [] when search responds non-OK', async () => {
    installFetch({ search: () => jsonResponse({}, false, 500) });
    const people = await searchWikidataPeople('x');
    assert.deepEqual(people, []);
  });

  it('returns [] when search finds nothing', async () => {
    installFetch({ search: () => jsonResponse({ search: [] }) });
    const people = await searchWikidataPeople('nobody');
    assert.deepEqual(people, []);
  });
});

describe('resolveWikidataEntity', () => {
  beforeEach(() => {
    routes = {};
  });

  it('extracts image + mbid for a QID', async () => {
    installFetch({
      entities: () =>
        jsonResponse({
          entities: {
            Q9: {
              claims: {
                P18: [{ mainsnak: { datavalue: { value: 'Pic.jpg' } } }],
                P434: [{ mainsnak: { datavalue: { value: 'mb-9' } } }],
              },
            },
          },
        }),
    });
    const data = await resolveWikidataEntity('Q9');
    assert.equal(
      data.imageUrl,
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/Pic.jpg?width=600',
    );
    assert.equal(data.musicbrainzId, 'mb-9');
  });

  it('retries once on a transient fetch failure then succeeds', async () => {
    let calls = 0;
    routes = {};
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) throw new TypeError('fetch failed');
      return jsonResponse({
        entities: { Q9: { claims: {} } },
      });
    }) as unknown as typeof fetch;

    const data = await resolveWikidataEntity('Q9');
    assert.equal(calls, 2);
    assert.deepEqual(data, { imageUrl: null, musicbrainzId: null });
  });

  it('returns nulls when the entity is missing', async () => {
    installFetch({ entities: () => jsonResponse({ entities: {} }) });
    const data = await resolveWikidataEntity('Q404');
    assert.deepEqual(data, { imageUrl: null, musicbrainzId: null });
  });
});

describe('commonsFilename', () => {
  it('reads back the name commonsImageUrl was given', () => {
    assert.equal(commonsFilename(commonsImageUrl('Beyoncé live, 50%?.jpg')), 'Beyoncé_live,_50%?.jpg');
  });

  it('is null for any other address', () => {
    for (const url of [
      'https://s1.ticketm.net/dam/a/1.jpg',
      'https://commons.wikimedia.org/wiki/File:A.jpg',
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/',
      'https://commons.wikimedia.org/wiki/Special:Redirect/file/%E0%A4%A',
      'not a url',
    ]) {
      assert.equal(commonsFilename(url), null, url);
    }
  });
});

describe('fetchCommonsCredit', () => {
  function commons(extmetadata: Record<string, { value: string | number }> | undefined) {
    let asked = '';
    globalThis.fetch = (async (input: string | URL) => {
      asked = String(input);
      return jsonResponse({ query: { pages: [{ imageinfo: [{ extmetadata }] }] } });
    }) as unknown as typeof fetch;
    return () => new URL(asked);
  }

  it('reduces the author HTML to text and keeps the license link', async () => {
    const asked = commons({
      Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Jane">Jan&#233;  &quot;J&#x27;s&quot; &amp; Co</a>\n' },
      LicenseShortName: { value: 'CC BY-SA 4.0' },
      LicenseUrl: { value: 'http://creativecommons.org/licenses/by-sa/4.0' },
    });
    assert.deepEqual(await fetchCommonsCredit('A_b.jpg'), {
      author: 'Jané "J\'s" & Co',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    });
    assert.equal(asked().hostname, 'commons.wikimedia.org');
    assert.equal(asked().searchParams.get('titles'), 'File:A_b.jpg');
  });

  it('prefers the credit line the uploader asked for', async () => {
    commons({ Artist: { value: 'Jane' }, Attribution: { value: 'Jane Doe / Example' } });
    assert.equal((await fetchCommonsCredit('a.jpg')).author, 'Jane Doe / Example');
  });

  it('says "Unknown author" once', async () => {
    commons({
      Artist: {
        value:
          '<span lang="en">Unknown author</span><span style="display: none;">Unknown author</span>',
      },
    });
    assert.equal((await fetchCommonsCredit('a.jpg')).author, 'Unknown author');
    commons({
      Artist: { value: 'Anonymous<span style="display: none;">Unknown author</span>' },
    });
    assert.equal((await fetchCommonsCredit('a.jpg')).author, 'Anonymous');
  });

  it('shortens a long author and drops a link that is not a web address', async () => {
    commons({ Artist: { value: 'x'.repeat(500) }, LicenseUrl: { value: 'javascript:alert(1)' } });
    const credit = await fetchCommonsCredit('a.jpg');
    assert.equal(credit.author?.length, 120);
    assert.equal(credit.licenseUrl, null);
  });

  it('is all null for a file without metadata, and throws when Commons refuses', async () => {
    commons(undefined);
    assert.deepEqual(await fetchCommonsCredit('a.jpg'), {
      author: null,
      license: null,
      licenseUrl: null,
    });
    globalThis.fetch = (async () => jsonResponse({}, false, 429)) as unknown as typeof fetch;
    await assert.rejects(() => fetchCommonsCredit('a.jpg'), /429/);
  });
});
