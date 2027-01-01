/**
 * `prune/nightly` deletes the record of a shown prediction 30 days after it
 * was written, and nothing younger.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, performers, predictionCache, predictionSnapshots } from '@showbook/db';
import { runPrunePredictionSnapshots } from '../prune-prediction-snapshots';

const PERFORMER = 'eea0060b-cccc-4ccc-8ccc-cccccccccc01';
const DAY = 24 * 60 * 60 * 1000;

const clean = () => db.delete(performers).where(eq(performers.id, PERFORMER));
const row = (corpusSignature: string, daysOld: number, targetDate: string) => ({
  performerId: PERFORMER,
  targetDate,
  corpusSignature,
  predictionJson: {},
  createdAt: new Date(Date.now() - daysOld * DAY),
});

describe('runPrunePredictionSnapshots', () => {
  before(async () => {
    await clean();
    await db.insert(performers).values({ id: PERFORMER, name: 'eea0060b band' });
  });
  after(clean);

  it('deletes rows over 30 days old, whatever date they predict, and keeps the rest', async () => {
    await db.insert(predictionSnapshots).values([
      row('old', 31, '2020-01-01'),
      row('old-for-a-future-show', 200, '2099-01-01'),
      row('recent', 29, '2020-01-01'),
      row('new', 0, '2099-01-01'),
    ]);
    await db.insert(predictionCache).values({
      performerId: PERFORMER,
      targetDate: '2099-01-01',
      corpusSignature: 'old-for-a-future-show',
      predictionJson: {},
      computedAt: new Date(Date.now() - 200 * DAY),
    });

    assert.ok((await runPrunePredictionSnapshots()) >= 2);

    const left = await db
      .select({ signature: predictionSnapshots.corpusSignature })
      .from(predictionSnapshots)
      .where(eq(predictionSnapshots.performerId, PERFORMER));
    assert.deepEqual(left.map((r) => r.signature).sort(), ['new', 'recent']);
    // The prediction the app shows comes from here, and stays.
    const cached = await db.select().from(predictionCache).where(eq(predictionCache.performerId, PERFORMER));
    assert.equal(cached.length, 1);
  });
});
