/** `PUT /api/media/upload`: what reaches storage has no GPS position in it. */

import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { LocationStripError, stripLocation } from '../../../../packages/api/src/strip-location';

const KEY = 'showbook/u1/photo.jpg';
const photo = readFileSync(
  join(import.meta.dirname, '../../../../packages/api/src/__tests__/fixtures/location/photo.jpg'),
);

let storageMode: string;
let strip: typeof stripLocation;
let stored: { key: string; body: Buffer; to: string }[];

mock.module('@/lib/request-user', { namedExports: { resolveRequestUserId: async () => 'u1' } });
mock.module('@/lib/subscription-gate', { namedExports: { subscriptionRefusal: async () => null } });
mock.module('@showbook/db', {
  namedExports: {
    db: {
      select: () => ({
        from: () => ({
          where: async () => [
            { variants: { source: { key: KEY, mimeType: 'image/jpeg', bytes: photo.length } } },
          ],
        }),
      }),
    },
    and: () => undefined,
    eq: () => undefined,
    mediaAssets: {},
  },
});
mock.module('@showbook/api', {
  namedExports: {
    getMediaConfig: () => ({
      storageMode,
      allowedImageTypes: ['image/jpeg'],
      allowedVideoTypes: ['video/mp4'],
      photoMaxSourceBytes: 10_000_000,
      videoMaxBytes: 10_000_000,
    }),
    storeLocalObject: async (key: string, body: Buffer) => void stored.push({ key, body, to: 'local' }),
    uploadToR2: async (key: string, body: Buffer) => void stored.push({ key, body, to: 'r2' }),
    stripLocation: (file: Buffer) => strip(file),
  },
});

let PUT: (req: NextRequest) => Promise<Response>;
before(async () => {
  ({ PUT } = await import('../../app/api/media/upload/route'));
});
beforeEach(() => {
  stored = [];
  strip = stripLocation;
});

describe('PUT /api/media/upload', () => {
  for (const mode of ['r2', 'local']) {
    it(`takes the position out before storing (${mode})`, async () => {
      storageMode = mode;
      const res = await PUT(
        new NextRequest(`https://showbook.test/api/media/upload?key=${KEY}`, {
          method: 'PUT',
          headers: { 'content-type': 'image/jpeg' },
          body: new Uint8Array(photo),
        }),
      );
      assert.equal(res.status, 204);
      assert.equal(stored.length, 1);
      assert.equal(stored[0]!.to, mode);
      assert.equal(stored[0]!.body.length, photo.length, 'the reserved size still matches');
      assert.ok(photo.includes('37,46') && !stored[0]!.body.includes('37,46'));
      assert.equal(stripLocation(stored[0]!.body), 0);
    });
  }

  it('stores nothing when it cannot check the file for a position', async () => {
    storageMode = 'r2';
    strip = () => {
      throw new LocationStripError();
    };
    const res = await PUT(
      new NextRequest(`https://showbook.test/api/media/upload?key=${KEY}`, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg' },
        body: new Uint8Array(photo),
      }),
    );
    assert.equal(res.status, 422);
    assert.equal(stored.length, 0);
  });
});
