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

  it('puts doors and entrance on the night, and takes them off with the email', async () => {
    const { userId, api, mail, save, open } = await setUp('evening');
    const showId = await save({ state: 'ticketed', kind: 'concert' });
    const detail = () => callerFor(userId).shows.detail({ showId });
    await callerFor(userId).shows.setPlan({ showId, doors: '18:00', ends: '22:30', entrance: null, entryNotes: 'Meet at the bar' });
    const id = await mail({ ...INFO, instructions: ['Clear bags only.', 'Curfew is 11 PM.'] });
    // The doors somebody typed are theirs, so the email's are a question.
    assert.equal((await open(id)).current.doors, '18:00');
    await assert.rejects(api.saveNews({ id, showId }), { code: 'CONFLICT' });
    await api.saveNews({ id, showId, doors: '18:15' });
    let now = await detail();
    assert.deepEqual([now.clock?.doors, now.plan?.entrance, now.plan?.ends, now.plan?.entryNotes], ['18:15', 'south lobby', '22:30', 'Meet at the bar']);
    assert.deepEqual([now.venueInfo.curfew, now.venueInfo.rules?.text, now.news.map((n) => n.id)], ['23:00', 'Clear bags only', [id]]);
    assert.equal(now.plan?.updatedAt, new Date(now.news[0]!.savedAt!).toISOString());

    await api.dropNews({ id });
    now = await detail();
    // Back to the doors typed before it came.
    assert.deepEqual([now.clock?.doors, now.plan?.entrance, now.plan?.ends, now.plan?.entryNotes], ['18:00', null, '22:30', 'Meet at the bar']);
    assert.deepEqual([now.news, now.venueInfo.rules], [[], null]);

    // Edited since: what the person wrote stays when the email goes.
    const again = await mail({ ...INFO, doors: '18:00' });
    await api.saveNews({ id: again, showId });
    await callerFor(userId).shows.setPlan({ showId, doors: '18:20', ends: null, entrance: 'North door', entryNotes: null, was: {} });
    await api.dropNews({ id: again });
    assert.deepEqual([(await detail()).plan?.doors, (await detail()).plan?.entrance], ['18:20', 'North door']);
  });

  it('can be saved twice, and still takes back what it gave', async () => {
    const { userId, api, mail, save, open } = await setUp('twice');
    const showId = await save({ state: 'ticketed' });
    const plan = async () => {
      const { plan: now, news } = await callerFor(userId).shows.detail({ showId });
      return [now?.doors, now?.entrance, news[0] && now?.updatedAt === new Date(news[0].savedAt!).toISOString()];
    };
    await callerFor(userId).shows.setPlan({ showId, doors: '18:00', ends: null, entrance: null, entryNotes: null });
    const id = await mail(INFO);
    await api.saveNews({ id, showId, doors: '18:15' });
    const once = await plan();
    assert.deepEqual(once, ['18:15', 'south lobby', true]);
    // The first answer was lost, or it is open on a second device.
    await api.saveNews({ id, showId, doors: '18:15' });
    await api.saveNews({ id, showId });
    assert.deepEqual(await plan(), once);
    await api.saveNews({ id, showId, doors: '18:10', entrance: 'East door' });
    assert.deepEqual(await plan(), ['18:10', 'East door', true]);
    await api.dropNews({ id });
    assert.deepEqual((await plan()).slice(0, 2), ['18:00', null]);

    // Saved, then the plan is edited: saving again keeps the edit, and a second look asks nothing.
    const later = await mail({ ...INFO, doors: '18:00' });
    await api.saveNews({ id: later, showId });
    await callerFor(userId).shows.setPlan({ showId, doors: '18:20', ends: null, entrance: 'North door', entryNotes: null, was: {} });
    await api.saveNews({ id: later, showId });
    assert.equal((await open(later)).saved, true);
    assert.deepEqual((await plan()).slice(0, 2), ['18:20', 'North door']);
  });

  it('takes one email off while the next goes on', async () => {
    const { api, mail, save } = await setUp('swap');
    const showId = await save({ state: 'ticketed' });
    for (let round = 0; round < 5; round++) {
      const old = await mail({ ...INFO, doors: '18:00' });
      await api.saveNews({ id: old, showId });
      const next = await mail({ ...INFO, doors: '18:30', instructions: [`Round ${round}.`] });
      await Promise.all([api.dropNews({ id: old }), api.saveNews({ id: next, showId, doors: '18:30' })]);
      assert.deepEqual((await api.newsOfShow({ showId })).map((n) => n.id), [next]);
      await api.dropNews({ id: next });
    }
  });

  it('leaves what somebody typed alone when the email only has rules', async () => {
    const { userId, api, mail, save } = await setUp('rules');
    const showId = await save({ state: 'ticketed', kind: 'concert' });
    const detail = () => callerFor(userId).shows.detail({ showId });
    await callerFor(userId).shows.setPlan({ showId, doors: '18:00', ends: null, entrance: 'South door', entryNotes: null });
    const typed = (await detail()).plan;
    const bags = await mail({ ...INFO, doors: null, entrance: null });
    await api.saveNews({ id: bags, showId });
    let now = await detail();
    assert.deepEqual(now.plan, typed, 'still says who wrote it, and when');
    assert.deepEqual([now.venueInfo.rules?.text, now.news[0]?.gave], ['Clear bags only', { doors: false, entrance: false }]);

    // The next one names an entrance, and a last one nothing new: taking it off goes back to what was typed.
    const gate = await mail({ ...INFO, doors: null, entrance: 'North gate' });
    await api.saveNews({ id: gate, showId, entrance: 'North gate' });
    const last = await mail({ ...INFO, doors: null, entrance: null, instructions: ['No glass.'] });
    await api.saveNews({ id: last, showId });
    now = await detail();
    assert.deepEqual([now.plan?.doors, now.plan?.entrance, now.news.map((n) => n.gave)], ['18:00', 'North gate', [{ doors: false, entrance: true }]]);
    assert.ok(!JSON.stringify(now.news).includes('South door'));
    await api.dropNews({ id: last });
    now = await detail();
    assert.deepEqual([now.plan?.doors, now.plan?.entrance], ['18:00', 'South door']);
  });

  it('drops an email’s rules and curfew when the show gets another night', async () => {
    const { userId, api, mail, save } = await setUp('moved');
    const showId = await save({ state: 'ticketed', kind: 'concert' });
    const id = await mail({ ...INFO, instructions: ['Clear bags only.', 'Curfew is 11 PM.'] });
    await api.saveNews({ id, showId });
    await db.update(shows).set({ date: '2031-06-20' }).where(eq(shows.id, showId));
    const now = await callerFor(userId).shows.detail({ showId });
    assert.deepEqual([now.news.map((n) => [n.id, n.otherNight]), now.venueInfo.curfew, now.venueInfo.rules], [[[id, true]], null, null]);
  });

  it('asks for weather about one’s own outdoor show only', async () => {
    const mine = await setUp('sky');
    const other = await setUp('cloud');
    const showId = await mine.save({ state: 'ticketed' });
    assert.equal(await callerFor(mine.userId).shows.forecast({ showId }), null);
    await assert.rejects(callerFor(other.userId).shows.forecast({ showId }), { code: 'NOT_FOUND' });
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
