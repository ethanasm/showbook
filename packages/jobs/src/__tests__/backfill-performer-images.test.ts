import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';

const WILCO = '9e53f84d-ef44-4c16-9677-5fd4d78cbd7d';
const row = { id: 'p1', name: 'Wilco', tmAttractionId: null, musicbrainzId: null as string | null };
let writes: Array<Record<string, unknown>> = [];
let refuseIds = false;

mock.module('@showbook/db', {
  namedExports: {
    db: {
      select: () => ({ from: () => ({ where: async () => [row] }) }),
      update: () => ({
        set: (values: Record<string, unknown>) => ({
          where: async () => {
            if (refuseIds && 'ticketmasterAttractionId' in values) throw new Error('duplicate key');
            writes.push({ ...values });
          },
        }),
      }),
      execute: async () => [],
    },
    performers: {},
  },
});
mock.module('@showbook/api', {
  namedExports: {
    searchAttractions: async () => [
      { id: 'tm-wilco', name: 'Wilco', images: [], externalLinks: { musicbrainz: [{ id: 'mb-from-tm' }] } },
    ],
    selectBestImage: () => 'https://img/wilco.jpg',
    getAttraction: async () => null,
    isTmRateLimited: () => false,
    // Plans are off, so every artist is looked up.
    paidWork: async () => null,
  },
});

describe('runBackfillPerformerImages', () => {
  let run: typeof import('../backfill-performer-images').runBackfillPerformerImages;
  before(async () => {
    ({ runBackfillPerformerImages: run } = await import('../backfill-performer-images'));
  });

  it('keeps a MusicBrainz id the row already has', async () => {
    writes = [];
    row.musicbrainzId = WILCO;
    await run();
    assert.deepEqual(writes, [
      { imageUrl: 'https://img/wilco.jpg', ticketmasterAttractionId: 'tm-wilco' },
    ]);
  });

  it('writes the image alone when another row has the ids', async () => {
    writes = [];
    row.musicbrainzId = null;
    refuseIds = true;
    const result = await run();
    assert.deepEqual(writes, [{ imageUrl: 'https://img/wilco.jpg' }]);
    assert.equal(result.failed, 0);
  });
});
