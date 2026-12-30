/**
 * Unit tests for the photo credit line: when the stored credit is used, when
 * Google or Commons is asked, and what the page gets when they don't answer.
 */

import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_USER_ID } from '@showbook/shared';
import type { PlacePhoto } from '../google-places';
import type { CommonsFileCredit } from '../wikidata';

let google: () => Promise<PlacePhoto | null>;
let googleCalls: string[] = [];
mock.module('../google-places.js', {
  namedExports: {
    getPlacePhoto: async (placeId: string, options?: { throwOnError?: boolean }) => {
      // Without it a refused request reads as "no photo" for a day.
      assert.equal(options?.throwOnError, true);
      googleCalls.push(placeId);
      return google();
    },
  },
});

let commons: () => Promise<CommonsFileCredit>;
let commonsCalls: string[] = [];
mock.module('../wikidata.js', {
  namedExports: {
    commonsFilename: (url: string) => url.match(/Special:Redirect\/file\/([^?]+)/)?.[1] ?? null,
    fetchCommonsCredit: async (name: string) => {
      commonsCalls.push(name);
      return commons();
    },
  },
});

const warned: string[] = [];
mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({ warn: (fields: { event: string }) => warned.push(fields.event) }),
  },
});

let mod: typeof import('../photo-credit');
before(async () => {
  mod = await import('../photo-credit');
});

const saved = {
  key: process.env.GOOGLE_PLACES_API_KEY,
  wikidata: process.env.WIKIDATA_ENRICHMENT_DISABLED,
};
function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const PHOTO: PlacePhoto = {
  name: 'places/p/photos/new',
  author: 'Ana Ruiz',
  authorUrl: 'https://maps.google.com/maps/contrib/1',
  sourceUrl: 'https://www.google.com/maps/place//photo',
};

beforeEach(() => {
  mod._resetPhotoCreditPausesForTests();
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  delete process.env.WIKIDATA_ENRICHMENT_DISABLED;
  googleCalls = [];
  commonsCalls = [];
  warned.length = 0;
  google = async () => PHOTO;
  commons = async () => ({ author: 'Jane', license: 'CC BY 4.0', licenseUrl: 'https://cc/by' });
});
afterEach(() => {
  mock.timers.reset();
  setEnv('GOOGLE_PLACES_API_KEY', saved.key);
  setEnv('WIKIDATA_ENRICHMENT_DISABLED', saved.wikidata);
});

const writes: Array<Record<string, unknown>> = [];
const db = {
  update: () => ({
    set: (row: Record<string, unknown>) => ({
      where: async () => {
        writes.push(row);
      },
    }),
  }),
} as never;

let nextPlace = 0;
function venue(over: Record<string, unknown> = {}) {
  writes.length = 0;
  return {
    id: 'v1',
    name: 'The Fillmore',
    city: 'San Francisco',
    // Place ids without a photo are remembered, so each test gets its own.
    googlePlaceId: `place-${(nextPlace += 1)}`,
    photoUrl: 'places/p/photos/old',
    photoCredit: null,
    ...over,
  };
}

describe('venuePhotoCredit', () => {
  it('uses the stored credit without asking Google', async () => {
    const stored = { photo: 'places/p/photos/old', author: 'Bo', authorUrl: null, sourceUrl: 'https://maps/x' };
    const credit = await mod.venuePhotoCredit(db, venue({ photoCredit: stored }), 'u1');
    assert.deepEqual(credit, {
      source: 'google',
      author: 'Bo',
      authorUrl: null,
      license: null,
      licenseUrl: null,
      sourceUrl: 'https://maps/x',
    });
    assert.deepEqual(googleCalls, []);
  });

  it('asks Google when the stored credit is for another photo, and stores photo and credit together', async () => {
    const stale = { photo: 'places/p/photos/older', author: 'Wrong', authorUrl: null, sourceUrl: null };
    const credit = await mod.venuePhotoCredit(db, venue({ photoCredit: stale }), 'u1');
    assert.equal(credit?.author, 'Ana Ruiz');
    assert.deepEqual(writes, [
      {
        photoUrl: PHOTO.name,
        photoCredit: {
          photo: PHOTO.name,
          author: PHOTO.author,
          authorUrl: PHOTO.authorUrl,
          sourceUrl: PHOTO.sourceUrl,
        },
      },
    ]);
  });

  it('falls back to the place on Google Maps when Google fails', async () => {
    google = async () => {
      throw new Error('fetch failed');
    };
    const v = venue();
    const credit = await mod.venuePhotoCredit(db, v, 'u1');
    assert.equal(credit?.author, null);
    assert.match(credit?.sourceUrl ?? '', new RegExp(`query_place_id=${v.googlePlaceId}`));
    assert.deepEqual(warned, ['venue.photo.credit_failed']);
  });

  it('does not hold the page up for more than two seconds', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    google = () => new Promise(() => {});
    const pending = mod.venuePhotoCredit(db, venue(), 'u1');
    mock.timers.tick(2_000);
    const credit = await pending;
    assert.equal(credit?.source, 'google');
    assert.equal(credit?.author, null);
  });

  it('leaves Google alone for a minute after a failure', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    google = async () => {
      throw new Error('429');
    };
    await mod.venuePhotoCredit(db, venue(), 'u1');
    assert.equal((await mod.venuePhotoCredit(db, venue(), 'u1'))?.author, null);
    assert.equal(googleCalls.length, 1);
    mock.timers.tick(61_000);
    google = async () => PHOTO;
    assert.equal((await mod.venuePhotoCredit(db, venue(), 'u1'))?.author, 'Ana Ruiz');
  });

  it('asks once for pages opened at the same time', async () => {
    const v = venue();
    const credits = await Promise.all([
      mod.venuePhotoCredit(db, v, 'u1'),
      mod.venuePhotoCredit(db, v, 'u2'),
    ]);
    assert.deepEqual(credits.map((c) => c?.author), ['Ana Ruiz', 'Ana Ruiz']);
    assert.equal(googleCalls.length, 1);
  });

  it('asks once a day about a place that has no photo', async () => {
    google = async () => null;
    const v = venue({ photoUrl: null });
    assert.equal(await mod.venuePhotoCredit(db, v, 'u1'), null);
    assert.equal(await mod.venuePhotoCredit(db, v, 'u1'), null);
    assert.equal(googleCalls.length, 1);
  });

  it('gives no credit for a venue off Google, the demo, or another source’s picture', async () => {
    assert.equal(await mod.venuePhotoCredit(db, venue({ googlePlaceId: null }), 'u1'), null);
    assert.equal(await mod.venuePhotoCredit(db, venue(), DEMO_USER_ID), null);
    assert.deepEqual(googleCalls, []);
    google = async () => null;
    const other = venue({ photoUrl: 'https://s1.ticketm.net/a.jpg' });
    assert.equal(await mod.venuePhotoCredit(db, other, 'u1'), null);
  });

  it('without a key still links a stored photo to Google Maps', async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    assert.equal((await mod.venuePhotoCredit(db, venue(), 'u1'))?.source, 'google');
    assert.deepEqual(googleCalls, []);
  });
});

describe('artistPhotoCredit', () => {
  const url = (name: string) => `https://commons.wikimedia.org/wiki/Special:Redirect/file/${name}?width=600`;

  it('credits a Commons photo and remembers the answer', async () => {
    const credit = await mod.artistPhotoCredit(url('A_b.jpg'));
    assert.deepEqual(credit, {
      source: 'commons',
      author: 'Jane',
      authorUrl: null,
      license: 'CC BY 4.0',
      licenseUrl: 'https://cc/by',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:A_b.jpg',
    });
    await mod.artistPhotoCredit(url('A_b.jpg'));
    assert.deepEqual(commonsCalls, ['A_b.jpg']);
  });

  it('links the file page when Commons fails, and asks again later', async () => {
    commons = async () => {
      throw new Error('429');
    };
    const credit = await mod.artistPhotoCredit(url('C.jpg'));
    assert.equal(credit?.author, null);
    assert.equal(credit?.sourceUrl, 'https://commons.wikimedia.org/wiki/File:C.jpg');
    assert.deepEqual(warned, ['performer.photo.credit_failed']);
    mod._resetPhotoCreditPausesForTests();
    await mod.artistPhotoCredit(url('C.jpg'));
    assert.equal(commonsCalls.length, 2);
  });

  it('gives none for other pictures, and stays offline when Wikidata is off', async () => {
    assert.equal(await mod.artistPhotoCredit(null), null);
    assert.equal(await mod.artistPhotoCredit('https://s1.ticketm.net/a.jpg'), null);
    process.env.WIKIDATA_ENRICHMENT_DISABLED = '1';
    assert.equal((await mod.artistPhotoCredit(url('D.jpg')))?.author, null);
    assert.deepEqual(commonsCalls, []);
  });
});
