/**
 * News from a forwarded email on a saved show: which show it is asked about,
 * what is kept, and that the presale code stays with its owner. Acceptance
 * case 02B.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like } from 'drizzle-orm';
import { db, emailImports, shows, users, type EmailUpdate } from '@showbook/db';
import { pruneNews } from '../show-news';
import { callerFor, cleanupByPrefix, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'ef690001';
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NAME = `${PREFIX} Hall`;
const TITLE = `${PREFIX} Wilco`;
const DAY = '2031-04-17';

const ABOUT = {
  headliner: TITLE, production_name: null, venue_name: VENUE_NAME, venue_city: 'Oakland', date: DAY as string | null, time: null,
  link: 'https://hall.test/wilco', from: 'hall.test',
};
type Sale = Extract<EmailUpdate, { kind: 'sale' }>;
type Info = Extract<EmailUpdate, { kind: 'info' }>;
const SALE: Sale = {
  ...ABOUT, kind: 'sale', program: 'Artist Presale', code: 'WiLCO27',
  opens: { date: '2031-01-16', time: '10:00', zone: 'PT' }, closes: { date: '2031-01-17', time: '18:00', zone: 'PT' },
};
const INFO: Info = { ...ABOUT, kind: 'info', instructions: ['Clear bags only.'], doors: '18:15', entrance: 'south lobby' };

async function setUp(name: string) {
  const userId = `${PREFIX}-${name}`;
  await createTestUser(userId);
  const api = callerFor(userId).emailForwarding;
  const mail = async (update: EmailUpdate) => {
    const [row] = await db
      .insert(emailImports)
      .values({ userId, messageKey: `${name}-${Math.random()}`, status: 'update', update })
      .returning({ id: emailImports.id });
    return row!.id;
  };
  const save = async (more: Partial<typeof shows.$inferInsert> = {}) => {
    const [row] = await db
      .insert(shows)
      .values({ userId, venueId: VENUE, kind: 'theatre', state: 'watching', date: DAY, productionName: TITLE, ...more })
      .returning({ id: shows.id });
    return row!.id;
  };
  const open = async (id: string, showId?: string) => {
    const news = await api.news({ id, showId });
    assert.ok(news.open);
    return news;
  };
  const stored = async (id: string) => (await db.select().from(emailImports).where(eq(emailImports.id, id)))[0]!;
  return { userId, api, mail, save, open, stored };
}

const cleanup = async () => {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
  await cleanupByPrefix(PREFIX);
};

describe('news on a saved show', () => {
  before(async () => {
    await cleanup();
    await createTestVenue({ id: VENUE, name: VENUE_NAME, city: 'Oakland' });
  });
  after(cleanup);

  it('keeps a presale on the watched show, and its code out of every list', async () => {
    const { api, mail, save, open } = await setUp('sale');
    const showId = await save();
    const id = await mail(SALE);
    const listed = await api.pending();
    const news = await open(id);
    assert.deepEqual([news.step, news.show?.id, news.saved], ['save', showId, false]);
    assert.equal((await api.pendingCount()).count, 1);
    await api.saveNews({ id, showId });
    const kept = await api.newsOfShow({ showId });
    assert.equal(kept.length, 1);
    for (const answer of [listed, news, kept]) assert.ok(!JSON.stringify(answer).includes(SALE.code!));
    assert.deepEqual(kept.map(({ update }) => update.kind === 'sale' && [update.hasCode, update.closes?.time]), [[true, '18:00']]);
    assert.deepEqual(await api.revealCode({ id }), { code: 'WiLCO27' });
    assert.equal((await api.pendingCount()).count, 0);

    // A ticket makes it pointless, here and for mail that comes later.
    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, showId));
    assert.deepEqual(await api.newsOfShow({ showId }), []);
    const late = await mail(SALE);
    assert.equal((await open(late)).step, 'bought');
    await assert.rejects(api.saveNews({ id: late, showId }), { code: 'CONFLICT' });
  });

  it('gives a code to nobody else', async () => {
    const mine = await setUp('owner');
    const other = await setUp('other');
    const [id, showId] = [await mine.mail(SALE), await mine.save()];
    await mine.api.saveNews({ id, showId });
    await assert.rejects(other.api.revealCode({ id }), { code: 'NOT_FOUND' });
    await assert.rejects(other.api.news({ id }), { code: 'NOT_FOUND' });
    await assert.rejects(other.api.saveNews({ id, showId }), { code: 'NOT_FOUND' });
    assert.deepEqual(await other.api.newsOfShow({ showId }), []);
    assert.deepEqual(await other.api.dropNews({ id }), { dropped: false });
    // Nor can mail of one's own go on another person's show.
    const theirs = await other.mail(SALE);
    await assert.rejects(other.api.saveNews({ id: theirs, showId }), { code: 'CONFLICT' });
  });

  it('asks about doors against what was settled before, and touches nothing else', async () => {
    const { api, mail, save, open, stored } = await setUp('doors');
    const showId = await save({ state: 'ticketed', seat: 'F 12', pricePaid: '48.00', notes: 'Meet Maya.' });
    const before = await db.select().from(shows).where(eq(shows.id, showId));
    const first = await mail({ ...INFO, doors: '18:30', entrance: null });
    assert.deepEqual((await open(first)).current, { doors: null, entrance: null, instructions: [] });
    await api.saveNews({ id: first, showId });
    const second = await mail(INFO);
    assert.deepEqual((await open(second)).current, { doors: '18:30', entrance: null, instructions: ['Clear bags only.'] });
    // Kept at 6:30 by the person, who also corrected the entrance.
    await api.saveNews({ id: second, showId, doors: '18:30', entrance: ' North door ' });
    const kept = await api.newsOfShow({ showId });
    assert.deepEqual(
      kept.map(({ id, update }) => update.kind === 'info' && [id, update.doors, update.entrance, update.instructions]),
      [[second, '18:30', 'North door', ['Clear bags only.']]],
    );
    assert.deepEqual([(await stored(first)).status, (await stored(first)).update], ['dismissed', null]);
    await assert.rejects(api.saveNews({ id: second, showId, doors: '25:00' }), { code: 'BAD_REQUEST' });
    assert.deepEqual(await db.select().from(shows).where(eq(shows.id, showId)), before);
    // Skipping a third one leaves the plan as it is.
    const third = await mail({ ...INFO, doors: '20:00' });
    assert.deepEqual(await api.dropNews({ id: third }), { dropped: true });
    assert.equal((await stored(third)).update, null);
    assert.equal((await api.newsOfShow({ showId })).length, 1);
    assert.equal((await api.news({ id: third })).open, false);
    // One that only has a bag rule doesn't lose the doors.
    const bags = await mail({ ...INFO, doors: null, entrance: null, instructions: ['No umbrellas.'] });
    await api.saveNews({ id: bags, showId });
    const [now] = await api.newsOfShow({ showId });
    assert.deepEqual(
      now?.update.kind === 'info' && [now.update.doors, now.update.entrance, now.update.instructions],
      ['18:30', 'North door', ['No umbrellas.', 'Clear bags only.']],
    );
  });

  it('asks which show when the email names no day, and says when none is saved', async () => {
    const { mail, save, open } = await setUp('which');
    const id = await mail({ ...SALE, date: null });
    assert.equal((await open(id)).step, 'none');
    const [a, b] = [await save(), await save({ date: '2031-04-18' })];
    const news = await open(id);
    assert.deepEqual([news.step, news.choices.map((s) => s.id).sort()], ['which', [a, b].sort()]);
    assert.deepEqual([(await open(id, b)).step, (await open(id, b)).show?.id], ['save', b]);
  });

  it('says when a sale is over, and deletes its code', async () => {
    const { mail, save, open, stored } = await setUp('ended');
    await save();
    const over = await mail({ ...SALE, closes: { date: '2020-01-17', time: '18:00', zone: 'PT' } });
    const running = await mail(SALE);
    assert.equal((await open(over)).step, 'ended');
    assert.ok((await pruneNews(db)).codes >= 1);
    const code = async (id: string) => ((await stored(id)).update as Sale).code;
    assert.deepEqual([await code(over), await code(running)], [null, 'WiLCO27']);
  });

  it('forgets what was on a show that is deleted', async () => {
    const { api, mail, save, stored } = await setUp('orphan');
    const showId = await save();
    const id = await mail(SALE);
    await api.saveNews({ id, showId });
    await db.delete(shows).where(eq(shows.id, showId));
    await pruneNews(db);
    assert.deepEqual([(await stored(id)).status, (await stored(id)).update], ['dismissed', null]);
  });
});
