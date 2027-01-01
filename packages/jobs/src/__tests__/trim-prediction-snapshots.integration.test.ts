/**
 * `prune/nightly` empties the text of a shown prediction 30 days after it was
 * written. The row itself stays, and so does everything younger.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, performers, predictionCache, predictionSnapshots } from '@showbook/db';
import { runTrimPredictionSnapshots } from '../trim-prediction-snapshots';

const PERFORMER = 'eea0070c-cccc-4ccc-8ccc-cccccccccc01';
const DAY = 24 * 60 * 60 * 1000;
const PREDICTION = { songs: ['a song'] };

const clean = () => db.delete(performers).where(eq(performers.id, PERFORMER));
const row = (corpusSignature: string, daysOld: number, targetDate: string) => ({
  performerId: PERFORMER,
  targetDate,
  corpusSignature,
  predictionJson: PREDICTION,
  createdAt: new Date(Date.now() - daysOld * DAY),
});
const saved = () =>
  db.select().from(predictionSnapshots).where(eq(predictionSnapshots.performerId, PERFORMER));

describe('runTrimPredictionSnapshots', () => {
  before(async () => {
    await clean();
    await db.insert(performers).values({ id: PERFORMER, name: 'eea0070c band' });
  });
  after(clean);

  it('empties predictions over 30 days old, whatever date they predict, and keeps every row', async () => {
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
      predictionJson: PREDICTION,
      computedAt: new Date(Date.now() - 200 * DAY),
    });
    const before = await saved();

    assert.ok((await runTrimPredictionSnapshots()) >= 2);

    const now = await saved();
    const texts = Object.fromEntries(now.map((r) => [r.corpusSignature, r.predictionJson]));
    assert.deepEqual(texts, {
      old: {},
      'old-for-a-future-show': {},
      recent: PREDICTION,
      new: PREDICTION,
    });
    // What "Download your data" shows is unchanged.
    const listed = (rows: typeof now) =>
      rows.map((r) => `${r.corpusSignature} ${r.targetDate} ${r.createdAt.toISOString()}`).sort();
    assert.deepEqual(listed(now), listed(before));
    // The prediction the app shows comes from here, and stays.
    const [cached] = await db
      .select()
      .from(predictionCache)
      .where(eq(predictionCache.performerId, PERFORMER));
    assert.deepEqual(cached?.predictionJson, PREDICTION);

    // A second run has nothing of ours left to do.
    await runTrimPredictionSnapshots();
    assert.deepEqual(await saved(), now);
  });
});
