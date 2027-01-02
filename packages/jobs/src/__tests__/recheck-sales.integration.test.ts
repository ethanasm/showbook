/** The look at Ticketmaster right before a sale's reminder. Ticketmaster is a function. */
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, inArray } from 'drizzle-orm';
import { db, performances, pushDevices, performanceSales, saleReminders, shows, users, venues } from '@showbook/db';
import type { TMEvent } from '@showbook/api';
import { recheckSales } from '../recheck-sales';

const USER = 'b05c0001-recheck';
const NOW = new Date('2031-05-01T19:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
let venueId: string;

async function clean() {
  await db.delete(shows).where(eq(shows.userId, USER));
  await db.delete(users).where(eq(users.id, USER));
  await db.delete(venues).where(eq(venues.name, USER));
}

/** A watched night with a reminder for its public sale. */
async function watched(eventId: string, opens: Date, { seen = at(-600), minutesBefore = 60 } = {}) {
  const [performance] = await db.insert(performances).values({
    venueId, localDate: '2031-08-10', localTime: '20:00', timeZone: 'America/Los_Angeles',
    source: 'ticketmaster', sourceId: `${USER}-${eventId}`, lastSeenAt: seen,
  }).returning();
  const [sale] = await db.insert(performanceSales).values({
    performanceId: performance!.id, kind: 'public', startsAt: opens, firstSeenAt: seen, lastSeenAt: seen,
  }).returning();
  const [show] = await db.insert(shows).values({
    userId: USER, venueId, kind: 'concert', state: 'watching', date: '2031-08-10', performanceId: performance!.id,
  }).returning();
  await db.insert(saleReminders).values({ showId: show!.id, saleId: sale!.id, minutesBefore, createdAt: at(-6000) });
  return {
    sale: async () => (await db.select().from(performanceSales).where(eq(performanceSales.id, sale!.id)))[0]!,
    performanceId: performance!.id,
  };
}

const event = (id: string, opens: Date): TMEvent => ({
  id, name: 'Show', dates: { start: { localDate: '2031-08-10', localTime: '20:00:00' }, timezone: 'America/Los_Angeles', status: { code: 'onsale' } },
  sales: { public: { startDateTime: opens.toISOString() } },
}) as unknown as TMEvent;

before(async () => {
  await clean();
  await db.insert(users).values({ id: USER, email: `${USER}@example.test` });
  await db.insert(pushDevices).values({ userId: USER, installationId: randomUUID(), token: USER });
  [{ id: venueId }] = await db.insert(venues).values({ name: USER, city: 'Oakland', country: 'US' }).returning({ id: venues.id }) as [{ id: string }];
});
after(clean);

describe('sales somebody is about to be reminded of', () => {
  const run = async (answer: (id: string) => TMEvent | null, now = NOW) => {
    const asked: string[] = [];
    await recheckSales(now, async (id) => (asked.push(id.replace(`${USER}-`, '')), answer(id)), { userIds: [USER] });
    return asked;
  };

  it('are asked about again when they are close and not read lately', async () => {
    const soon = await watched('soon', at(50));
    await watched('day', at(1440 + 10), { minutesBefore: 1440 });
    await watched('far', at(1440));
    await watched('fresh', at(40), { seen: at(-30) });
    const asked = await run((id) => event(id, at(300)));
    assert.deepEqual(asked.sort(), ['day', 'soon']);
    const moved = await soon.sale();
    assert.deepEqual([moved.startsAt, moved.movedFrom], [at(300), at(50)]);
    assert.deepEqual(await run(() => assert.fail('asked twice')), []);
  });

  it('lose a time past the midnight of the show, also when the answer has no zone', async () => {
    const late = await watched('late', at(50));
    const noZone = event(`${USER}-late`, new Date('2031-08-11T07:01:00Z'));
    noZone.dates.timezone = undefined;
    assert.deepEqual(await run(() => noZone), ['late']);
    assert.equal((await late.sale()).startsAt, null);
  });

  it('stop being announced when Ticketmaster has no such event, and keep their time when it gives no answer', async () => {
    await db.delete(saleReminders).where(inArray(saleReminders.showId, db.select({ id: shows.id }).from(shows).where(eq(shows.userId, USER))));
    const gone = await watched('gone', at(50));
    assert.deepEqual(await run(() => null), ['gone']);
    assert.equal((await gone.sale()).missingSince, null, 'once can be a hiccup');
    assert.deepEqual(await run(() => null, at(1)), []);
    assert.deepEqual(await run(() => null, at(3)), ['gone']);
    assert.deepEqual((await gone.sale()).missingSince, at(3));
    const [night] = await db.select().from(performances).where(eq(performances.id, gone.performanceId));
    assert.equal(night!.status, 'scheduled', 'which is not a cancellation');

    const down = await watched('down', at(50));
    const fail = () => { throw new Error('503'); };
    assert.deepEqual(await run(fail), ['down']);
    assert.deepEqual([(await down.sale()).startsAt, (await down.sale()).missingSince], [at(50), null]);
    assert.deepEqual(await run(fail, at(1)), [], 'not every minute');
    assert.deepEqual(await run(fail, at(16)), ['down']);
  });

  it("aren't asked about for somebody no phone can reach", async () => {
    await watched('nobody', at(50));
    await db.update(pushDevices).set({ token: null }).where(eq(pushDevices.userId, USER));
    assert.deepEqual(await run(() => null), []);
  });

  it("aren't asked about without a key", async () => {
    await recheckSales(NOW, null, { userIds: [USER] });
  });
});
