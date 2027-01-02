/**
 * Reminders for ticket sales, from picking one to what reaches a phone. Apple
 * is a function.
 */
import { after, afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq, like, sql } from 'drizzle-orm';
import type { TRPCError } from '@trpc/server';
import {
  announcements, db, performances, performanceSales, pushDevices, pushNotifications, saleReminders, showAnnouncementLinks, showPasses, shows, userPreferences,
} from '@showbook/db';
import { PlanRequiredError } from '../daily-limit';
import { recordPerformance } from '../performances';
import { recordSales, type SaleInput } from '../performance-sales';
import type { PushMessage, PushResult } from '../push/apns';
import { deliverDuePushes } from '../push/deliver';
import { queueDueSaleReminders, salesCard, salesOfShow, setSaleReminder } from '../sale-reminders';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'b05b0002';
const VENUE = fakeUuid(PREFIX, 'venue');
const NOW = new Date('2031-05-01T12:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const DAY = 24 * 60;
const KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const saved = { ...process.env };

const sale = (name: string | null, startsAt: Date | null, more: Partial<SaleInput> = {}): SaleInput => ({
  kind: name ? 'presale' : 'public', name, startsAt, endsAt: null, url: null, ...more,
});

async function cleanup() {
  await db.delete(shows).where(like(shows.userId, `${PREFIX}%`));
  await db.delete(performances).where(eq(performances.source, PREFIX));
  await cleanupByPrefix(PREFIX);
}

/** An account with a phone, watching the 8 PM of a run it saved from Discover. */
async function setUp(name: string, sales: SaleInput[], { date = '2031-08-10' as string | undefined } = {}) {
  Object.assign(process.env, { APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', APNS_PRIVATE_KEY: KEY });
  const userId = `${PREFIX}-${name}`;
  const showId = fakeUuid(PREFIX, `show-${name}`);
  const announcementId = fakeUuid(PREFIX, `ann-${name}`);
  await createTestUser(userId);
  await db.insert(announcements).values({
    id: announcementId, venueId: VENUE, kind: 'concert', headliner: name, showDate: '2031-08-10', onSaleStatus: 'announced', source: 'ticketmaster',
  });
  await createTestShow({ id: showId, userId, venueId: VENUE, state: 'watching', date });
  await db.insert(showAnnouncementLinks).values({ showId, announcementId });
  const night = (id = 'main', localDate = '2031-08-10', localTime = '20:00:00') =>
    recordPerformance(db, {
      source: PREFIX, sourceId: `${name}-${id}`, venueId: VENUE, announcementId, localDate, localTime,
      timeZone: 'America/Los_Angeles', ticketUrl: `https://tickets.example/${name}/${id}`,
    });
  const list = (performanceId: string, listed: SaleInput[]) => db.transaction((tx) => recordSales(tx, performanceId, listed, NOW));
  const performance = await night();
  await list(performance.id, sales);
  await callerFor(userId).push.register({ installationId: fakeUuid(PREFIX, `phone-${name}`), token: fakeUuid(PREFIX, name).replaceAll('-', '').repeat(2), sandbox: false });
  const sent: PushMessage[] = [];
  const answers: PushResult[] = [];
  return {
    userId, showId, announcementId, performance, night, list, sent, answers,
    sales: (now = NOW) => salesOfShow(db, userId, showId, now),
    remind: async (which: string | null, on = true) => {
      const found = (await salesOfShow(db, userId, showId, NOW)).find((s) => s.name === which)!;
      await setSaleReminder(db, userId, { showId, saleId: found.id, on }, NOW);
    },
    /** What the every-minute job does. */
    minute: async (now: Date) => {
      const only = { userIds: [userId] };
      await queueDueSaleReminders(db, now, only);
      await deliverDuePushes(db, async (message) => (sent.push(message), answers.shift() ?? { kind: 'accepted' }), () => now, only);
      return sent.length;
    },
  };
}

before(async () => {
  await cleanup();
  await createTestVenue({ id: VENUE, name: `${PREFIX} Hall`, city: 'Oakland' });
});
after(cleanup);
afterEach(() => {
  mock.restoreAll();
  process.env = { ...saved };
});

describe('the sales of a saved show', () => {
  it('lists each once, with its state and official page', async () => {
    const t = await setUp('list', [
      sale('Fan presale', at(-60), { endsAt: at(-10) }),
      sale('Venue presale', at(-5), { url: 'https://presale.example/' }),
      sale(null, at(DAY)),
      sale('Later presale', null),
    ]);
    const vip = await t.night('vip');
    await t.list(vip.id, [sale(null, at(DAY))]);
    const otherNight = await t.night('other', '2031-08-11');
    await t.list(otherNight.id, [sale(null, at(2 * DAY))]);
    assert.deepEqual(
      (await t.sales()).map((s) => [s.name, s.state, s.url]),
      [
        ['Fan presale', 'ended', 'https://tickets.example/list/main'],
        ['Venue presale', 'open', 'https://presale.example/'],
        [null, 'upcoming', (await t.sales())[2]!.url],
        ['Later presale', 'unknown', 'https://tickets.example/list/main'],
      ],
    );
  });

  it('tells a matinee from the evening, and follows the performance that was picked', async () => {
    const t = await setUp('matinee', [sale(null, at(DAY))]);
    const matinee = await t.night('matinee', '2031-08-10', '14:00:00');
    await t.list(matinee.id, [sale(null, at(DAY))]);
    assert.deepEqual((await t.sales()).map((s) => s.localTime).sort(), ['14:00:00', '20:00:00']);
    await db.update(shows).set({ performanceId: matinee.id }).where(eq(shows.id, t.showId));
    assert.deepEqual((await t.sales()).map((s) => s.localTime), ['14:00:00']);
  });

  it('has none for a run without a chosen night', async () => {
    const t = await setUp('undated', [sale(null, at(DAY))]);
    await db.update(shows).set({ date: null }).where(eq(shows.id, t.showId));
    assert.deepEqual(await t.sales(), []);
  });
});

describe('a reminder', () => {
  it('goes out once, in the hour before, and names nothing', async () => {
    const t = await setUp('once', [sale('Fan presale', at(DAY)), sale(null, at(2 * DAY))]);
    await t.remind('Fan presale');
    await t.remind('Fan presale');
    assert.equal(await t.minute(at(DAY - 61)), 0);
    await Promise.all([t.minute(at(DAY - 60)), t.minute(at(DAY - 60))]);
    await t.minute(at(DAY - 30));
    await t.minute(at(DAY + 1));
    await t.minute(at(2 * DAY - 30));
    assert.equal(t.sent.length, 1, 'and not for the sale nobody picked');
    assert.deepEqual(t.sent[0]!.payload, {
      aps: { alert: { title: 'Tickets go on sale soon', body: 'For a show you’re watching. Open Showbook for the details.' }, sound: 'default' },
      url: `/show/${t.showId}`,
    });
    assert.deepEqual(t.sent[0]!.expiresAt, at(DAY));
  });

  it('waits while its sale has no believable time, and goes out once when it has one again', async () => {
    const late = new Date('2031-08-11T07:01:00Z');
    const real = new Date('2031-08-11T02:00:00Z');
    const t = await setUp('midnight', [sale(null, late)]);
    await t.remind(null);
    const migration = readFileSync(new URL('../../../db/drizzle/0102_sale_dates_by_venue_clock.sql', import.meta.url), 'utf8');
    for (const statement of migration.split('--> statement-breakpoint')) await db.execute(sql.raw(statement));
    assert.deepEqual((await t.sales()).map((s) => [s.state, s.startsAt]), [['unknown', null]]);
    assert.equal(await t.minute(new Date(late.getTime() - 30 * 60_000)), 0);
    await t.list(t.performance.id, [sale(null, real)]);
    for (const minutes of [30, 20, 10]) await t.minute(new Date(real.getTime() - minutes * 60_000));
    assert.equal(t.sent.length, 1);
    assert.equal((await db.select().from(shows).where(eq(shows.id, t.showId)))[0]!.state, 'watching');
  });

  it('is one for two sales that open together', async () => {
    const t = await setUp('together', [sale('Fan presale', at(DAY)), sale('Venue presale', at(DAY))]);
    await t.remind('Fan presale');
    await t.remind('Venue presale');
    assert.equal(await t.minute(at(DAY - 10)), 1);
  });

  it('follows a sale that moves, also one that had no time', async () => {
    const t = await setUp('moves', [sale('Fan presale', null)]);
    await t.remind('Fan presale');
    await t.list(t.performance.id, [sale('Fan presale', at(DAY))]);
    await t.list(t.performance.id, [sale('Fan presale', at(3 * DAY))]);
    assert.equal(await t.minute(at(DAY - 10)), 0);
    assert.equal(await t.minute(at(3 * DAY - 10)), 1);
    // Put off after it was announced: that is news again.
    await t.list(t.performance.id, [sale('Fan presale', at(4 * DAY))]);
    assert.equal(await t.minute(at(4 * DAY - 10)), 2);
  });

  const nothing: [string, (t: Awaited<ReturnType<typeof setUp>>) => Promise<unknown>][] = [
    ['it is turned off', (t) => t.remind('Fan presale', false)],
    ['the tickets are bought', (t) => db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, t.showId))],
    ['another night is picked', (t) => db.update(shows).set({ date: '2031-08-11' }).where(eq(shows.id, t.showId))],
    ['the show is deleted', (t) => db.delete(shows).where(eq(shows.id, t.showId))],
    ['the sale is taken down', (t) => t.list(t.performance.id, [])],
    ['the show is cancelled', (t) =>
      recordPerformance(db, { source: PREFIX, sourceId: t.performance.sourceId, venueId: VENUE, localDate: '2031-08-10', status: 'cancelled' })],
  ];
  for (const [i, [what, change]] of nothing.entries()) {
    it(`isn't sent when ${what}`, async () => {
      const t = await setUp(`not-${i}`, [sale('Fan presale', at(DAY))]);
      await t.remind('Fan presale');
      await change(t);
      assert.equal(await t.minute(at(DAY - 10)), 0);
      assert.equal((await db.select().from(pushNotifications).where(eq(pushNotifications.userId, t.userId))).length, 0);
    });
  }

  it('follows a night that the ingest joined into a run', async () => {
    const t = await setUp('joined', [sale('Fan presale', at(DAY))]);
    await t.remind('Fan presale');
    const run = fakeUuid(PREFIX, 'ann-run');
    await db.update(announcements).set({ sourceEventId: 'joined-main' }).where(eq(announcements.id, t.announcementId));
    await db.insert(announcements).values({
      id: run, venueId: VENUE, kind: 'concert', headliner: 'joined', showDate: '2031-08-09', onSaleStatus: 'announced',
      source: 'ticketmaster', sourceEventId: 'joined-first', extraSourceEventIds: ['joined-main'],
    });
    await db.update(performances).set({ announcementId: run }).where(eq(performances.id, t.performance.id));
    assert.deepEqual((await t.sales()).map((s) => s.reminder), [true]);
    assert.equal(await t.minute(at(DAY - 10)), 1);
  });

  for (const [what, change] of [
    ['moved', (t) => t.list(t.performance.id, [sale('Fan presale', at(2 * DAY))])],
    ['taken down', (t) => t.list(t.performance.id, [])],
    ['turned off', (t) => t.remind('Fan presale', false)],
  ] as [string, (t: Awaited<ReturnType<typeof setUp>>) => Promise<unknown>][]) {
    it(`isn't tried again once it is ${what}`, async () => {
      const t = await setUp(`retry-${what.replace(' ', '')}`, [sale('Fan presale', at(DAY))]);
      await t.remind('Fan presale');
      t.answers.push({ kind: 'retry', reason: 'down' });
      assert.equal(await t.minute(at(DAY - 30)), 1);
      await change(t);
      assert.equal(await t.minute(at(DAY - 20)), 1);
      const [row] = await db.select().from(pushNotifications).where(eq(pushNotifications.userId, t.userId));
      assert.equal(row!.reason, 'superseded');
    });
  }

  it('still reaches a phone or a setting that comes during the hour, and is queued once', async () => {
    const t = await setUp('late', [sale('Fan presale', at(DAY))]);
    await t.remind('Fan presale');
    const phone = (token: string | null) => db.update(pushDevices).set({ token }).where(eq(pushDevices.userId, t.userId));
    const token = (await db.select().from(pushDevices).where(eq(pushDevices.userId, t.userId)))[0]!.token;
    const wants = (pushNotifications: boolean) => db.insert(userPreferences).values({ userId: t.userId, pushNotifications })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { pushNotifications } });
    await phone(null);
    assert.equal(await t.minute(at(DAY - 50)), 0);
    await phone(token);
    await wants(false);
    assert.equal(await t.minute(at(DAY - 40)), 0);
    await wants(true);
    assert.equal(await t.minute(at(DAY - 30)), 1);
    const queries = mock.method(db, 'insert');
    assert.equal(await queueDueSaleReminders(db, at(DAY - 20), { userIds: [t.userId] }), 0);
    assert.equal(queries.mock.callCount(), 0, 'not even tried again');
  });

  it('is part of the plan that covers the show', async () => {
    const t = await setUp('plan', [sale('Fan presale', at(DAY))]);
    const saleId = (await t.sales())[0]!.id;
    await t.remind('Fan presale');
    Object.assign(process.env, { BILLING_MODE: 'test', ACCESS_POLICY: 'enforce' });
    const on = () => setSaleReminder(db, t.userId, { showId: t.showId, saleId, on: true }, NOW);
    await assert.rejects(on(), (err: TRPCError) => err.code === 'FORBIDDEN' && err.cause instanceof PlanRequiredError);
    assert.equal(await t.minute(at(DAY - 50)), 0);

    const other = fakeUuid(PREFIX, 'show-plan-other');
    await createTestShow({ id: other, userId: t.userId, venueId: VENUE, state: 'watching', date: '2031-09-10' });
    await db.insert(showPasses).values({ userId: t.userId, showId: other, claimedAt: NOW });
    await assert.rejects(on(), { code: 'FORBIDDEN' });
    await db.update(showPasses).set({ showId: t.showId }).where(eq(showPasses.userId, t.userId));
    await on();
    assert.equal(await t.minute(at(DAY - 40)), 1);

    await db.delete(showPasses).where(eq(showPasses.userId, t.userId));
    await t.remind('Fan presale', false);
    assert.equal((await t.sales())[0]!.reminder, false);
  });

  it("can't be set for somebody else's show, an open sale, a sale of another show or a bought ticket", async () => {
    const t = await setUp('mine', [sale('Open', at(-5)), sale('Fan presale', at(DAY))]);
    const other = await setUp('theirs', [sale('Fan presale', at(DAY))]);
    const [open, next] = await t.sales();
    const [theirs] = await other.sales();
    const set = (userId: string, showId: string, saleId: string) => setSaleReminder(db, userId, { showId, saleId, on: true }, NOW);
    await assert.rejects(set(other.userId, t.showId, next!.id), { code: 'NOT_FOUND' });
    await assert.rejects(setSaleReminder(db, other.userId, { showId: t.showId, saleId: next!.id, on: false }, NOW), { code: 'NOT_FOUND' });
    await assert.rejects(set(t.userId, t.showId, open!.id), { code: 'BAD_REQUEST' });
    await assert.rejects(set(t.userId, t.showId, theirs!.id), { code: 'NOT_FOUND' });
    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, t.showId));
    await assert.rejects(set(t.userId, t.showId, next!.id), { code: 'BAD_REQUEST' });
    assert.equal((await db.select().from(saleReminders).where(eq(saleReminders.showId, t.showId))).length, 0);
  });

  it('shows on the sale, also when a VIP package shares it', async () => {
    const t = await setUp('shown', [sale(null, at(DAY))]);
    await t.remind(null);
    const vip = await t.night('vip');
    await t.list(vip.id, [sale(null, at(DAY))]);
    const [only, ...others] = await t.sales();
    assert.equal(others.length, 0);
    assert.equal(only!.reminder, true);
    // Both can have one, from when they opened at different times.
    for (const { id } of await db.select({ id: performanceSales.id }).from(performanceSales).where(eq(performanceSales.performanceId, vip.id))) {
      await db.insert(saleReminders).values({ showId: t.showId, saleId: id });
    }
    await t.remind(null, false);
    assert.equal((await t.sales())[0]!.reminder, false);
  });
});

describe('when it goes out', () => {
  const set = async (t: Awaited<ReturnType<typeof setUp>>, minutesBefore: 15 | 60 | 1440, now = NOW) =>
    setSaleReminder(db, t.userId, { showId: t.showId, saleId: (await t.sales())[0]!.id, on: true, minutesBefore }, now);
  const prefs = (userId: string, values: Partial<typeof userPreferences.$inferInsert>) =>
    db.insert(userPreferences).values({ userId, ...values }).onConflictDoUpdate({ target: userPreferences.userId, set: values });

  it('is the time they chose, and a new choice after it went out counts', async () => {
    const t = await setUp('offsets', [sale(null, at(3 * DAY))]);
    await set(t, 1440);
    assert.equal((await t.sales())[0]!.minutesBefore, 1440);
    assert.equal(await t.minute(at(2 * DAY - 1)), 0);
    assert.equal(await t.minute(at(2 * DAY)), 1);
    await set(t, 1440, at(2 * DAY + 1));
    assert.equal(await t.minute(at(2 * DAY + 2)), 1, 'saving the same again sends nothing');
    await set(t, 15, at(2 * DAY + 5));
    assert.equal(await t.minute(at(3 * DAY - 16)), 1);
    assert.equal(await t.minute(at(3 * DAY - 15)), 2);
    await assert.rejects(set(t, 60, at(3 * DAY - 30)), { code: 'BAD_REQUEST' });
  });

  it('waits for the end of quiet hours when the sale opens later than that', async () => {
    // 8:30 AM in Oakland, with quiet hours until 8.
    const opens = new Date('2031-05-03T15:30:00Z');
    const t = await setUp('quiet', [sale(null, opens)]);
    await prefs(t.userId, { timeZone: 'America/Los_Angeles' });
    await set(t, 60);
    assert.equal(await t.minute(new Date('2031-05-03T14:59:00Z')), 0);
    assert.equal(await t.minute(new Date('2031-05-03T15:00:00Z')), 1);
    assert.match(JSON.stringify(t.sent[0]!.payload), /"sound":"default"/);
  });

  it('comes the evening before when the sale opens in quiet hours, or silently when asked for at night', async () => {
    const opens = new Date('2031-05-03T13:00:00Z'); // 6 AM
    const early = await setUp('evening', [sale(null, opens)]);
    await prefs(early.userId, { timeZone: 'America/Los_Angeles' });
    await set(early, 60);
    assert.equal(await early.minute(new Date('2031-05-03T04:54:00Z')), 0);
    assert.equal(await early.minute(new Date('2031-05-03T04:55:00Z')), 1);

    const late = await setUp('night', [sale(null, opens)]);
    await prefs(late.userId, { timeZone: 'America/Los_Angeles' });
    await set(late, 60, new Date('2031-05-03T06:00:00Z'));
    assert.equal(await late.minute(new Date('2031-05-03T11:59:00Z')), 0);
    assert.equal(await late.minute(new Date('2031-05-03T12:00:00Z')), 1);
    assert.deepEqual((late.sent[0]!.payload as { aps: unknown }).aps, {
      alert: { title: 'Tickets go on sale soon', body: 'For a show you’re watching. Open Showbook for the details.' },
      'interruption-level': 'passive',
    });
  });

  it('has its own time for each of two sales that open together', async () => {
    const t = await setUp('two-times', [sale('Fan presale', at(2 * DAY)), sale('Venue presale', at(2 * DAY))]);
    for (const [i, minutesBefore] of [1440, 15].entries()) {
      await setSaleReminder(db, t.userId, { showId: t.showId, saleId: (await t.sales())[i]!.id, on: true, minutesBefore: minutesBefore as 15 }, NOW);
    }
    assert.equal(await t.minute(at(DAY)), 1);
    assert.equal(await t.minute(at(2 * DAY - 16)), 1);
    assert.equal(await t.minute(at(2 * DAY - 15)), 2);
  });

  it('waits for the morning when a sale moves closer overnight', async () => {
    const t = await setUp('overnight', [sale(null, at(9 * DAY))]);
    await prefs(t.userId, { timeZone: 'America/Los_Angeles' });
    await set(t, 1440);
    // Learned at 2:10 AM: it opens at 10 AM the same day.
    const night = new Date('2031-05-03T09:10:00Z');
    await db.transaction((tx) => recordSales(tx, t.performance.id, [sale(null, new Date('2031-05-03T17:00:00Z'))], night));
    assert.equal(await t.minute(night), 0);
    assert.equal(await t.minute(new Date('2031-05-03T14:59:00Z')), 0);
    assert.equal(await t.minute(new Date('2031-05-03T15:00:00Z')), 1);
    assert.match(JSON.stringify(t.sent[0]!.payload), /"sound"/);
  });

  it("isn't sent for a muted show, and comes back with the sound on", async () => {
    const t = await setUp('muted', [sale(null, at(DAY))]);
    await set(t, 60);
    await db.update(shows).set({ alertsMuted: true }).where(eq(shows.id, t.showId));
    assert.equal(await t.minute(at(DAY - 50)), 0);
    await db.update(shows).set({ alertsMuted: false }).where(eq(shows.id, t.showId));
    assert.equal(await t.minute(at(DAY - 40)), 1);
  });
});

describe('the sale card', () => {
  const card = (t: Awaited<ReturnType<typeof setUp>>, now = NOW) => salesCard(db, t.userId, t.showId, now);

  it('leads with what opens next, says what it was moved from and when we last looked', async () => {
    const t = await setUp('card', [sale('Fan presale', at(-60)), sale('SFJAZZ Members presale', at(DAY)), sale(null, at(3 * DAY))]);
    await db.insert(userPreferences).values({ userId: t.userId, presalePrograms: ['sfjazz members'] })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { presalePrograms: ['sfjazz members'] } });
    await t.list(t.performance.id, [sale('Fan presale', at(-60)), sale('SFJAZZ Members presale', at(2 * DAY)), sale(null, at(3 * DAY))]);
    await db.update(performances).set({ lastSeenAt: at(-60) }).where(eq(performances.id, t.performance.id));
    const seen = await card(t);
    assert.equal(seen.pushOn, true);
    await db.update(userPreferences).set({ pushNotifications: false }).where(eq(userPreferences.userId, t.userId));
    assert.equal((await card(t)).pushOn, false);
    const next = seen.sales.find((s) => s.id === seen.nextId)!;
    assert.deepEqual(
      [next.name, next.startsAt, next.movedFrom, next.ownProgram],
      ['SFJAZZ Members presale', at(2 * DAY), at(DAY), true],
    );
    assert.deepEqual(
      [seen.checkedAt, seen.delayed, seen.offSale, seen.canRemind, seen.hasPhone, seen.officialUrl],
      [at(-60), false, false, true, true, 'https://tickets.example/card/main'],
    );
    const later = await card(t, at(47 * 60 + 1));
    assert.equal(later.delayed, true);
    assert.equal(later.sales.length, 3, 'and what we knew stays');
  });

  it("doesn't call off sale sold out, and not while another sale is coming", async () => {
    const t = await setUp('offsale', [sale(null, at(-DAY))]);
    const status = (sourceStatus: string) => db.update(performances).set({ sourceStatus }).where(eq(performances.id, t.performance.id));
    await status('onsale');
    assert.equal((await card(t)).offSale, false);
    await status('offsale');
    assert.equal((await card(t)).offSale, true);
    await t.list(t.performance.id, [sale(null, at(-DAY)), sale('Late presale', at(DAY))]);
    assert.equal((await card(t)).offSale, false);
  });

  it("finds Ticketmaster's sale times for a night saved from the venue's own listing", async () => {
    const t = await setUp('venue-row', [sale(null, at(DAY))]);
    await db.update(performances).set({ source: 'ticketmaster', sourceId: `${PREFIX}-tm` }).where(eq(performances.id, t.performance.id));
    try {
      const own = (localTime: string) => t.night(`own-${localTime.slice(0, 2)}`, '2031-08-10', localTime);
      await db.update(shows).set({ performanceId: (await own('20:00:00')).id }).where(eq(shows.id, t.showId));
      assert.equal((await t.sales()).length, 1);
      await t.remind(null);
      assert.equal(await t.minute(at(DAY - 30)), 1);
      await t.minute(at(DAY - 29));
      assert.equal(t.sent.length, 1);
      await db.update(shows).set({ performanceId: (await own('14:00:00')).id }).where(eq(shows.id, t.showId));
      assert.deepEqual(await t.sales(), [], "the matinee has another ticket");
    } finally {
      await db.delete(performances).where(eq(performances.sourceId, `${PREFIX}-tm`));
    }
  });

  it("doesn't call it a move when a later presale takes over the name", async () => {
    const t = await setUp('same-name', [sale('Fan presale', at(-DAY))]);
    await t.list(t.performance.id, [sale('Fan presale', at(DAY))]);
    assert.deepEqual((await card(t)).sales.map((s) => [s.startsAt, s.movedFrom]), [[at(DAY), null]]);
  });

  it("isn't delayed by a VIP package that was taken down", async () => {
    const t = await setUp('old-vip', [sale(null, at(DAY))]);
    const vip = await t.night('vip');
    await db.update(performances).set({ lastSeenAt: at(-9 * DAY), sourceStatus: 'onsale' }).where(eq(performances.id, vip.id));
    await db.update(performances).set({ lastSeenAt: at(-60), sourceStatus: 'offsale' }).where(eq(performances.id, t.performance.id));
    await t.list(t.performance.id, []);
    const seen = await card(t);
    assert.deepEqual([seen.checkedAt, seen.delayed, seen.offSale], [at(-60), false, true]);
  });

  it('has nothing for a show whose listing is not known', async () => {
    const t = await setUp('unknown', [sale(null, at(DAY))]);
    await db.delete(showAnnouncementLinks).where(eq(showAnnouncementLinks.showId, t.showId));
    const seen = await card(t);
    assert.deepEqual([seen.sales, seen.nextId, seen.checkedAt, seen.delayed, seen.offSale], [[], null, null, false, false]);
  });
});

describe('the API', () => {
  it('shows nothing while the screens are off, and needs push for a reminder', async () => {
    const t = await setUp('api', [sale(null, new Date('2099-01-01T00:00:00Z'))]);
    const { sales } = callerFor(t.userId);
    assert.equal(await sales.forShow({ showId: t.showId }), null);
    process.env.SHOW_ALERTS = 'on';
    const saleId = (await sales.forShow({ showId: t.showId }))!.nextId!;
    await sales.setReminder({ showId: t.showId, saleId, on: true, minutesBefore: 15 });
    assert.equal((await sales.forShow({ showId: t.showId }))!.sales[0]!.minutesBefore, 15);
    delete process.env.APNS_KEY_ID;
    assert.equal((await sales.forShow({ showId: t.showId }))!.canRemind, false);
    await assert.rejects(sales.setReminder({ showId: t.showId, saleId, on: true }), { code: 'NOT_FOUND' });
    await sales.setReminder({ showId: t.showId, saleId, on: false });
    assert.equal((await sales.forShow({ showId: t.showId }))!.sales[0]!.reminder, false);
    await assert.rejects(callerFor(`${PREFIX}-card`).sales.forShow({ showId: t.showId }), { code: 'NOT_FOUND' });
  });
});
