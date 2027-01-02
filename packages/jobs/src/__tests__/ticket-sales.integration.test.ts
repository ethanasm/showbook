/**
 * Ticket sale times, from Ticketmaster's answer to the database. Only the
 * network is a stand-in: the ingest, the matching and Postgres are real.
 */
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { announcements, asc, db, eq, inArray, performanceSales, performances, performers, userVenueFollows, users, venues } from '@showbook/db';
import { like, sql } from 'drizzle-orm';
import type { TMEvent } from '@showbook/api';
import { instantInZone } from '@showbook/shared';
import { TicketSales } from '../collect-ticket-sales';
import { ingestVenue } from '../discover-ingest';

const P = 'ee5a1e55';
const USER = `${P}-1111-4111-8111-111111111111`;
const VENUE = `${P}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (offset: number, time = '18:00:00') => `${day(offset)}T${time}Z`;

const SEGMENTS: Record<string, string> = { Music: 'KZFzniwnSyZfZ7v7nJ', 'Arts & Theatre': 'KZFzniwnSyZfZ7v7na' };

function tmEvent(id: string, { date = day(90), time = '20:00:00', act = 'Sale Test Band', status = 'onsale', segment = 'Music', genre = 'Rock', sales }: { date?: string; time?: string; act?: string; status?: string; segment?: string; genre?: string; sales?: TMEvent['sales'] } = {}): TMEvent {
  return {
    id: `${P}-${id}`,
    name: act,
    url: `https://www.ticketmaster.com/sale-test/event/${id}`,
    dates: { start: { localDate: date, localTime: time }, timezone: 'America/Los_Angeles', status: { code: status } },
    sales,
    classifications: [{ primary: true, segment: { id: SEGMENTS[segment]!, name: segment }, genre: { id: 'g', name: genre } }],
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

  describe('a sale in the year 9999', () => {
    const never = { public: { startDateTime: '9999-12-30T08:00:00Z' } };
    const NEVER = new Date(never.public.startDateTime);
    const onSale = async () =>
      (await db.select().from(announcements).where(eq(announcements.venueId, VENUE)).orderBy(asc(announcements.showDate)))
        .map((row) => [row.onSaleStatus, row.onSaleDate?.toISOString().replace('.000', '') ?? null]);
    /** As they were stored before such a time was refused. */
    async function spoil() {
      await db.update(announcements).set({ onSaleDate: NEVER }).where(eq(announcements.showDate, day(90)));
      await db.update(performanceSales).set({ startsAt: NEVER, endsAt: NEVER }).where(inArray(performanceSales.id, (await salesOf('never')).map((s) => s.id)));
    }
    beforeEach(async () => {
      events = [tmEvent('never', { sales: never }), tmEvent('real', { act: 'Real Sale Band', date: day(91), sales: { public: { startDateTime: at(10) } } })];
      await ingestVenue(VENUE);
    });
    const unknown = async () => {
      assert.deepEqual(await onSale(), [['announced', null], ['announced', at(10)]]);
      assert.deepEqual((await salesOf('never')).map((s) => [s.startsAt, s.endsAt]), [[null, null]]);
      assert.deepEqual((await salesOf('real')).map((s) => s.startsAt?.toISOString().replace('.000', '')), [at(10)]);
    };

    it('is stored as not known, and the next read clears an old one', async () => {
      await unknown();
      await spoil();
      await ingestVenue(VENUE);
      await unknown();
    });

    it('is cleared by the migration where nothing reads the event again', async () => {
      await spoil();
      const migration = readFileSync(new URL('../../../db/drizzle/0101_impossible_sale_dates.sql', import.meta.url), 'utf8');
      const migrate = async () => {
        for (const statement of migration.split('--> statement-breakpoint')) await db.execute(sql.raw(statement));
      };
      await migrate();
      await unknown();

      // The evening of the show is the next day in UTC; the day after it is too late.
      const [never, real] = [(await salesOf('never'))[0]!, (await salesOf('real'))[0]!];
      const set = async (sale: typeof never, startsAt: string, movedFrom: Date | null = null) => {
        await db.update(performanceSales).set({ startsAt: new Date(startsAt), movedFrom }).where(eq(performanceSales.id, sale.id));
      };
      await set(never, at(91, '04:00:00'), NEVER);
      await set(real, at(93));
      // A run can go on sale once it has opened.
      await db.update(announcements).set({ onSaleDate: new Date(at(95)), runEndDate: day(120) }).where(eq(announcements.showDate, day(90)));
      await db.update(announcements).set({ onSaleDate: new Date(at(95)) }).where(eq(announcements.showDate, day(91)));
      await migrate();
      const kept = (await salesOf('never'))[0]!;
      assert.deepEqual([kept.startsAt, kept.movedFrom, (await salesOf('real'))[0]!.startsAt], [new Date(at(91, '04:00:00')), null, null]);
      assert.deepEqual(await onSale(), [['announced', at(95)], ['announced', null]]);

      // A postponed show's old date says nothing about its sale.
      await set(real, at(93));
      await db.update(performances).set({ status: 'postponed' }).where(eq(performances.id, real.performanceId));
      await migrate();
      assert.deepEqual((await salesOf('real'))[0]!.startsAt, new Date(at(93)));
    });

    it('leaves a run without the date it was announced with before', async () => {
      await clear();
      const nights = (sales: TMEvent['sales']) => [90, 91, 92].map((n) => tmEvent(`run${n}`, { act: 'Sale Test Play', segment: 'Arts & Theatre', genre: 'Theatre', date: day(n), sales }));
      events = nights({ public: { startDateTime: at(10) } });
      await ingestVenue(VENUE);
      assert.deepEqual(await onSale(), [['announced', at(10)]]);
      // A new night makes the ingest go over the run again.
      events = [...nights(never), tmEvent('run93', { act: 'Sale Test Play', segment: 'Arts & Theatre', genre: 'Theatre', date: day(93), sales: never })];
      await ingestVenue(VENUE);
      assert.deepEqual(await onSale(), [['announced', null]]);
    });
  });

  describe("a sale after the venue's midnight", () => {
    const LA = 'America/Los_Angeles';
    const midnight = instantInZone(day(91), '00:00', LA);
    const [before, tooLate] = [-1, 1].map((minutes) => new Date(midnight.getTime() + minutes * 60_000)) as [Date, Date];
    const listing = async () => (await db.select().from(announcements).where(eq(announcements.venueId, VENUE)))[0]!;
    const opens = async () => [(await listing()).onSaleDate, ...(await salesOf('late')).map((s) => s.startsAt)];
    const late = (time: Date, zone: string = LA) => {
      const startDateTime = time.toISOString();
      const event = tmEvent('late', { sales: { public: { startDateTime }, presales: [{ name: 'Fans', startDateTime }] } });
      event.dates.timezone = zone;
      return event;
    };
    const migrate = async () => {
      const migration = readFileSync(new URL('../../../db/drizzle/0102_sale_dates_by_venue_clock.sql', import.meta.url), 'utf8');
      for (const statement of migration.split('--> statement-breakpoint')) await db.execute(sql.raw(statement));
    };
    const store = async (time: Date) => {
      await db.update(announcements).set({ onSaleDate: time }).where(eq(announcements.venueId, VENUE));
      await db.update(performanceSales).set({ startsAt: time }).where(inArray(performanceSales.id, (await salesOf('late')).map((s) => s.id)));
    };
    const ingest = async (event: TMEvent) => {
      events = [event];
      await ingestVenue(VENUE);
    };
    afterEach(() => db.update(venues).set({ timeZone: null }).where(eq(venues.id, VENUE)));

    it('is stored as not known, first and on a refresh, and a real time comes back', async () => {
      await ingest(late(tooLate));
      assert.deepEqual(await opens(), [null, null, null]);
      await ingest(late(before));
      assert.deepEqual(await opens(), [before, before, before]);
      await ingest(late(tooLate));
      assert.deepEqual(await opens(), [null, null, null]);
    });

    it('goes by the zone we know the venue by when the answer has none', async () => {
      await ingest(late(tooLate, 'none'));
      assert.deepEqual(await opens(), [tooLate, tooLate, tooLate], 'its day may not be over');
      await db.update(venues).set({ timeZone: LA }).where(eq(venues.id, VENUE));
      const otherRoom = late(tooLate, 'none');
      otherRoom._embedded!.venues![0]!.id = `${P}-room`;
      await ingest(otherRoom);
      assert.deepEqual(await opens(), [null, null, null]);
    });

    it('is cleared by the migration, which leaves what it should', async () => {
      await ingest(late(before));
      await migrate();
      assert.deepEqual(await opens(), [before, before, before]);
      await store(tooLate);
      await migrate();
      assert.deepEqual(await opens(), [null, null, null]);
      assert.equal((await listing()).showDate, day(90));

      const [performance] = await readAll();
      const set = (value: Partial<typeof performances.$inferInsert>) => db.update(performances).set(value).where(eq(performances.id, performance!.id));
      await store(tooLate);
      await set({ status: 'postponed' });
      await migrate();
      assert.deepEqual(await opens(), [tooLate, tooLate, tooLate], 'postponed');
      // A zone Postgres doesn't know is as good as none.
      for (const timeZone of [null, 'Nowhere/Here']) {
        await set({ status: 'scheduled', timeZone });
        await migrate();
        assert.deepEqual(await opens(), [tooLate, tooLate, tooLate], String(timeZone));
      }
      // A run is judged by its last day.
      await set({ timeZone: LA });
      await db.update(announcements).set({ runEndDate: day(95) }).where(eq(announcements.venueId, VENUE));
      await migrate();
      assert.deepEqual(await opens(), [tooLate, null, null]);
      await db.update(announcements).set({ runEndDate: null }).where(eq(announcements.venueId, VENUE));
      await set({ timeZone: null });
      await db.update(venues).set({ timeZone: LA }).where(eq(venues.id, VENUE));
      await migrate();
      assert.deepEqual(await opens(), [null, null, null], "the venue's zone");
    });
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

  /** Each listed night with the day of its public sale, and how many announcements they share. */
  async function nights() {
    const rows = await readAll();
    const sales = await Promise.all(rows.map((row) => salesOf(row.sourceId.slice(P.length + 1))));
    return {
      nights: rows.map((row, i) => [row.sourceId.slice(P.length + 1), sales[i]![0]?.startsAt?.toISOString().slice(0, 10)]),
      announcements: new Set(rows.map((row) => row.announcementId)),
    };
  }

  describe('every night of a run', () => {
    const run = (over: Parameters<typeof tmEvent>[1]) =>
      [0, 1, 2].map((n) => tmEvent(`n${n}`, { ...over, date: day(90 + n), sales: { public: { startDateTime: at(5 + n) } } }));
    const expected = [0, 1, 2].map((n) => [`n${n}`, day(5 + n)]);

    for (const [what, over] of [
      ['a play', { act: 'Sale Test Play', segment: 'Arts & Theatre', genre: 'Theatre' }],
      ['a band staying three nights', {}],
      ['a festival', { act: 'Sale Test Music Festival', genre: 'Festival' }],
    ] as const) {
      it(`of ${what}, each time it is read`, async () => {
        events = run(over);
        for (let time = 0; time < 2; time++) {
          await ingestVenue(VENUE);
          const stored = await nights();
          assert.deepEqual(stored.nights, expected);
          const found = await db.select().from(announcements).where(eq(announcements.venueId, VENUE));
          assert.equal(found.length, 1);
          assert.deepEqual([...stored.announcements], [found[0]!.id]);
        }
      });
    }

    it('and the VIP package beside one of them', async () => {
      events = [...run({}), tmEvent('vip', { date: day(91), sales: { public: { startDateTime: at(20) } } })];
      await ingestVenue(VENUE);
      const stored = await nights();
      assert.deepEqual(stored.nights.sort(), [...expected, ['vip', day(20)]]);
      assert.equal(stored.announcements.size, 1);
    });
  });

  it('points at the run when a saved night still has its own announcement', async () => {
    const row = { venueId: VENUE, kind: 'concert', headliner: 'Sale Test Band', productionName: 'Sale Test Band', onSaleStatus: 'on_sale', source: 'ticketmaster' } as const;
    const [run] = await db
      .insert(announcements)
      .values([
        { ...row, showDate: day(90), performanceDates: [day(90), day(91), day(92)], sourceEventId: `${P}-x`, extraSourceEventIds: [`${P}-a`] },
        { ...row, showDate: day(91), performanceDates: [day(91)], sourceEventId: `${P}-a`, discoveredAt: new Date(0) },
      ])
      .returning();
    events = [tmEvent('a', { date: day(91) })];
    await ingestVenue(VENUE);
    assert.equal((await readAll())[0]!.announcementId, run!.id);
  });

  it('follows the last night of a run, also when it moves weeks away', async () => {
    const play = { act: 'Sale Test Play', segment: 'Arts & Theatre', genre: 'Theatre' };
    const nights = [40, 41, 42].map((n) => tmEvent(`night-${n}`, { ...play, date: day(n), sales: { public: { startDateTime: at(5) } } }));
    events = nights;
    await ingestVenue(VENUE);
    const [run, ...others] = await db.select().from(announcements).where(eq(announcements.venueId, VENUE));
    assert.equal(others.length, 0);
    events = [
      tmEvent('night-42', { ...play, date: day(80), status: 'rescheduled', sales: { public: { startDateTime: at(6) } } }),
    ];
    await ingestVenue(VENUE);
    assert.equal((await db.select().from(announcements).where(eq(announcements.venueId, VENUE))).length, 1);
    const moved = (await readAll()).find((p) => p.sourceId === `${P}-night-42`)!;
    assert.equal(moved.localDate, day(80));
    assert.equal(moved.announcementId, run!.id);
    assert.deepEqual(brief(await salesOf('night-42')), [['public', null, at(6), 2, false]]);
  });

  for (const [what, placeholder] of [['near', day(200)], ['far', '2099-12-31']] as const) {
    it(`keeps the date and the sales of a postponed show with a ${what} placeholder`, async () => {
      const sales = { public: { startDateTime: at(5) }, presales: [{ name: 'Artist Presale', startDateTime: at(3) }] };
      events = [tmEvent('a', { sales })];
      await ingestVenue(VENUE);
      events = [tmEvent('a', { sales, status: 'postponed', date: placeholder, time: '00:00:00' })];
      await ingestVenue(VENUE);
      const [performance] = await readAll();
      assert.deepEqual([performance!.localDate, performance!.localTime, performance!.status], [day(90), '20:00:00', 'postponed']);
      assert.deepEqual(brief(await salesOf('a')), [['presale', 'Artist Presale', at(3), 1, false], ['public', null, at(5), 1, false]]);
      events = [tmEvent('a', { sales, status: 'rescheduled', date: day(120) })];
      await ingestVenue(VENUE);
      assert.equal((await readAll())[0]!.localDate, day(120));
    });
  }

  it('finds the run that extended a listing read on the venue’s own site', async () => {
    const play = { act: 'Sale Test Play', segment: 'Arts & Theatre', genre: 'Theatre' };
    const [scraped] = await db
      .insert(announcements)
      .values({
        venueId: VENUE, kind: 'theatre', headliner: 'Sale Test Play', productionName: 'Sale Test Play', onSaleStatus: 'on_sale',
        source: 'scraped', showDate: day(90), runStartDate: day(90), runEndDate: day(91), performanceDates: [day(90), day(91)],
      })
      .returning();
    events = [0, 1, 2].map((n) => tmEvent(`s${n}`, { ...play, date: day(90 + n), sales: { public: { startDateTime: at(5) } } }));
    await ingestVenue(VENUE);
    await ingestVenue(VENUE);
    assert.deepEqual((await readAll()).map((p) => p.announcementId), [scraped!.id, scraped!.id, scraped!.id]);
  });

  it('notices when a sale loses its time', async () => {
    events = [tmEvent('a', { sales: { public: { startDateTime: at(5) } } })];
    await ingestVenue(VENUE);
    events = [tmEvent('a', { sales: { public: { startDateTime: '1900-01-01T06:00:00Z' } } })];
    await ingestVenue(VENUE);
    assert.deepEqual(brief(await salesOf('a')), [['public', null, null, 2, false]]);
  });

  it('keeps the newer answer when an older one is stored after it', async () => {
    const event = (offset: number) => tmEvent('a', { sales: { public: { startDateTime: at(offset) } } });
    const nightly = new TicketSales();
    nightly.read([event(5)], new Date(Date.now() - 60_000));
    events = [event(6)];
    await ingestVenue(VENUE);
    await nightly.store();
    assert.deepEqual(brief(await salesOf('a')), [['public', null, at(6), 1, false]]);
  });

  it('stores the rest, and the shows themselves, when one answer makes no sense', async () => {
    events = [tmEvent('odd', { sales: { presales: {} as never } }), tmEvent('a', { date: day(120), sales: { public: { startDateTime: at(5) } } })];
    assert.deepEqual(await ingestVenue(VENUE), { events: 2 });
    assert.deepEqual((await nights()).nights, [['a', day(5)]]);
  });

  it('stores nothing when it is switched off', async () => {
    process.env.TICKET_SALES = 'off';
    events = [tmEvent('a', { sales: { public: { startDateTime: at(5) } } }), tmEvent('odd', { date: day(120), sales: { presales: {} as never } })];
    assert.deepEqual(await ingestVenue(VENUE), { events: 2 });
    assert.equal((await readAll()).length, 0);
  });

  describe('its log line', () => {
    type Line = Record<string, unknown>;
    const collect = async (ids: string[], date = day(90)) => {
      const lines: [string, Line][] = [];
      const write = (level: string) => (line: unknown) => void lines.push([level, line as Line]);
      const sales = new TicketSales({ info: write('info'), warn: write('warn'), error: write('error') } as never);
      sales.read(ids.map((id) => tmEvent(id, { date, sales: { public: {} } })));
      await sales.store();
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

    it('asks for a look when no event names a sale time', async () => {
      const [level, line] = await collect([...ids, 'unknown']);
      assert.deepEqual([level, line.status, line.alert, line.stored, line.unmatched], ['warn', 'dropped', 'action', 50, 1]);
      assert.equal((await collect(ids.slice(1)))[0], 'info');
    });

    it('stops after five failures in a row, without throwing', async () => {
      const [level, line] = await collect(ids, 'nonsense');
      assert.deepEqual([level, line.status, line.failed, line.stored], ['error', 'error', 5, 0]);
    });
  });
});
