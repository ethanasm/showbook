/**
 * Ticket sale times, from Ticketmaster's answer to the database. Only the
 * network is a stand-in: the ingest, the matching and Postgres are real.
 */
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, asc, db, eq, inArray, performanceSales, performances, performers, userVenueFollows, users, venues } from '@showbook/db';
import { like } from 'drizzle-orm';
import type { TMEvent } from '@showbook/api';
import { collectTicketSales } from '../collect-ticket-sales';
import { ingestVenue } from '../discover-ingest';

const P = 'ee5a1e55';
const USER = `${P}-1111-4111-8111-111111111111`;
const VENUE = `${P}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (offset: number, time = '18:00:00') => `${day(offset)}T${time}Z`;

function tmEvent(id: string, { date = day(90), time = '20:00:00', act = 'Sale Test Band', status = 'onsale', sales }: { date?: string; time?: string; act?: string; status?: string; sales?: TMEvent['sales'] } = {}): TMEvent {
  return {
    id: `${P}-${id}`,
    name: act,
    url: `https://www.ticketmaster.com/sale-test/event/${id}`,
    dates: { start: { localDate: date, localTime: time }, timezone: 'America/Los_Angeles', status: { code: status } },
    sales,
    classifications: [{ primary: true, segment: { id: 'KZFzniwnSyZfZ7v7nJ', name: 'Music' }, genre: { id: 'g', name: 'Rock' } }],
    _embedded: {
      venues: [{ id: `${P}-tm`, name: 'Sale Test Hall', city: { name: 'San Francisco' }, country: { name: 'US', countryCode: 'US' } }],
      attractions: [{ id: `${P}-${act}`, name: act }],
    },
  };
}

const realFetch = globalThis.fetch;
const realKey = process.env.TICKETMASTER_API_KEY;
let events: TMEvent[];
let calls: string[];

const readAll = () =>
  db.select().from(performances).where(like(performances.sourceId, `${P}%`)).orderBy(asc(performances.startsAt));
async function salesOf(id: string) {
  const [row] = await db.select().from(performances).where(eq(performances.sourceId, `${P}-${id}`));
  return row ? db.select().from(performanceSales).where(eq(performanceSales.performanceId, row.id)).orderBy(asc(performanceSales.startsAt)) : [];
}
const brief = (rows: Awaited<ReturnType<typeof salesOf>>) =>
  rows.map((r) => [r.kind, r.name, r.startsAt?.toISOString().replace('.000', '') ?? null, r.revision, r.missingSince !== null]);

async function clear() {
  await db.delete(performances).where(like(performances.sourceId, `${P}%`));
  await db.delete(announcements).where(eq(announcements.venueId, VENUE));
}
async function clearAll() {
  await db.delete(userVenueFollows).where(eq(userVenueFollows.userId, USER));
  await clear();
  await db.delete(venues).where(eq(venues.id, VENUE));
  await db.delete(performers).where(like(performers.ticketmasterAttractionId, `${P}%`));
  await db.delete(users).where(eq(users.id, USER));
}

describe('ticket sale times from Ticketmaster', () => {
  before(async () => {
    await clearAll();
    await db.insert(users).values({ id: USER, name: 'Sale Test', email: 'sale-test@test.local' });
    await db.insert(venues).values({ id: VENUE, name: 'Sale Test Hall', city: 'San Francisco', country: 'US', ticketmasterVenueId: `${P}-tm` });
    // Keeps another file's catalog sweep off these rows.
    await db.insert(userVenueFollows).values({ userId: USER, venueId: VENUE });
    process.env.TICKETMASTER_API_KEY = 'test';
  });
  beforeEach(async () => {
    await clear();
    events = [];
    calls = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith('https://app.ticketmaster.com/')) throw new Error(`unexpected request to ${url}`);
      calls.push(url);
      return Response.json({ _embedded: { events }, page: { size: 200, totalElements: events.length, totalPages: 1, number: 0 } });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.TICKET_SALES;
  });
  after(async () => {
    if (realKey === undefined) delete process.env.TICKETMASTER_API_KEY;
    else process.env.TICKETMASTER_API_KEY = realKey;
    await clearAll();
  });

  it('stores the public sale and the presales, with no extra call', async () => {
    events = [
      tmEvent('a', {
        date: '2027-07-09',
        status: 'offsale',
        sales: {
          public: { startDateTime: at(10) },
          presales: [
            { name: 'Artist Presale', startDateTime: at(8), endDateTime: at(9) },
            { name: 'Venue Presale', startDateTime: at(9) },
          ],
        },
      }),
    ];
    await ingestVenue(VENUE);
    assert.equal(calls.length, 1);
    const [performance] = await readAll();
    const [announcement] = await db.select().from(announcements).where(eq(announcements.venueId, VENUE));
    assert.equal(performance!.announcementId, announcement!.id);
    assert.equal(performance!.venueId, VENUE);
    assert.equal(performance!.startsAt!.toISOString(), '2027-07-10T03:00:00.000Z');
    assert.equal(performance!.sourceStatus, 'offsale');
    assert.equal(performance!.status, 'scheduled');
    assert.equal(performance!.ticketUrl, 'https://www.ticketmaster.com/sale-test/event/a');
    assert.deepEqual(brief(await salesOf('a')), [
      ['presale', 'Artist Presale', at(8), 1, false],
      ['presale', 'Venue Presale', at(9), 1, false],
      ['public', null, at(10), 1, false],
    ]);
  });

  it('follows a sale that moves, gets its time, or is taken down', async () => {
    events = [tmEvent('a', { sales: { public: { startTBD: true }, presales: [{ name: 'Artist Presale', startDateTime: at(8) }] } })];
    await ingestVenue(VENUE);
    const first = await salesOf('a');

    await ingestVenue(VENUE);
    assert.deepEqual(brief(await salesOf('a')), brief(first), 'the same answer again changes nothing');

    events = [tmEvent('a', { sales: { public: { startDateTime: at(12) }, presales: [{ name: 'Artist Presale', startDateTime: at(9) }] } })];
    await ingestVenue(VENUE);
    const moved = await salesOf('a');
    assert.deepEqual(brief(moved), [
      ['presale', 'Artist Presale', at(9), 2, false],
      ['public', null, at(12), 2, false],
    ]);
    assert.deepEqual(new Set(moved.map((r) => r.id)), new Set(first.map((r) => r.id)));

    events = [tmEvent('a')];
    await ingestVenue(VENUE);
    assert.deepEqual(brief(await salesOf('a')), brief(moved), 'an answer that leaves sales out says nothing about them');

    events = [tmEvent('a', { sales: { public: { startDateTime: at(12) } } })];
    await ingestVenue(VENUE);
    assert.deepEqual(brief(await salesOf('a')), [
      ['presale', 'Artist Presale', at(9), 2, true],
      ['public', null, at(12), 2, false],
    ]);
  });

  it('tells two presales with one name apart', async () => {
    const presales = (...days: number[]) => [tmEvent('a', { sales: { presales: days.map((d) => ({ name: 'Presale', startDateTime: at(d) })) } })];
    events = presales(5, 7, 7);
    await ingestVenue(VENUE);
    const [early, late] = await salesOf('a');
    assert.equal((await salesOf('a')).length, 2);

    // The first is over and gone, and the second moved.
    events = presales(7);
    await ingestVenue(VENUE);
    events = presales(8);
    await ingestVenue(VENUE);
    const now = await salesOf('a');
    assert.deepEqual(now.map((r) => r.id), [early!.id, late!.id]);
    assert.deepEqual(brief(now), [
      ['presale', 'Presale', at(5), 1, true],
      ['presale', 'Presale', at(8), 2, false],
    ]);
  });

  it('keeps a matinee and an evening show apart', async () => {
    events = [
      tmEvent('early', { time: '14:00:00', sales: { public: { startDateTime: at(5) } } }),
      tmEvent('late', { time: '20:00:00', sales: { public: { startDateTime: at(6) } } }),
    ];
    await ingestVenue(VENUE);
    assert.deepEqual((await readAll()).map((p) => p.localTime), ['14:00:00', '20:00:00']);
    assert.equal((await salesOf('early'))[0]!.startsAt!.toISOString().slice(0, 10), day(5));
    assert.equal((await salesOf('late'))[0]!.startsAt!.toISOString().slice(0, 10), day(6));
  });

  it('follows a show that is moved and then cancelled', async () => {
    events = [tmEvent('a', { sales: { public: { startDateTime: at(5) } } })];
    await ingestVenue(VENUE);
    events = [tmEvent('a', { date: day(95), status: 'rescheduled' })];
    await ingestVenue(VENUE);
    events = [tmEvent('a', { date: day(95), status: 'canceled' })];
    await ingestVenue(VENUE);
    const [row, ...others] = await readAll();
    assert.equal(others.length, 0);
    assert.deepEqual([row!.localDate, row!.status, row!.revision], [day(95), 'cancelled', 3]);
  });

  it('adds a sale once when two runs overlap', async () => {
    events = [tmEvent('a', { sales: { public: { startDateTime: at(5) }, presales: [{ name: 'P', startDateTime: at(4) }] } })];
    await ingestVenue(VENUE);
    await db.delete(performanceSales).where(inArray(performanceSales.id, (await salesOf('a')).map((r) => r.id)));
    await Promise.all([ingestVenue(VENUE), ingestVenue(VENUE), ingestVenue(VENUE)]);
    assert.equal((await salesOf('a')).length, 2);
  });

  it('stores nothing when it is switched off', async () => {
    process.env.TICKET_SALES = 'off';
    events = [tmEvent('a', { sales: { public: { startDateTime: at(5) } } })];
    assert.deepEqual(await ingestVenue(VENUE), { events: 1 });
    assert.equal((await readAll()).length, 0);
  });

  describe('its log line', () => {
    type Line = Record<string, unknown>;
    const collect = async (ids: string[], sales: 'none' | 'broken') => {
      const lines: [string, Line][] = [];
      const write = (level: string) => (line: unknown) => void lines.push([level, line as Line]);
      const log = { info: write('info'), warn: write('warn'), error: write('error') } as never;
      await collectTicketSales(
        new Map(
          ids.map((id) => [
            `${P}-${id}`,
            { eventId: `${P}-${id}`, localDate: sales === 'broken' ? 'nonsense' : day(90), localTime: null, timeZone: null, endsAt: null, status: 'scheduled' as const, sourceStatus: null, ticketUrl: null, sales: null },
          ]),
        ),
        new Date(),
        log,
      );
      assert.equal(lines.length, 1);
      return lines[0]!;
    };
    const ids = Array.from({ length: 50 }, (_, i) => `n${i}`);
    beforeEach(async () => {
      await db.insert(announcements).values({
        venueId: VENUE, kind: 'concert', headliner: 'Many', showDate: day(90), onSaleStatus: 'on_sale', source: 'ticketmaster',
        sourceEventId: `${P}-n0`, extraSourceEventIds: ids.slice(1).map((id) => `${P}-${id}`),
      });
    });

    it('asks for a look when no event names a sale', async () => {
      const [level, line] = await collect(ids, 'none');
      assert.deepEqual([level, line.status, line.alert, line.stored], ['warn', 'dropped', 'action', 50]);
      assert.equal((await collect(ids.slice(1), 'none'))[0], 'info');
    });

    it('stops after five failures in a row, without throwing', async () => {
      const [level, line] = await collect(ids, 'broken');
      assert.deepEqual([level, line.status, line.failed, line.stored], ['error', 'error', 5, 0]);
    });
  });
});
