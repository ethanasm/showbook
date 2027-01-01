/**
 * Reminders for ticket sales, from picking one to what reaches a phone. Apple
 * is a function.
 */
import { after, afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import type { TRPCError } from '@trpc/server';
import {
  announcements, db, performances, performanceSales, pushDevices, pushNotifications, saleReminders, showAnnouncementLinks, showPasses, shows, userPreferences,
} from '@showbook/db';
import { PlanRequiredError } from '../daily-limit';
import { recordPerformance } from '../performances';
import { recordSales, type SaleInput } from '../performance-sales';
import type { PushMessage, PushResult } from '../push/apns';
import { deliverDuePushes } from '../push/deliver';
import { queueDueSaleReminders, salesOfShow, setSaleReminder } from '../sale-reminders';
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

describe('the API', () => {
  it('answers "not found" while push is off', async () => {
    const t = await setUp('api', [sale(null, new Date('2099-01-01T00:00:00Z'))]);
    const { sales } = callerFor(t.userId);
    const [listed] = await sales.forShow({ showId: t.showId });
    await sales.setReminder({ showId: t.showId, saleId: listed!.id, on: true });
    assert.equal((await sales.forShow({ showId: t.showId }))[0]!.reminder, true);
    delete process.env.APNS_KEY_ID;
    await assert.rejects(sales.forShow({ showId: t.showId }), { code: 'NOT_FOUND' });
    await assert.rejects(sales.setReminder({ showId: t.showId, saleId: listed!.id, on: false }), { code: 'NOT_FOUND' });
  });
});
