/** `/api/media/original/[assetId]`: whose photos it gives out, and from where. */

import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

type Asset = { mediaType: string; variants: Record<string, { key: string; mimeType: string }> };

const ID = '11111111-2222-3333-4444-555555555555';
const phonePhoto: Asset = {
  mediaType: 'photo',
  variants: { source: { key: 'showbook/u1/p.heic', mimeType: 'image/heic' } },
};

let userId: string | null;
let refusal: Response | null;
let rows: Asset[];
let storageMode: string;
let storageStatus: number;
/** Every `eq(column, value)` the query was built from. */
let filters: Record<string, unknown>;

mock.module('@/lib/request-user', { namedExports: { resolveRequestUserId: async () => userId } });
mock.module('@/lib/subscription-gate', { namedExports: { subscriptionRefusal: async () => refusal } });
mock.module('@showbook/db', {
  namedExports: {
    db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }) },
    and: () => undefined,
    eq: (column: string, value: unknown) => void (filters[column] = value),
    mediaAssets: { id: 'id', userId: 'userId', status: 'status' },
  },
});
mock.module('@showbook/api', {
  namedExports: {
    getMediaConfig: () => ({ storageMode, allowedImageTypes: ['image/jpeg', 'image/heic'] }),
    getMediaReadUrl: async (key: string) => `https://storage.test/${key}`,
    readLocalObject: async (key: string) => Buffer.from(`local ${key}`),
  },
});

const realFetch = globalThis.fetch;
let GET: (req: Request, ctx: { params: Promise<{ assetId: string }> }) => Promise<Response>;

before(async () => {
  ({ GET } = await import('../../app/api/media/original/[assetId]/route'));
  globalThis.fetch = (async (url: string) =>
    new Response(`stored ${url}`, { status: storageStatus })) as unknown as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  userId = 'u1';
  refusal = null;
  rows = [phonePhoto];
  storageMode = 'r2';
  storageStatus = 200;
  filters = {};
});

const load = (assetId = ID) =>
  GET(new Request(`https://showbook.test/api/media/original/${assetId}`), {
    params: Promise.resolve({ assetId }),
  });

describe('GET /api/media/original/[assetId]', () => {
  it('streams the stored file, looking only at the caller’s finished uploads', async () => {
    const res = await load();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/heic');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(await res.text(), 'stored https://storage.test/showbook/u1/p.heic');
    assert.deepEqual(filters, { id: ID, userId: 'u1', status: 'ready' });
  });

  it('reads from disk in local mode', async () => {
    storageMode = 'local';
    assert.equal(await (await load()).text(), 'local showbook/u1/p.heic');
  });

  it('turns away signed-out and unsubscribed callers', async () => {
    userId = null;
    assert.equal((await load()).status, 401);
    userId = 'u1';
    refusal = new Response(null, { status: 403 });
    assert.equal((await load()).status, 403);
  });

  it('answers 404 for a bad id, an unknown photo, a video, a photo with no original, or a file that isn’t an image', async () => {
    assert.equal((await load('nope')).status, 404);
    for (const found of [
      [],
      [{ ...phonePhoto, mediaType: 'video' }],
      [{ mediaType: 'photo', variants: { card: phonePhoto.variants.source! } }],
      [{ mediaType: 'photo', variants: { source: { key: 'k', mimeType: 'text/html' } } }],
    ]) {
      rows = found;
      assert.equal((await load()).status, 404);
    }
  });

  it('answers 502 when storage refuses', async () => {
    storageStatus = 403;
    const res = await load();
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });
});
