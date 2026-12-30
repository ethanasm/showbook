/**
 * Unit tests for apps/web/lib/performer-photo-recovery.ts: the source
 * order `/api/performer-photo/[performerId]` uses when a stored image URL
 * stops serving. Wikidata goes before Ticketmaster for rows with a QID, so
 * a broken Commons headshot heals to a new Commons URL rather than being
 * overwritten by a same-named TM attraction's art.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FetchUpstreamResult } from '../image-proxy';
import { recoverStaleImage, type RecoveryDeps } from '../performer-photo-recovery';

const STALE =
  'https://commons.wikimedia.org/wiki/Special:FilePath/Cole.png?width=600';
const WIKIDATA =
  'https://commons.wikimedia.org/wiki/Special:Redirect/file/Cole.png?width=600';
const TM = 'https://s1.ticketm.net/dam/a/abc/cole_TABLET_LANDSCAPE_3_2.jpg';

function result(ok: boolean): FetchUpstreamResult {
  return {
    upstream: new Response(ok ? new Uint8Array([1]) : null, {
      status: ok ? 200 : 404,
    }),
    contentType: ok ? 'image/jpeg' : '',
    ok,
    redirected: false,
  };
}

function deps(over: Partial<RecoveryDeps> & { okUrls?: string[] } = {}) {
  const fetched: string[] = [];
  const calls: string[] = [];
  const okUrls = new Set(over.okUrls ?? [WIKIDATA, TM]);
  const d: RecoveryDeps = {
    resolveWikidataImage: async (qid) => {
      calls.push(`wikidata:${qid}`);
      return WIKIDATA;
    },
    lookupTmImage: async () => {
      calls.push('tm');
      return { imageUrl: TM, tmAttractionId: 'K8vZ917' };
    },
    fetchUpstream: async (url) => {
      fetched.push(url);
      return result(okUrls.has(url));
    },
    ...over,
  };
  return { d, fetched, calls };
}

describe('recoverStaleImage', () => {
  it('tries Wikidata first when the performer has a QID', async () => {
    const { d, fetched, calls } = deps();
    const r = await recoverStaleImage(STALE, 'Q40281836', d);
    assert.equal(r?.source, 'wikidata');
    assert.equal(r?.imageUrl, WIKIDATA);
    assert.equal(r?.tmAttractionId, null);
    assert.deepEqual(calls, ['wikidata:Q40281836']);
    assert.deepEqual(fetched, [WIKIDATA]);
  });

  it('skips Wikidata when the performer has no QID', async () => {
    const { d, calls } = deps();
    const r = await recoverStaleImage(TM.replace('abc', 'old'), null, d);
    assert.equal(r?.source, 'ticketmaster');
    assert.equal(r?.tmAttractionId, 'K8vZ917');
    assert.deepEqual(calls, ['tm']);
  });

  it('falls through to Ticketmaster when the Wikidata URL does not serve', async () => {
    const { d, fetched } = deps({ okUrls: [TM] });
    const r = await recoverStaleImage(STALE, 'Q1', d);
    assert.equal(r?.source, 'ticketmaster');
    assert.deepEqual(fetched, [WIKIDATA, TM]);
  });

  it('falls through when Wikidata has no image or throws, reporting the error', async () => {
    const errors: string[] = [];
    const none = deps({ resolveWikidataImage: async () => null });
    assert.equal((await recoverStaleImage(STALE, 'Q1', none.d))?.source, 'ticketmaster');

    const boom = deps({
      resolveWikidataImage: async () => {
        throw new Error('wikidata down');
      },
      onSourceError: (source) => errors.push(source),
    });
    assert.equal((await recoverStaleImage(STALE, 'Q1', boom.d))?.source, 'ticketmaster');
    assert.deepEqual(errors, ['wikidata']);
  });

  it('does not refetch a candidate equal to the stale URL', async () => {
    const { d, fetched } = deps({ resolveWikidataImage: async () => STALE });
    await recoverStaleImage(STALE, 'Q1', d);
    assert.deepEqual(fetched, [TM]);
  });

  it('never fetches a candidate outside the proxy allowlist', async () => {
    const { d, fetched } = deps({
      resolveWikidataImage: async () => 'http://169.254.169.254/latest/meta-data',
      lookupTmImage: async () => ({ imageUrl: 'https://evil.example.com/x.jpg', tmAttractionId: null }),
    });
    assert.equal(await recoverStaleImage(STALE, 'Q1', d), null);
    assert.deepEqual(fetched, []);
  });

  it('returns null when no source yields a serving image', async () => {
    const { d } = deps({ okUrls: [] });
    assert.equal(await recoverStaleImage(STALE, 'Q1', d), null);
  });
});
