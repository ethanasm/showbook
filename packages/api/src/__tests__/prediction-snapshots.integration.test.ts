/**
 * `prediction_snapshots` gets one row per user, show, target date and corpus
 * version, however often the prediction is opened.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, performers, predictionCache, predictionSnapshots } from '@showbook/db';
import { predictedSetlistCached } from '../setlist-predict';
import { cleanupByPrefix, createTestUser, fakeUuid } from './_test-helpers';

const PREFIX = 'dd888888';
const PERFORMER = fakeUuid(PREFIX, 'perf');
const USERS = [`${PREFIX}-a`, `${PREFIX}-b`];
const DATE = '2030-01-01';

const open = (userId: string) =>
  predictedSetlistCached({
    performerId: PERFORMER,
    targetDate: DATE,
    snapshotContext: { userId, showId: null },
  });
const rows = () =>
  db.select().from(predictionSnapshots).where(eq(predictionSnapshots.performerId, PERFORMER));

async function clean() {
  await db.delete(performers).where(eq(performers.id, PERFORMER));
  await cleanupByPrefix(PREFIX);
}

describe('prediction snapshots', () => {
  before(async () => {
    await clean();
    for (const u of USERS) await createTestUser(u);
    await db.insert(performers).values({ id: PERFORMER, name: `${PREFIX} band` });
  });
  after(clean);

  it('opening the same prediction again adds no row; another user does', async () => {
    for (let i = 0; i < 3; i++) await open(USERS[0]!);
    assert.equal((await rows()).length, 1);
    await open(USERS[1]!);
    assert.equal((await rows()).length, 2);
  });

  it('files a payload served from an older corpus under that older version', async () => {
    await db
      .update(predictionCache)
      .set({ corpusSignature: 'older-corpus' })
      .where(eq(predictionCache.performerId, PERFORMER));
    await open(USERS[0]!);
    const mine = (await rows()).filter((r) => r.servedToUserId === USERS[0]);
    assert.equal(mine.length, 2);
    assert.ok(mine.some((r) => r.corpusSignature === 'older-corpus'));
  });
});
