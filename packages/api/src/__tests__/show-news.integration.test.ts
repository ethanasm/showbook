/**
 * News from a forwarded email on a saved show: which show it is asked about,
 * what is kept, and that the presale code stays with its owner. Acceptance
 * case 02B.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like } from 'drizzle-orm';
import { db, emailImports, showChanges, shows, users, type EmailUpdate } from '@showbook/db';
import { pruneNews, saleEnded } from '../show-news';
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

  it('keeps each sale with its own code', async () => {
    const { api, mail, save } = await setUp('sales');
    const showId = await save();
    const put = async (sale: Partial<Sale>) => {
      const id = await mail({ ...SALE, ...sale });
      await api.saveNews({ id, showId });
      return id;
    };
    const kept = async () => (await api.newsOfShow({ showId })).map((n) => n.id).sort();
    const artist = await put({});
    const general = await put({ program: null, code: null, opens: { date: '2031-01-18', time: '10:00', zone: 'PT' } });
    // The same sale, in a reminder that leaves the code out, and then with a later end.
    const reminder = await put({ code: null });
    assert.deepEqual(await kept(), [artist, general, reminder].sort());
    const longer = await put({ program: 'artist presale', closes: { date: '2031-01-18', time: '18:00', zone: 'PT' } });
    assert.deepEqual(await kept(), [general, longer].sort());
    assert.deepEqual(await api.revealCode({ id: longer }), { code: 'WiLCO27' });
    // Two programs nobody named, on the same day.
    const one = await put({ program: null, code: 'FANS11' });
    const other = await put({ program: null, code: 'CARD22' });
    assert.deepEqual(await kept(), [general, longer, one, other].sort());
    assert.deepEqual(await api.revealCode({ id: one }), { code: 'FANS11' });
    // An unnamed presale on the day of the general sale isn't the general sale.
    const early = await put({ program: null, code: 'A1', opens: { date: '2031-01-18', time: '08:00', zone: 'PT' } });
    const late = await put({ program: null, code: null, opens: { date: '2031-01-18', time: '12:00', zone: 'PT' } });
    assert.deepEqual(await kept(), [general, longer, one, other, early, late].sort());
    const again = await put({ program: null, code: null, opens: { date: '2031-01-18', time: '12:00', zone: 'PT' } });
    assert.deepEqual(await kept(), [general, longer, one, other, early, again].sort());
  });

  it('cuts the code out of a link and a program', async () => {
    const { api, mail, save, open } = await setUp('hidden');
    const showId = await save();
    const id = await mail({ ...SALE, program: 'Presale wilco27', link: 'https://hall.test/p?promo=WILCO27&x=1' });
    await open(id);
    const answers = [await api.pending(), await open(id)];
    await api.saveNews({ id, showId });
    for (const answer of [...answers, await api.newsOfShow({ showId })]) assert.doesNotMatch(JSON.stringify(answer), /wilco27/i);
  });

  it('keeps one message when two are saved at once, and never decides the doors itself', async () => {
    const { api, mail, save, stored } = await setUp('race');
    const showId = await save();
    for (let i = 0; i < 4; i++) {
      const ids = [await mail({ ...INFO, doors: null, entrance: 'North door' }), await mail({ ...INFO, doors: null })];
      await Promise.all(ids.map((id) => api.saveNews({ id, showId })));
      assert.equal((await api.newsOfShow({ showId })).length, 1);
    }
    const rules = ['No re-entry after doors close at 9:00 PM.', 'VIP doors open at 5:30 PM.', 'Doors open at 6:30 PM and bags are checked.'];
    const first = await mail({ ...INFO, doors: '18:30', instructions: ['Doors open at 6:30 PM.', ...rules] });
    await api.saveNews({ id: first, showId });
    const second = await mail({ ...INFO, instructions: ['Doors open at 6:15 PM.', 'No umbrellas.'] });
    // A page that was opened before the first one was saved doesn't send an answer.
    await assert.rejects(api.saveNews({ id: second, showId }), { code: 'CONFLICT' });
    assert.equal((await stored(second)).status, 'update');
    await api.saveNews({ id: second, showId, doors: '18:15' });
    const [now] = await api.newsOfShow({ showId });
    assert.deepEqual(now?.update.kind === 'info' && [now.update.doors, now.update.instructions], [
      '18:15', ['Doors open at 6:15 PM.', 'No umbrellas.', ...rules, 'Clear bags only.'],
    ]);
    const moved = await mail({ ...ABOUT, kind: 'change', change: 'cancelled', new_date: null, new_time: null, new_venue: null, refund_by: null });
    await assert.rejects(api.saveNews({ id: moved, showId }), { code: 'CONFLICT' });
  });

  it('puts a change of plans on the show, once, where shows follow changes', async () => {
    const { userId, api, mail, save, open } = await setUp('change');
    const showId = await save({ state: 'ticketed', seat: 'K 7', notes: 'Bring Sam.' });
    const CHANGE = { ...ABOUT, kind: 'change' as const, new_date: null, new_time: null, new_venue: null, refund_by: null };
    const moved = await mail({ ...CHANGE, change: 'date', new_date: '2031-05-01' });
    assert.equal((await open(moved)).applies, false, 'switched off, it is only read');
    process.env.SCHEDULE_CHANGES = 'on';
    try {
      assert.equal((await open(await mail({ ...CHANGE, change: 'date' }))).applies, false, 'it does not say to when');
      assert.equal((await open(await mail(INFO))).applies, false);
      assert.equal((await open(moved)).applies, true);
      const both = await Promise.allSettled([api.saveNews({ id: moved, showId }), api.saveNews({ id: moved, showId })]);
      assert.ok(both.some((r) => r.status === 'fulfilled'));
      const [show] = await db.select().from(shows).where(eq(shows.id, showId));
      assert.deepEqual([show!.date, show!.state, show!.seat, show!.notes], ['2031-05-01', 'ticketed', 'K 7', 'Bring Sam.']);
      assert.equal((await db.select().from(showChanges).where(eq(showChanges.showId, showId))).length, 1);
      assert.equal((await api.news({ id: moved })).open, false);
      // News of the day it has left since.
      const late = await mail({ ...CHANGE, change: 'date', new_date: '2031-04-24' });
      await assert.rejects(api.saveNews({ id: late, showId }), { code: 'CONFLICT' });
      assert.equal((await db.select().from(shows).where(eq(shows.userId, userId)))[0]!.date, '2031-05-01');
    } finally {
      delete process.env.SCHEDULE_CHANGES;
    }
  });

  it('asks which show when the email names no day, and says when none is saved', async () => {
    const { mail, save, open } = await setUp('which');
    const id = await mail({ ...SALE, date: null });
    assert.equal((await open(id)).step, 'none');
    const [a, b] = [await save(), await save({ date: '2031-04-18' })];
    const news = await open(id);
    assert.deepEqual([news.step, news.choices.map((s) => s.id).sort()], ['which', [a, b].sort()]);
    assert.deepEqual([(await open(id, b)).step, (await open(id, b)).show?.id], ['save', b]);
    // One for another day of the same act is not about either.
    assert.equal((await open(await mail({ ...SALE, date: '2031-05-30' }))).step, 'none');
  });

  it('ends a sale by the zone in the email', () => {
    const closes = (zone: string | null) => ({ ...SALE, closes: { date: '2031-01-17', time: '22:00', zone } });
    // 10:30 PM in New York, 7:30 PM in San Francisco.
    const now = new Date('2031-01-18T03:30:00Z');
    const ended = (zone: string | null, venue: string | null) => saleEnded(closes(zone), venue, now);
    assert.deepEqual([ended(null, 'America/New_York'), ended('ET', null), ended('PT', 'America/New_York'), ended('Pacific Time', null)], [true, true, false, false]);
    assert.deepEqual([ended('GMT', 'America/New_York'), ended(null, null)], [false, false]);
  });

  it('says when a sale is over, and deletes its code', async () => {
    const { mail, save, open, stored } = await setUp('ended');
    await save();
    const over = await mail({ ...SALE, closes: { date: '2020-01-17', time: '18:00', zone: 'PT' } });
    const running = await mail(SALE);
    // Mailed long ago, for a sale that is still to come, and one with no day at all.
    await db.update(emailImports).set({ receivedAt: new Date(Date.now() - 200 * 86_400_000) }).where(eq(emailImports.id, running));
    const undated = await mail({ ...SALE, date: null, closes: null });
    await db.update(emailImports).set({ receivedAt: new Date(Date.now() - 200 * 86_400_000) }).where(eq(emailImports.id, undated));
    assert.equal((await open(over)).step, 'ended');
    assert.ok((await pruneNews(db)).codes >= 1);
    const code = async (id: string) => ((await stored(id)).update as Sale).code;
    assert.deepEqual([await code(over), await code(undated), await code(running)], [null, null, 'WiLCO27']);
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
