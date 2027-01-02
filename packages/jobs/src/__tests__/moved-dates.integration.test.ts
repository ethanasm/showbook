/**
 * What Discover does when Ticketmaster moves a show. Only the network is a
 * stand-in: the ingest and Postgres are real.
 */
import { generateKeyPairSync } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, db, eq, performances, performers, pushNotifications, showAnnouncementLinks, showChanges, shows, userVenueFollows, users, venues } from '@showbook/db';
import { like } from 'drizzle-orm';
import type { TMEvent } from '@showbook/api';
import { ingestVenue } from '../discover-ingest';
import { isPackageName } from '../moved-dates';
import { runPrunePastAnnouncements } from '../prune-past-announcements';

const P = 'ee5da7e5';
const USER = `${P}-1111-4111-8111-111111111111`;
const VENUE = `${P}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

function tmEvent(
  id: string,
  date: string,
  { status = 'onsale', segment = 'Music', name = 'Moved Date Band', start = {} } = {},
): TMEvent {
  const segmentId = segment === 'Music' ? 'KZFzniwnSyZfZ7v7nJ' : 'KZFzniwnSyZfZ7v7na';
  return {
    id: `${P}-${id}`,
    name,
    url: `https://www.ticketmaster.com/moved-date-test/event/${id}`,
    dates: { start: { localDate: date, localTime: '20:00:00', ...start }, status: { code: status } },
    classifications: [{ primary: true, segment: { id: segmentId, name: segment }, genre: { id: 'g', name: 'Rock' } }],
    _embedded: {
      venues: [{ id: `${P}-tm`, name: 'Moved Date Hall', city: { name: 'San Francisco' }, country: { name: 'US', countryCode: 'US' } }],
      attractions: [{ id: `${P}-${name}`, name }],
    },
  } as TMEvent;
}
const play = (id: string, date: string, status?: string) =>
  tmEvent(id, date, { segment: 'Arts & Theatre', name: 'Moved Date Play', status });

const realFetch = globalThis.fetch;
const realKey = process.env.TICKETMASTER_API_KEY;
let events: TMEvent[];

async function ingest(...listed: TMEvent[]) {
  events = listed;
  await ingestVenue(VENUE);
  return listings();
}
const listings = () => db.select().from(announcements).where(eq(announcements.venueId, VENUE));
const dates = (row: typeof announcements.$inferSelect | undefined) => [
  row?.showDate,
  row?.runStartDate,
  row?.runEndDate,
  row?.performanceDates,
];

async function save(announcementId: string, set: Partial<typeof shows.$inferInsert>) {
  const [show] = await db
    .insert(shows)
    .values({ userId: USER, kind: 'concert', state: 'watching', venueId: VENUE, ...set })
    .returning();
  await db.insert(showAnnouncementLinks).values({ showId: show!.id, announcementId });
  return async () => {
    const [now] = await db.select().from(shows).where(eq(shows.id, show!.id));
    return now!.date;
  };
}

async function clear() {
  await db.delete(shows).where(eq(shows.userId, USER));
  await db.delete(announcements).where(eq(announcements.venueId, VENUE));
}
async function clearAll() {
  await clear();
  await db.delete(userVenueFollows).where(eq(userVenueFollows.userId, USER));
  await db.delete(venues).where(eq(venues.id, VENUE));
  await db.delete(performers).where(like(performers.ticketmasterAttractionId, `${P}%`));
  await db.delete(users).where(eq(users.id, USER));
}

describe('a show that Ticketmaster moves', () => {
  before(async () => {
    await clearAll();
    await db.insert(users).values({ id: USER, name: 'Moved Date', email: 'moved-date@test.local' });
    await db.insert(venues).values({ id: VENUE, name: 'Moved Date Hall', city: 'San Francisco', country: 'US', ticketmasterVenueId: `${P}-tm` });
    // Keeps another file's catalog sweep off these rows.
    await db.insert(userVenueFollows).values({ userId: USER, venueId: VENUE });
    process.env.TICKETMASTER_API_KEY = 'test';
  });
  beforeEach(async () => {
    await clear();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (!String(input).startsWith('https://app.ticketmaster.com/')) throw new Error(`unexpected request to ${String(input)}`);
      return Response.json({ _embedded: { events }, page: { size: 200, totalElements: events.length, totalPages: 1, number: 0 } });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  after(async () => {
    if (realKey === undefined) delete process.env.TICKETMASTER_API_KEY;
    else process.env.TICKETMASTER_API_KEY = realKey;
    await clearAll();
  });

  it('gets its new date on Discover, and so do the people watching it', async () => {
    const [first] = await ingest(tmEvent('a', day(40)));
    const watched = await save(first!.id, { date: day(40) });
    const otherDate = await save(first!.id, { date: day(41) });
    const ticket = await save(first!.id, { date: day(40), state: 'ticketed' });

    const [moved, ...rest] = await ingest(tmEvent('a', day(75)));
    assert.equal(rest.length, 0);
    assert.equal(moved!.id, first!.id);
    assert.deepEqual(dates(moved), [day(75), day(75), day(75), [day(75)]]);
    assert.equal(await watched(), day(75));
    assert.equal(await otherDate(), day(41), 'a date someone changed is theirs');
    assert.equal(await ticket(), day(40), 'tickets are not changed');
  });

  describe('with schedule changes on', () => {
    const ROOM = `${P}-aaaa-4aaa-8aaa-aaaaaaaaaaa2`;
    const changes = (showId: string) => db.select().from(showChanges).where(eq(showChanges.showId, showId)).orderBy(showChanges.createdAt);
    const only = async (announcementId: string, set: Partial<typeof shows.$inferInsert>) => {
      const before = new Set((await db.select({ id: shows.id }).from(shows).where(eq(shows.userId, USER))).map((s) => s.id));
      await save(announcementId, set);
      return (await db.select().from(shows).where(eq(shows.userId, USER))).find((s) => !before.has(s.id))!.id;
    };
    const show = async (id: string) => (await db.select().from(shows).where(eq(shows.id, id)))[0]!;
    beforeEach(async () => {
      await db.delete(performances).where(like(performances.sourceId, `${P}%`));
      process.env.SCHEDULE_CHANGES = 'on';
    });
    afterEach(async () => {
      delete process.env.SCHEDULE_CHANGES;
      await clear();
      await db.delete(performances).where(like(performances.sourceId, `${P}%`));
      await db.delete(venues).where(eq(venues.id, ROOM));
    });

    it('moves tickets too, and both keep what was there before, once', async () => {
      const [first] = await ingest(tmEvent('a', day(40)));
      const ids = [await only(first!.id, { date: day(40) }), await only(first!.id, { date: day(40), state: 'ticketed', seat: 'Row F' })];
      const moved = tmEvent('a', day(75), { status: 'rescheduled', start: { localTime: '19:00:00' } });
      await ingest(moved);
      await ingest(moved);
      for (const id of ids) {
        assert.equal((await show(id)).date, day(75));
        const all = await changes(id);
        assert.equal(all.length, 1);
        assert.deepEqual([all[0]!.fromDate, all[0]!.fromTime, all[0]!.toDate, all[0]!.toTime], [day(40), '20:00:00', day(75), '19:00:00']);
      }
      assert.equal((await show(ids[1]!)).seat, 'Row F');
    });

    it('postpones without a date, names the new one later, and cancels', async () => {
      const [first] = await ingest(tmEvent('a', day(40)));
      const id = await only(first!.id, { date: day(40), state: 'ticketed' });
      await ingest(tmEvent('a', day(300), { status: 'postponed' }));
      assert.deepEqual([(await show(id)).date, (await changes(id)).map((c) => c.kind)], [day(40), ['postponed']]);
      await ingest(tmEvent('a', day(90), { status: 'rescheduled' }));
      assert.equal((await show(id)).date, day(90));
      await ingest();
      assert.equal((await show(id)).ticketStatus, null, 'a listing that is gone cancels nothing');
      await ingest(tmEvent('a', day(90), { status: 'cancelled' }));
      assert.equal((await show(id)).ticketStatus, 'cancelled');
      assert.deepEqual((await changes(id)).map((c) => c.kind), ['postponed', 'moved', 'cancelled']);
    });

    it('finds the new date of a postponed show after the old one has passed', async () => {
      const [first] = await ingest(tmEvent('a', day(4)));
      const ids = [await only(first!.id, { date: day(4) }), await only(first!.id, { date: day(4), state: 'ticketed' })];
      await ingest(tmEvent('a', day(4), { status: 'postponed' }));
      const after = new Date(Date.now() + 30 * 86_400_000);
      await runPrunePastAnnouncements(after);
      assert.equal((await listings()).length, 1, 'somebody is waiting for its date');
      await ingest(tmEvent('a', day(90), { status: 'rescheduled' }));
      for (const id of ids) assert.equal((await show(id)).date, day(90));
      await runPrunePastAnnouncements(new Date(Date.now() + 120 * 86_400_000));
      assert.equal((await listings()).length, 0, 'over like any other');
    });

    it('moves a watched show and its room together, and tells its owner', async () => {
      const keys = { APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', APNS_PRIVATE_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
      Object.assign(process.env, keys);
      try {
        await db.insert(venues).values({ id: ROOM, name: 'Moved Date Annex', city: 'San Francisco', country: 'US', ticketmasterVenueId: `${P}-tm2` });
        const [first] = await ingest(tmEvent('a', day(40)));
        const [performance] = await db.select().from(performances).where(eq(performances.sourceId, `${P}-a`));
        const ids = [await only(first!.id, { date: day(40) }), await only(first!.id, { date: day(40), performanceId: performance!.id })];
        const moved = tmEvent('a', day(75), { status: 'rescheduled' });
        Object.assign(moved._embedded!.venues![0]!, { id: `${P}-tm2`, name: 'Moved Date Annex' });
        await ingest(moved);
        const [now] = await db.select().from(performances).where(eq(performances.sourceId, `${P}-a`));
        for (const id of ids) {
          assert.deepEqual([(await show(id)).date, (await show(id)).venueId, (await changes(id)).length], [day(75), ROOM, 1]);
          const [news] = await db.select().from(pushNotifications).where(eq(pushNotifications.showId, id));
          const tied = id === ids[1];
          assert.equal(news!.performanceRevision, tied ? now!.revision : null, 'the schedule as it is now');
        }
      } finally {
        for (const key of Object.keys(keys)) delete process.env[key];
      }
    });

    it('still moves a watched show that could be either of two performances', async () => {
      const both = (date: string, status?: string) => [
        tmEvent('early', date, { status, start: { localTime: '14:00:00' } }),
        tmEvent('late', date, { status }),
      ];
      const [first] = await ingest(...both(day(40)));
      const id = await only(first!.id, { date: day(40) });
      await ingest(...both(day(75), 'rescheduled'));
      assert.deepEqual([(await show(id)).date, (await changes(id)).length], [day(75), 1]);
    });

    it('notices a move from before it was switched on', async () => {
      await db.insert(venues).values({ id: ROOM, name: 'Moved Date Annex', city: 'San Francisco', country: 'US', ticketmasterVenueId: `${P}-tm2` });
      const [first] = await ingest(tmEvent('a', day(40)));
      const id = await only(first!.id, { date: day(40), state: 'ticketed' });
      const moved = tmEvent('a', day(40));
      Object.assign(moved._embedded!.venues![0]!, { id: `${P}-tm2`, name: 'Moved Date Annex' });
      delete process.env.SCHEDULE_CHANGES;
      await ingest(moved);
      assert.equal((await show(id)).venueId, VENUE);
      process.env.SCHEDULE_CHANGES = 'on';
      await ingest(moved);
      assert.equal((await show(id)).venueId, ROOM);
    });

    it('follows a show to another venue, and back to no other', async () => {
      await db.insert(venues).values({ id: ROOM, name: 'Moved Date Annex', city: 'San Francisco', country: 'US', ticketmasterVenueId: `${P}-tm2` });
      const at = (tm: string, name: string) => {
        const event = tmEvent('a', day(40));
        Object.assign(event._embedded!.venues![0]!, { id: `${P}-${tm}`, name });
        return event;
      };
      const [first] = await ingest(at('tm', 'Moved Date Hall'));
      const id = await only(first!.id, { date: day(40), state: 'ticketed' });
      await ingest(at('tm9', 'Moved Date Hall'));
      assert.equal((await changes(id)).length, 0, 'another id for the same place');
      await ingest(at('tm2', 'Moved Date Annex'));
      await ingest(at('tm2', 'Moved Date Annex'));
      assert.equal((await show(id)).venueId, ROOM);
      assert.deepEqual((await changes(id)).map((c) => c.kind), ['venue']);
    });
  });

  it('keeps its date while the new one is not set', async () => {
    await ingest(tmEvent('a', day(40)));
    for (const event of [
      tmEvent('a', day(300), { status: 'postponed' }),
      tmEvent('a', day(300), { start: { dateTBD: true } }),
      tmEvent('a', day(300), { start: { dateTBA: true } }),
      tmEvent('a', '', { start: { localDate: undefined } }),
    ]) {
      const [row] = await ingest(event);
      assert.deepEqual(dates(row), [day(40), day(40), day(40), [day(40)]]);
    }
  });

  it('goes by the show itself, not by a VIP package of it', async () => {
    const [first] = await ingest(tmEvent('a', day(40)), tmEvent('a-vip', day(40)));
    assert.equal(first!.sourceEventId, `${P}-a`);
    const [trailing] = await ingest(tmEvent('a', day(75)), tmEvent('a-vip', day(40)));
    assert.equal(trailing!.showDate, day(75));
  });

  it('follows the show when the listing was stored under the VIP package', async () => {
    const [first] = await ingest(tmEvent('1-vip', day(40)), tmEvent('2', day(40)));
    assert.equal(first!.sourceEventId, `${P}-1-vip`);
    const listed = [tmEvent('1-vip', day(40)), tmEvent('2', day(75), { status: 'rescheduled' })];
    assert.equal((await ingest(...listed))[0]!.showDate, day(75));
    assert.equal((await ingest(...listed))[0]!.showDate, day(75), 'and stays there');
  });

  it('keeps the second night when the pass for both nights changes to the first', async () => {
    const pass = (date: string) => ({ ...tmEvent('0-pass', date), name: 'Moved Date Band - 2 Day Ticket' });
    const [stored] = await ingest(pass(day(41)), tmEvent('2', day(41)));
    assert.deepEqual([stored!.sourceEventId, stored!.extraSourceEventIds], [`${P}-0-pass`, [`${P}-2`]]);
    const nights = async (...listed: TMEvent[]) => (await ingest(...listed)).map((r) => r.showDate).sort();
    const first = tmEvent('1', day(40));
    assert.deepEqual(await nights(first, pass(day(40)), tmEvent('2', day(41))), [day(40), day(41)]);
    assert.deepEqual(await nights(first, pass(day(40))), [day(40), day(41)], 'also while the second night is off sale');

    // A listing that the pass had already taken to the wrong night.
    const wrong = { showDate: day(40), runStartDate: day(40), runEndDate: day(40), performanceDates: [day(40)], ticketUrl: pass(day(40)).url };
    await db.update(announcements).set(wrong).where(eq(announcements.id, stored!.id));
    assert.deepEqual(await nights(first, tmEvent('2', day(41)), pass(day(40))), [day(40), day(41)]);
    const healed = (await listings()).find((r) => r.id === stored!.id);
    assert.match(healed!.ticketUrl!, /\/2$/, 'linked to the night, not to the pass');
  });

  it('moves a listing that is only a package', async () => {
    await ingest(tmEvent('v', day(40), { name: 'Moved Date Band VIP Package' }));
    const again = { ...tmEvent('v', day(50), { name: 'Moved Date Band VIP Package' }), url: 'https://www.ticketmaster.com/moved-date-test/event/new' };
    const [moved] = await ingest(again);
    assert.deepEqual([moved!.showDate, moved!.ticketUrl], [day(50), again.url]);
  });

  it('follows a rescheduled package while the show is not listed', async () => {
    const vip = (date: string, status?: string) => ({ ...tmEvent('a-vip', date, { status }), name: 'Moved Date Band VIP Package' });
    await ingest(tmEvent('a', day(40)), vip(day(40)));
    assert.equal((await ingest(vip(day(50))))[0]!.showDate, day(40));
    assert.equal((await ingest(vip(day(50), 'rescheduled')))[0]!.showDate, day(50));
  });

  it('tells a package from a show by its name', () => {
    for (const name of ['The Flaming Lips - 2 Day Ticket', 'Band - 2 Day Pass (1/26-1/27)', 'Band 2 Days Ticket', 'Band Two Nights Ticket', 'Band Weekend Ticket', 'Band - Both Nights', 'Band 2Day Pass', 'Band: 3-Night Pass', 'Band Meet & Greet Upgrade', 'Band VIP Package', 'Parking: Band'])
      assert.equal(isPackageName(name), true, name);
    for (const name of ['The Flaming Lips', 'Hall Pass Tour', 'Green Day', 'A Day To Remember', 'Two Night Stand', 'An Evening with Band, Two Nights Only', 'Three Days Grace', 'Vampire Weekend', undefined])
      assert.equal(isPackageName(name), false, name);
  });

  it('moves a day with a matinee and an evening show', async () => {
    const both = (date: string, status?: string) => [
      tmEvent('m', date, { segment: 'Arts & Theatre', name: 'Moved Date Play', status, start: { localTime: '14:00:00' } }),
      play('e', date, status),
    ];
    const [first] = await ingest(...both(day(40)));
    assert.equal(first!.sourceEventId, null);
    const watched = await save(first!.id, { kind: 'theatre', date: day(40) });
    const [moved, ...rest] = await ingest(...both(day(50), 'rescheduled'));
    assert.equal(rest.length, 0);
    assert.deepEqual(dates(moved), [day(50), day(50), day(50), [day(50)]]);
    assert.equal(await watched(), day(50));
  });

  it('moves one night of a run', async () => {
    const [first] = await ingest(play('1', day(40)), play('2', day(41)), play('3', day(42)));
    const watched = await save(first!.id, { kind: 'theatre', date: day(41) });
    const other = await save(first!.id, { kind: 'theatre', date: day(42) });

    const [moved, ...rest] = await ingest(play('1', day(40)), play('2', day(50), 'rescheduled'), play('3', day(42)));
    assert.equal(rest.length, 0);
    assert.deepEqual(dates(moved), [day(40), day(40), day(50), [day(40), day(42), day(50)]]);
    assert.equal(await watched(), day(50));
    assert.equal(await other(), day(42));
  });

  it('moves one night of a run whose nights were first listed apart', async () => {
    const band = (id: string, date: string, status?: string) => tmEvent(id, date, { status });
    await ingest(band('1', day(40)));
    await ingest(band('1', day(40)), band('2', day(41)));
    const [run, ...apart] = await ingest(band('1', day(40)), band('2', day(41)), band('3', day(42)));
    assert.equal(apart.length, 0);
    assert.equal(run!.performanceDates!.length, 3);

    const [moved] = await ingest(band('1', day(40)), band('2', day(50), 'rescheduled'), band('3', day(42)));
    assert.deepEqual(dates(moved), [day(40), day(40), day(50), [day(40), day(42), day(50)]]);
  });

  it('keeps the nights of a run that are only off sale', async () => {
    await ingest(play('1', day(40)), play('2', day(41)), play('3', day(42)));
    const [row] = await ingest(play('1', day(40)), play('3', day(42)), play('4', day(43)));
    assert.deepEqual(row!.performanceDates, [day(40), day(41), day(42), day(43)]);
  });

  it('keeps an off-sale night after another one has moved', async () => {
    await ingest(play('1', day(40)), play('2', day(41)), play('3', day(42)));
    await ingest(play('1', day(40)), play('2', day(50), 'rescheduled'), play('3', day(42)));
    const [row] = await ingest(play('1', day(40)), play('2', day(50), 'rescheduled'));
    assert.deepEqual(row!.performanceDates, [day(40), day(42), day(50)]);
  });

  it('follows a night moved too far to be grouped with the rest', async () => {
    const band = (id: string, date: string, status?: string) => tmEvent(id, date, { status });
    const [first] = await ingest(band('1', day(40)), band('2', day(41)), band('3', day(42)));
    const watched = await save(first!.id, { date: day(42) });
    const [row, ...rest] = await ingest(band('1', day(40)), band('2', day(41)), band('3', day(100), 'rescheduled'));
    assert.equal(rest.length, 0);
    assert.deepEqual(row!.performanceDates, [day(40), day(41), day(100)]);
    assert.equal(await watched(), day(100));
  });

  it('does not list the last nights of a run a second time', async () => {
    const band = (id: string, date: string) => tmEvent(id, date);
    await ingest(band('1', day(40)), band('2', day(41)), band('3', day(42)));
    const [row, ...rest] = await ingest(band('2', day(41)), band('3', day(42)));
    assert.equal(rest.length, 0);
    assert.deepEqual(row!.performanceDates, [day(40), day(41), day(42)]);
  });

  it('waits for the new date of a postponed night of a run', async () => {
    await ingest(play('1', day(40)), play('2', day(41)), play('3', day(42)));
    const [waiting] = await ingest(play('1', day(40)), play('2', day(300), 'postponed'), play('3', day(42)));
    assert.deepEqual(waiting!.performanceDates, [day(40), day(41), day(42)]);
    const [row] = await ingest(play('1', day(40)), play('2', day(60), 'rescheduled'), play('3', day(42)));
    assert.deepEqual(row!.performanceDates, [day(40), day(42), day(60)]);
  });

  it('moves a whole festival', async () => {
    const fest = (id: string, date: string, status?: string) => tmEvent(id, date, { name: 'Outside Lands Music Festival', status });
    const [first] = await ingest(fest('1', day(40)), fest('2', day(41)), fest('3', day(42)));
    assert.equal(first!.kind, 'festival');
    const watched = await save(first!.id, { kind: 'festival', date: day(40), endDate: day(42) });

    const [moved, ...rest] = await ingest(
      fest('1', day(70), 'rescheduled'),
      fest('2', day(71), 'rescheduled'),
      fest('3', day(72), 'rescheduled'),
    );
    assert.equal(rest.length, 0);
    assert.deepEqual(dates(moved), [day(70), day(70), day(72), [day(70), day(71), day(72)]]);
    assert.equal(await watched(), day(70));
    const [show] = await db.select().from(shows).where(eq(shows.userId, USER));
    assert.equal(show!.endDate, day(72));
  });

  it('leaves a watched festival alone when only more days are listed', async () => {
    const fest = (id: string, date: string) => tmEvent(id, date, { name: 'Outside Lands Music Festival' });
    const [first] = await ingest(fest('1', day(40)), fest('2', day(41)));
    await save(first!.id, { kind: 'festival', date: day(40), endDate: day(41) });
    await ingest(fest('1', day(40)), fest('2', day(41)), fest('next', day(350)));
    const [show] = await db.select().from(shows).where(eq(shows.userId, USER));
    assert.deepEqual([show!.date, show!.endDate], [day(40), day(41)]);
  });

  it('keeps the length of a festival that is listed as one pass', async () => {
    const pass = (date: string) => tmEvent('pass', date, { name: 'Outside Lands Music Festival' });
    const [first] = await ingest(pass(day(40)));
    await save(first!.id, { kind: 'festival', date: day(40), endDate: day(42) });
    await ingest(pass(day(75)));
    const [show] = await db.select().from(shows).where(eq(shows.userId, USER));
    assert.deepEqual([show!.date, show!.endDate], [day(75), day(77)]);
  });

  it('does not move a festival when other days of it go on sale', async () => {
    const pass = (id: string, date: string, status?: string) => tmEvent(id, date, { name: 'Outside Lands Music Festival', status });
    const [first] = await ingest(pass('3day', day(40)));
    // As the merging of festival rows leaves it.
    await db.update(announcements).set({ productionName: first!.headliner }).where(eq(announcements.id, first!.id));
    await save(first!.id, { kind: 'festival', date: day(40), endDate: day(42) });
    const [row, ...rest] = await ingest(pass('sat', day(41)), pass('sat-vip', day(41)));
    assert.equal(rest.length, 0);
    assert.deepEqual(row!.performanceDates, [day(40), day(41)]);
    const [show] = await db.select().from(shows).where(eq(shows.userId, USER));
    assert.deepEqual([show!.date, show!.endDate], [day(40), day(42)]);
  });

  it('keeps a festival listed when more passes for the same day appear', async () => {
    const pass = (id: string) => tmEvent(id, day(40), { name: 'Outside Lands Music Festival' });
    const [first] = await ingest(pass('a'));
    await db.update(announcements).set({ productionName: first!.headliner }).where(eq(announcements.id, first!.id));
    const rows = await ingest(pass('a'), pass('b'), pass('c'));
    assert.deepEqual(rows.map((r) => r.id), [first!.id]);
  });

  it('keeps a complete run apart from a rescheduled show by the same act', async () => {
    const band = (id: string, date: string, status?: string) => tmEvent(id, date, { status });
    const nights = [band('1', day(40)), band('2', day(41)), band('3', day(42))];
    await ingest(...nights);
    const rows = await ingest(...nights, band('other', day(200), 'rescheduled'));
    assert.deepEqual(rows.map((r) => r.performanceDates!.length).sort(), [1, 3]);
  });

  it('moves a night of a run while its VIP package trails behind', async () => {
    const nights = (second: string, vip: string, status?: string) => [
      play('1', day(40)),
      play('2', second, status),
      play('2-vip', vip),
      play('3', day(42)),
    ];
    await ingest(...nights(day(41), day(41)));
    const [row, ...rest] = await ingest(...nights(day(50), day(41), 'rescheduled'));
    assert.equal(rest.length, 0);
    assert.deepEqual(row!.performanceDates, [day(40), day(42), day(50)]);
    const [again] = await ingest(...nights(day(50), day(41), 'rescheduled'));
    assert.deepEqual(again!.performanceDates, [day(40), day(42), day(50)], 'the package does not bring the old night back');
  });

  it('moves a night of a run that was stored under its VIP package', async () => {
    await ingest(play('1', day(40)), play('2-a-vip', day(41)), play('2-show', day(41)), play('3', day(42)));
    const listed = [play('1', day(40)), play('2-show', day(50), 'rescheduled'), play('3', day(42))];
    assert.deepEqual((await ingest(...listed))[0]!.performanceDates, [day(40), day(42), day(50)]);
  });

  it('moves a festival with only one pass still listed', async () => {
    const pass = (id: string, date: string, status?: string) => tmEvent(id, date, { name: 'Outside Lands Music Festival', status });
    const [first] = await ingest(pass('a', day(40)), pass('b', day(40)));
    assert.equal(first!.sourceEventId, null);
    const watched = await save(first!.id, { kind: 'festival', date: day(40), endDate: day(40) });
    const [moved, ...rest] = await ingest(pass('a', day(75), 'rescheduled'));
    assert.equal(rest.length, 0);
    assert.deepEqual(moved!.performanceDates, [day(75)]);
    assert.equal(await watched(), day(75));
  });

  it('keeps the whole lineup of a festival when one day is still listed', async () => {
    const dayPass = (id: string, date: string, acts: string[]) => {
      const event = tmEvent(id, date, { name: 'Outside Lands Music Festival' });
      event._embedded!.attractions = acts.map((name) => ({ id: `${P}-${name}`, name }));
      return event;
    };
    const saturday = dayPass('sat', day(41), ['Moved Date Act C', 'Moved Date Act D']);
    const [first] = await ingest(dayPass('fri', day(40), ['Moved Date Act A', 'Moved Date Act B']), saturday);
    assert.equal(first!.support!.length, 4);
    const [row, ...rest] = await ingest(saturday);
    assert.equal(rest.length, 0);
    assert.deepEqual(row!.support, first!.support);
    assert.deepEqual(row!.supportPerformerIds, first!.supportPerformerIds);
  });
});
