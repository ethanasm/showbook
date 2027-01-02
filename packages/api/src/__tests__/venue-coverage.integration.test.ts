/** The coverage card on a venue's page, a suggested listing, and a date for a show saved without one. */
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, inArray } from 'drizzle-orm';
import {
  announcements,
  db,
  listedPerformances,
  listedProductions,
  listingReads,
  performances,
  showAnnouncementLinks,
  shows,
  userVenueFollows,
  venueListingSuggestions,
  venueScrapeRuns,
  venues,
} from '@showbook/db';
import { addDays, SUGGESTIONS_PER_PERSON } from '@showbook/shared';
import { venueCoverage } from '../venue-coverage';
import { setShowDate } from '../undated-show';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'b05b0097';
const SOURCE = `${PREFIX}-site`;
const ID = (name: string) => fakeUuid(PREFIX, name);
const USER = `${PREFIX}-reader`;
const OTHER = `${PREFIX}-other`;
const saved = { ...process.env };
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const today = new Date().toISOString().slice(0, 10);
const day = (n: number) => addDays(today, n);
const api = callerFor(USER);

const clean = async () => {
  await db.delete(listingReads).where(eq(listingReads.source, SOURCE));
  await db.delete(listedProductions).where(eq(listedProductions.source, SOURCE));
  await db.delete(userVenueFollows).where(inArray(userVenueFollows.userId, [USER, OTHER]));
  await db.delete(venueListingSuggestions).where(inArray(venueListingSuggestions.userId, [USER, OTHER]));
  await db.delete(announcements).where(inArray(announcements.id, [ID('run'), ID('other-run')]));
  await cleanupByPrefix(PREFIX);
};

before(clean);
after(clean);
beforeEach(async () => {
  process.env.SHOW_ALERTS = 'on';
  await clean();
  await createTestUser(USER);
  await createTestUser(OTHER);
  for (const name of ['hall', 'club']) await createTestVenue({ id: ID(name), name: `${PREFIX} ${name}`, city: 'Berkeley' });
  await db.update(venues).set({ timeZone: 'America/Los_Angeles', ticketmasterVenueId: null }).where(inArray(venues.id, [ID('hall'), ID('club')]));
});
afterEach(() => { process.env = { ...saved }; });

const readFromSite = (level: 'performances' | 'productions', hours: number) =>
  db.insert(listingReads).values({ source: SOURCE, lastReadAt: ago(hours), venueId: ID('hall'), officialUrl: 'https://hall.example/shows/', level });

async function listed(n: number, room: string | null, localDate = day(n)) {
  const [production] = await db
    .insert(listedProductions)
    .values({ source: SOURCE, url: `https://hall.example/${n}`, title: `Play ${n}`, firstSeenAt: ago(1), lastSeenAt: ago(1) })
    .returning();
  const [row] = await db
    .insert(listedPerformances)
    .values({ productionId: production!.id, sourceId: `${n}`, localDate, localTime: '19:00', timeZone: 'America/Los_Angeles', status: 'scheduled', room, firstSeenAt: ago(1), lastSeenAt: ago(1) })
    .returning();
  await db.insert(performances).values({ source: SOURCE, sourceId: row!.id, venueId: ID('hall'), localDate, localTime: '19:00' });
  return row!.id;
}

describe('a show on another stage, for the map', () => {
  it('leaves the presenter’s pin and says where it is, saved or not', async () => {
    await db.update(venues).set({ latitude: 37.5, longitude: -122.5 }).where(eq(venues.id, ID('hall')));
    await db.insert(userVenueFollows).values({ userId: USER, venueId: ID('hall') });
    const run = { runStart: day(1), runEnd: day(30), shownVenueId: ID('hall'), firstSeenAt: ago(1), lastSeenAt: ago(1), source: SOURCE };
    for (const [name, room, roomAddress] of [['run', 'Other Stage', '1 Side Street'], ['other-run', 'Studio', null]] as const) {
      await db.insert(listedProductions).values({ ...run, id: ID(name), url: `https://hall.example/${name}`, title: name, room, roomAddress });
      await db.insert(announcements).values({ id: ID(name), venueId: ID('hall'), kind: 'theatre', headliner: name, productionName: name, showDate: day(1), runStartDate: day(1), runEndDate: day(30), onSaleStatus: 'on_sale', source: 'scraped' });
      await createTestShow({ id: ID(`saved-${name}`), userId: USER, venueId: ID('hall'), kind: 'theatre', state: 'ticketed', date: day(2) });
      await db.update(shows).set({ listedProductionId: ID(name), productionName: name }).where(eq(shows.id, ID(`saved-${name}`)));
    }
    const on = async () =>
      [await api.shows.listForMap(), await api.discover.mapFeed()].map((rows) =>
        rows.map((r) => [r.headlinerName, r.venue.latitude, r.venue.longitude, r.place]).sort());
    const inside = ['other-run', 37.5, -122.5, undefined];
    const away = ['run', null, null, { name: 'Other Stage', address: '1 Side Street' }];
    assert.deepEqual(await on(), [[inside, away], [inside, away]]);

    // Moved by hand, and with the screens off.
    await db.update(shows).set({ venueId: ID('club') }).where(eq(shows.id, ID('saved-run')));
    assert.equal((await api.shows.listForMap()).find((r) => r.id === ID('saved-run'))!.place, undefined);
    delete process.env.SHOW_ALERTS;
    assert.deepEqual((await on())[1], [inside, ['run', 37.5, -122.5, undefined]]);
  });
});

describe('how well a venue is covered', () => {
  it('says nothing while the screens are off', async () => {
    delete process.env.SHOW_ALERTS;
    assert.equal(await api.venues.coverage({ venueId: ID('hall') }), null);
    await assert.rejects(api.venues.suggestListing({ venueId: ID('hall'), url: 'https://hall.example' }), { code: 'NOT_FOUND' });
  });

  it('is manual when nobody is asked', async () => {
    const card = await api.venues.coverage({ venueId: ID('hall') });
    assert.deepEqual(card, {
      level: 'manual', source: null, checkedAt: null, delayed: false, waiting: false, counts: true, timeZone: 'America/Los_Angeles',
      officialUrl: null, room: null, place: null, places: null, suggestion: null,
    });
    await assert.rejects(api.venues.coverage({ venueId: ID('nowhere') }), { code: 'NOT_FOUND' });
  });

  it('comes from its own website, and is late after two days without losing what it said', async () => {
    await readFromSite('performances', 3);
    await listed(5, 'Creativity Theater');
    const card = (await api.venues.coverage({ venueId: ID('hall') }))!;
    assert.equal(card.level, 'performances');
    assert.equal(card.source, 'official');
    assert.equal(card.officialUrl, 'https://hall.example/shows/');
    assert.equal(card.delayed, false);
    assert.equal(card.room, 'Creativity Theater');
    const later = await venueCoverage(db, USER, ID('hall'), new Date(Date.now() + 46 * HOUR));
    assert.equal(later.delayed, true);
    assert.equal(later.officialUrl, 'https://hall.example/shows/');
  });

  it('only names a room when everything ahead is in it', async () => {
    await readFromSite('performances', 3);
    await listed(1, 'Old Room', day(-9));
    await listed(5, 'Creativity Theater');
    assert.equal((await api.venues.coverage({ venueId: ID('hall') }))!.room, 'Creativity Theater');
    await listed(6, 'Main Stage');
    assert.equal((await api.venues.coverage({ venueId: ID('hall') }))!.room, null);
  });

  it('keeps run dates apart from exact performances', async () => {
    await readFromSite('productions', 3);
    assert.equal((await api.venues.coverage({ venueId: ID('hall') }))!.level, 'productions');
  });

  it('comes from Ticketmaster, as of the newest answer about a show still to come', async () => {
    await db.update(venues).set({ ticketmasterVenueId: `${PREFIX}-tm` }).where(eq(venues.id, ID('club')));
    const read = async () => (await api.venues.coverage({ venueId: ID('club') }))!;
    assert.deepEqual([(await read()).source, (await read()).checkedAt, (await read()).delayed, (await read()).waiting], ['ticketmaster', null, false, true]);
    await db.insert(performances).values([
      { source: 'ticketmaster', sourceId: `${PREFIX}-past`, venueId: ID('club'), localDate: day(-3), lastSeenAt: ago(1) },
      { source: 'ticketmaster', sourceId: `${PREFIX}-next`, venueId: ID('club'), localDate: day(3), lastSeenAt: ago(60) },
    ]);
    const unasked = await read();
    assert.deepEqual([unasked.delayed, unasked.waiting], [false, true], 'nobody follows it, so nobody asks');
    await api.venues.follow({ venueId: ID('club') });
    const card = await read();
    assert.deepEqual([card.delayed, card.waiting], [true, false]);
    assert.ok(Math.abs(card.checkedAt!.getTime() - ago(60).getTime()) < 60_000);
    assert.equal(card.officialUrl, null, 'none is made up');
  });

  it('counts an admin’s calendar page once it has been read, for as long as it is read every few days', async () => {
    const config = { type: 'llm', url: 'https://club.example/calendar', frequencyDays: 7, savedAt: ago(200).toISOString() };
    await db.update(venues).set({ scrapeConfig: config }).where(eq(venues.id, ID('club')));
    await db.insert(venueScrapeRuns).values([
      { venueId: ID('club'), status: 'error', startedAt: ago(2), completedAt: ago(2) },
      { venueId: ID('club'), status: 'success', startedAt: ago(300), completedAt: ago(300) },
    ]);
    assert.equal((await api.venues.coverage({ venueId: ID('club') }))!.level, 'manual', 'that was the page before this one');
    await db.insert(venueScrapeRuns).values({ venueId: ID('club'), status: 'success', startedAt: ago(150), completedAt: ago(150) });
    const card = (await api.venues.coverage({ venueId: ID('club') }))!;
    assert.deepEqual([card.level, card.officialUrl, card.delayed], ['performances', 'https://club.example/calendar', false]);
  });

  it('says how many active venues are taken on Free', async () => {
    Object.assign(process.env, { BILLING_MODE: 'test', ACCESS_POLICY: 'enforce' });
    await db.insert(userVenueFollows).values({ userId: USER, venueId: ID('club') });
    assert.deepEqual((await api.venues.coverage({ venueId: ID('hall') }))!.places, { active: 1, max: 1 });
    // The one set aside stays followed, and no longer counts.
    await api.venues.follow({ venueId: ID('hall'), replacing: ID('club') });
    const counts = async (name: string) => (await api.venues.coverage({ venueId: ID(name) }))!.counts;
    assert.deepEqual([await counts('hall'), await counts('club')], [true, false]);
  });
});

describe('a suggested listing', () => {
  it('is kept for one person, and a second one replaces it', async () => {
    await api.venues.suggestListing({ venueId: ID('hall'), url: ' https://hall.example/whats-on ' });
    await api.venues.suggestListing({ venueId: ID('hall'), url: 'https://hall.example/season' });
    assert.equal((await api.venues.coverage({ venueId: ID('hall') }))!.suggestion, 'https://hall.example/season');
    assert.equal((await callerFor(OTHER).venues.coverage({ venueId: ID('hall') }))!.suggestion, null);
    assert.equal(await db.$count(venueListingSuggestions, eq(venueListingSuggestions.userId, USER)), 1);
    assert.equal((await api.venues.coverage({ venueId: ID('hall') }))!.level, 'manual', 'it changes nothing about the venue');
  });

  it('must be a page anyone could open', async () => {
    for (const url of ['http://hall.example', 'https://me:pw@hall.example', 'https://localhost/x', 'javascript:alert(1)', 'hall.example', '']) {
      await assert.rejects(api.venues.suggestListing({ venueId: ID('hall'), url }), { code: 'BAD_REQUEST' }, url);
    }
    await assert.rejects(api.venues.suggestListing({ venueId: ID('nowhere'), url: 'https://hall.example' }), { code: 'NOT_FOUND' });
  });

  it('stops at the most one person can keep', async () => {
    await db.insert(venueListingSuggestions).values(
      Array.from({ length: SUGGESTIONS_PER_PERSON }, (_, n) => ({ userId: USER, venueName: `Gone ${n}`, url: 'https://gone.example/' })),
    );
    await assert.rejects(api.venues.suggestListing({ venueId: ID('hall'), url: 'https://hall.example' }), { code: 'BAD_REQUEST' });
  });
});

describe('a show saved without a date', () => {
  const SHOW = ID('show');
  async function run(opts: { first?: string; last?: string } = {}) {
    await db.insert(announcements).values({
      id: ID('run'), venueId: ID('hall'), kind: 'theatre', headliner: 'Rent', productionName: 'Rent', source: 'scraped',
      sourceEventId: `${PREFIX}-run`, showDate: opts.first ?? day(-20), runStartDate: opts.first ?? day(-20), runEndDate: opts.last ?? day(40),
      onSaleStatus: 'on_sale', ticketUrl: 'https://hall.example/rent',
    });
    await createTestShow({ id: SHOW, userId: USER, venueId: ID('hall'), state: 'watching' });
    await db.update(shows).set({ date: null }).where(eq(shows.id, SHOW));
    await db.insert(showAnnouncementLinks).values({ showId: SHOW, announcementId: ID('run') });
  }
  const performance = (name: string, n: number, more: Partial<typeof performances.$inferInsert> = {}) =>
    db.insert(performances).values({
      id: ID(name), source: 'ticketmaster', sourceId: `${PREFIX}-${name}`, venueId: ID('hall'), announcementId: ID('run'),
      localDate: day(n), localTime: '19:30', timeZone: 'America/Los_Angeles', startsAt: new Date(Date.now() + n * 24 * HOUR), ...more,
    });
  const row = async () => (await db.select().from(shows).where(eq(shows.id, SHOW)))[0]!;

  it('knows only the run, and takes a date and time from a ticket', async () => {
    await run();
    const facts = (await api.sales.undated({ showId: SHOW }))!;
    assert.deepEqual(facts, { runStart: day(-20), runEnd: day(40), zone: 'PT', officialUrl: 'https://hall.example/rent', place: null, choices: [] });
    for (const [date, message] of [[day(41), /inside this run/], [day(-2), /passed/]] as const) {
      await assert.rejects(api.sales.setDate({ showId: SHOW, choice: { date, time: '19:00' } }), message);
    }
    assert.equal((await row()).date, null);
    const choice = { date: day(9), time: '19:00' };
    await api.sales.setDate({ showId: SHOW, choice });
    await api.sales.setDate({ showId: SHOW, choice });
    const after = await row();
    assert.equal(after.date, day(9));
    assert.equal(after.performanceId, null, 'it isn’t a performance we know');
    assert.deepEqual(after.sourceRefs, { startTime: '19:00', startTimeTyped: true });
    assert.equal((await api.shows.detail({ showId: SHOW })).clock?.start, '19:00');
    assert.equal(await api.sales.undated({ showId: SHOW }), null);
    await assert.rejects(api.sales.setDate({ showId: SHOW, choice: { date: day(10), time: '19:00' } }), { code: 'CONFLICT' });
  });

  it('offers the performances its listing names, without those that started or were called off', async () => {
    await run();
    await performance('matinee', 3, { localTime: '14:00' });
    await performance('evening', 3);
    await performance('off', 4, { status: 'cancelled' });
    await performance('started', 0, { startsAt: ago(1) });
    const facts = (await api.sales.undated({ showId: SHOW }))!;
    assert.deepEqual(facts.choices.map((c) => [c.localDate, c.localTime]), [[day(3), '14:00'], [day(3), '19:30']]);
    await assert.rejects(api.sales.setDate({ showId: SHOW, choice: { performanceId: ID('off') } }), /no longer listed/);
    await api.sales.setDate({ showId: SHOW, choice: { performanceId: ID('evening') } });
    const after = await row();
    assert.deepEqual([after.date, after.performanceId], [day(3), ID('evening')]);
    await api.sales.setDate({ showId: SHOW, choice: { performanceId: ID('evening') } });
  });

  it('is one person’s, and a performance of another show can’t be put on it', async () => {
    await run();
    await db.insert(performances).values({
      id: ID('another-place'), source: 'ticketmaster', sourceId: `${PREFIX}-elsewhere`, venueId: ID('club'), localDate: day(3), localTime: '19:00', timeZone: 'UTC', startsAt: new Date(Date.now() + 72 * HOUR),
    });
    await assert.rejects(api.sales.setDate({ showId: SHOW, choice: { performanceId: ID('another-place') } }), { code: 'BAD_REQUEST' });
    await assert.rejects(callerFor(OTHER).sales.undated({ showId: SHOW }), { code: 'NOT_FOUND' });
    await assert.rejects(callerFor(OTHER).sales.setDate({ showId: SHOW, choice: { date: day(3), time: '19:00' } }), { code: 'NOT_FOUND' });
    delete process.env.SHOW_ALERTS;
    assert.equal(await api.sales.undated({ showId: SHOW }), null);
    await assert.rejects(api.sales.setDate({ showId: SHOW, choice: { date: day(3), time: '19:00' } }), { code: 'NOT_FOUND' });
  });

  it('two at once give it one date', async () => {
    await run();
    const pick = (n: number) => setShowDate(db, USER, SHOW, { date: day(n), time: '19:00' });
    const results = await Promise.allSettled([pick(3), pick(4)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  });

  it('the same date sent twice at once is saved once, and neither is an error', async () => {
    await run();
    const pick = () => setShowDate(db, USER, SHOW, { date: day(3), time: '19:00' });
    assert.deepEqual(await Promise.all([pick(), pick()]), [{ date: day(3) }, { date: day(3) }]);
  });
});
