/**
 * From what a venue's website listed to what one person saved: the shows the
 * nightly read stored, put into Discover, and the 7 PM chosen on a day that
 * also has a 1 PM. The schedule is the plan's for Berkeley Playhouse.
 */
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, inArray, like } from 'drizzle-orm';
import {
  announcements,
  db,
  listedPerformances,
  listedProductions,
  listingReads,
  performances,
  performers,
  showAnnouncementLinks,
  showPerformers,
  shows,
  userVenueFollows,
  users,
  venues,
} from '@showbook/db';
import { appRouter, createContext } from '@showbook/api';
import { savedShows } from '@showbook/api/src/saved-show-tickets';
import type { ListingSource } from '@showbook/scrapers';
import { storeRead } from '@showbook/scrapers/src/listings/store';
import { instantInZone } from '@showbook/shared';
import { ingestVenue } from '../discover-ingest';
import { runShowsNightly } from '../shows-nightly';
import { publishListings, showsVenueListings } from '../publish-listings';

const NOW = new Date('2027-01-05T11:35:00Z');
const SOURCE: ListingSource = {
  id: 'test-venue-shows',
  indexUrl: 'https://playhouse.test/shows/',
  productionPrefix: 'https://playhouse.test/event/',
  timeZone: 'America/Los_Angeles',
  kind: 'theatre',
  venue: { name: 'Test Shows Playhouse', city: 'Berkeley', stateRegion: 'CA', country: 'US', latitude: 37.86, longitude: -122.25 },
};
const USER = 'test-venue-shows-user';
const OTHER = 'test-venue-shows-other';
const STARTS = [
  '02-19 19:00', '02-20 13:00', '02-20 19:00', '02-21 14:00', '02-26 19:00', '02-27 19:00', '02-28 14:00',
  '03-05 19:00', '03-06 19:00', '03-07 14:00', '03-12 19:00', '03-13 13:00', '03-13 19:00', '03-14 14:00',
  '03-19 19:00', '03-20 19:00', '03-21 14:00',
].map((s) => `2027-${s}`);

type Status = 'scheduled' | 'postponed' | 'cancelled';
const storeAll = (
  listed: { title: string; starts: string[]; status: Status | Record<string, Status> }[],
  at = NOW,
) =>
  storeRead(
    SOURCE,
    {
      productions: listed.map(({ title, starts, status }) => ({
        url: `https://playhouse.test/event/${title.toLowerCase().replaceAll(' ', '-')}/`,
        title,
        performances: starts.map((start) => {
          const [localDate, localTime] = start.split(' ') as [string, string];
          return {
            sourceId: `start:${localDate}T${localTime}`,
            localDate,
            localTime,
            startsAt: instantInZone(localDate, localTime, SOURCE.timeZone),
            endsAt: null,
            status: typeof status === 'string' ? status : (status[start] ?? 'scheduled'),
            room: 'Julia Morgan Theater',
            ticketUrl: 'https://tickets.test/1',
            saleStartsAt: null,
            salesOpened: true,
          };
        }),
      })),
      failed: [],
      skipped: [],
    },
    at,
  );
const store = (starts: string[], at = NOW, status: Record<string, Status> = {}) =>
  storeAll([{ title: 'Come From Away', starts, status }], at);
const publish = (at = NOW, on = true) => publishListings(at, [SOURCE], on);
const as = (id: string) =>
  appRouter.createCaller(createContext({ session: { user: { id } }, timeZone: 'America/Los_Angeles' })).discover;
const showsOf = (userId: string) => db.select().from(shows).where(eq(shows.userId, userId));
const at = (time: string) => mock.timers.setTime(Date.parse(time));

const cleanup = async () => {
  await db.delete(users).where(like(users.id, 'test-venue-shows-%'));
  const places = db.select({ id: venues.id }).from(venues).where(eq(venues.name, SOURCE.venue.name));
  for (const { id } of await places) {
    await db.delete(announcements).where(eq(announcements.venueId, id));
    await db.delete(venues).where(eq(venues.id, id));
  }
  await db.delete(listedProductions).where(eq(listedProductions.source, SOURCE.id));
  await db.delete(performers).where(inArray(performers.name, ['Test Venue Shows Act', 'Come From Away']));
};
const follow = async () => {
  const [venue] = await db.select().from(venues).where(eq(venues.name, SOURCE.venue.name));
  for (const userId of [USER, OTHER]) await db.insert(userVenueFollows).values({ userId, venueId: venue!.id }).onConflictDoNothing();
  return venue!;
};
const readOf = async () => {
  const { venueId, officialUrl, level } = (await db.select().from(listingReads).where(eq(listingReads.source, SOURCE.id)))[0]!;
  return { venueId, officialUrl, level };
};
const row = async () => (await as(USER).followedFeed({})).items;

before(cleanup);
after(cleanup);
afterEach(() => mock.timers.reset());
beforeEach(async () => {
  await cleanup();
  for (const id of [USER, OTHER]) await db.insert(users).values({ id, email: `${id}@showbook.test` });
  mock.timers.enable({ apis: ['Date'], now: NOW });
});

describe('publishListings', () => {
  it('shows nothing until it is switched on, and takes it all back when switched off', async () => {
    assert.equal(showsVenueListings({ NODE_ENV: 'production' }), false);
    await store(STARTS);
    await publish(NOW, false);
    assert.equal(await db.$count(venues, eq(venues.name, SOURCE.venue.name)), 0);

    assert.partialDeepStrictEqual(await publish(), { productions: 1, performances: 17 });
    const venue = await follow();
    assert.equal((await readOf()).venueId, venue.id, 'the venue’s page can say who lists its shows');
    const [item] = await row();
    const [evening] = (await as(USER).performances({ announcementId: item!.id })).performances;
    await as(USER).watchlist({ announcementId: item!.id, performanceId: evening!.id });

    await publish(NOW, false);
    assert.deepEqual(await row(), []);
    assert.equal((await showsOf(USER)).length, 1, 'what someone saved is theirs');
    assert.deepEqual(await readOf(), { venueId: null, officialUrl: SOURCE.indexUrl, level: 'performances' });
  });

  it('lists one production with its real performances, however often it runs', async () => {
    await store(STARTS);
    await publish();
    await store([...STARTS].reverse());
    await publish();
    const venue = await follow();
    const items = await row();
    assert.equal(items.length, 1);
    assert.partialDeepStrictEqual(items[0], {
      productionName: 'Come From Away',
      showDate: '2027-02-19',
      runEndDate: '2027-03-21',
      ticketUrl: 'https://playhouse.test/event/come-from-away/',
      listing: { performances: 17, room: 'Julia Morgan Theater' },
    });
    assert.equal(items[0]!.performanceDates!.length, 15);
    const stored = await db.select().from(performances).where(eq(performances.venueId, venue.id));
    assert.equal(stored.length, 17);
    assert.ok(stored.every((p) => p.revision === 1 && p.ticketUrl === 'https://tickets.test/1'));
    const { performances: choices } = await as(USER).performances({ announcementId: items[0]!.id });
    assert.deepEqual(choices.map((c) => `${c.localDate} ${c.localTime}`), STARTS);
  });

  it('moves on to the next real performance and never to a day without one', async () => {
    await store(STARTS);
    await publish();
    await follow();
    // Monday after the first weekend: nothing plays until Friday.
    at('2027-02-22T18:00:00Z');
    await publish(new Date());
    const [item] = await row();
    assert.partialDeepStrictEqual(item, { showDate: '2027-02-26', runStartDate: '2027-02-19', listing: { performances: 13 } });
    // Saturday at 2 PM: the matinee has started, the evening hasn't.
    at('2027-03-13T22:00:00Z');
    const { performances: choices } = await as(USER).performances({ announcementId: item!.id });
    assert.deepEqual(choices.map((c) => `${c.localDate} ${c.localTime}`), STARTS.slice(12));
  });

  it('stops offering what the venue cancelled or took down', async () => {
    await store(STARTS);
    await publish();
    await follow();
    await store(STARTS.slice(1), new Date('2027-01-06T11:35:00Z'), { [STARTS[1]!]: 'cancelled' });
    await publish();
    const [item] = await row();
    assert.partialDeepStrictEqual(item, { showDate: '2027-02-20', listing: { performances: 15 } });
    const [gone] = await db.select().from(listedPerformances).where(eq(listedPerformances.sourceId, 'start:2027-02-20T13:00'));
    const [matinee] = await db.select().from(performances).where(eq(performances.sourceId, gone!.id));
    await assert.rejects(as(USER).watchlist({ announcementId: item!.id, performanceId: matinee!.id }), /no longer listed/);
    assert.deepEqual(await showsOf(USER), []);
  });

  it('keeps the last good dates when the page lists nothing', async () => {
    await store(STARTS);
    await publish();
    await follow();
    await store([], new Date('2027-01-06T11:35:00Z'));
    await publish();
    assert.partialDeepStrictEqual(await row(), [{ showDate: '2027-02-19', runEndDate: '2027-03-21' }]);
  });

  it('takes out a production whose every performance is called off', async () => {
    const night = [STARTS[0]!];
    await store(night);
    await publish();
    await follow();
    await store(night, new Date('2027-01-06T11:35:00Z'), { [STARTS[0]!]: 'cancelled' });
    assert.partialDeepStrictEqual(await publish(), { productions: 0, removed: 1 });
    assert.deepEqual(await row(), []);
  });

  it('carries on when the last row takes a venue nobody follows with it', async () => {
    const night = STARTS[0]!;
    const two = (status: Status) => [
      { title: 'Come From Away', starts: [night], status },
      { title: 'Ragtime', starts: [STARTS[3]!], status: 'scheduled' as const },
    ];
    await storeAll(two('scheduled').slice(0, 1));
    await publish();
    const called = new Date('2027-01-06T11:35:00Z');
    await storeAll(two('cancelled').slice(0, 1), called);
    assert.partialDeepStrictEqual(await publish(called), { productions: 0, removed: 1 });
    assert.equal(await db.$count(venues, eq(venues.name, SOURCE.venue.name)), 0);

    // The same with another production to add in that very run.
    await storeAll(two('scheduled').slice(0, 1));
    await publish();
    await storeAll(two('cancelled'), called);
    assert.partialDeepStrictEqual(await publish(called), { productions: 1, removed: 1 });
    await follow();
    assert.deepEqual((await row()).map((r) => r.productionName), ['Ragtime']);
  });

  it('asks which showing a ticket is for, in Discover or not', async () => {
    await store(STARTS);
    await publish();
    await follow();
    const [item] = await row();
    const matinee = (await as(USER).performances({ announcementId: item!.id })).performances[1]!;
    await as(USER).watchlist({ announcementId: item!.id, performanceId: matinee.id });
    const twoThatDay = async () => (await savedShows(db, USER, ['2027-02-20'])).map((s) => s.twoThatDay);
    assert.deepEqual(await twoThatDay(), [true]);
    await publish(NOW, false);
    assert.deepEqual(await twoThatDay(), [true]);
  });

  it('gives way to a run that Ticketmaster lists later, saved shows included', async () => {
    await store(STARTS);
    await publish();
    const venue = await follow();
    const [ours] = await row();
    const show = await as(USER).watchlist({ announcementId: ours!.id, performanceId: null });
    await db.update(venues).set({ ticketmasterVenueId: 'test-venue-shows-tm' }).where(eq(venues.id, venue.id));
    const events = ['2027-02-19', '2027-02-20', '2027-02-21'].map((date, i) => ({
      id: `test-venue-shows-${i}`,
      name: 'Come From Away',
      url: 'https://www.ticketmaster.com/test',
      dates: { start: { localDate: date, localTime: '19:00:00' }, status: { code: 'onsale' } },
      classifications: [{ primary: true, segment: { id: 'KZFzniwnSyZfZ7v7na', name: 'Arts & Theatre' }, genre: { id: 'g', name: 'Musical' } }],
      _embedded: {
        venues: [{ id: 'test-venue-shows-tm', name: SOURCE.venue.name, city: { name: 'Berkeley' }, country: { name: 'US', countryCode: 'US' } }],
        attractions: [{ id: 'test-venue-shows-act', name: 'Come From Away' }],
      },
    }));
    const [realFetch, realKey] = [globalThis.fetch, process.env.TICKETMASTER_API_KEY];
    process.env.TICKETMASTER_API_KEY = 'test';
    globalThis.fetch = (async () =>
      Response.json({ _embedded: { events }, page: { size: 200, totalElements: 3, totalPages: 1, number: 0 } })) as typeof fetch;
    try {
      await ingestVenue(venue.id);
    } finally {
      globalThis.fetch = realFetch;
      if (realKey === undefined) delete process.env.TICKETMASTER_API_KEY;
      else process.env.TICKETMASTER_API_KEY = realKey;
    }
    const [untouched] = await db.select().from(announcements).where(eq(announcements.id, ours!.id));
    assert.partialDeepStrictEqual(untouched, { ticketUrl: 'https://playhouse.test/event/come-from-away/', runEndDate: '2027-03-21' });

    const tm = await db.select().from(performances).where(and(eq(performances.venueId, venue.id), eq(performances.source, 'ticketmaster')));
    assert.equal(tm.length, 3);
    assert.ok(tm.every((p) => p.announcementId !== ours!.id), 'their performances are on their row');

    assert.partialDeepStrictEqual(await publish(), { duplicates: 1, removed: 1 });
    const [theirs, ...others] = await row();
    assert.equal(others.length, 0);
    assert.notEqual(theirs!.id, ours!.id);
    assert.deepEqual(await as(USER).watchedAnnouncementIds(), [theirs!.id]);
    assert.partialDeepStrictEqual(await showsOf(USER), [{ id: show.id }]);
  });

  it('knows the saved shows again when it comes back', async () => {
    await store(STARTS);
    await publish();
    await follow();
    const [item] = await row();
    const [first] = (await as(USER).performances({ announcementId: item!.id })).performances;
    const mine = await as(USER).watchlist({ announcementId: item!.id, performanceId: first!.id });
    const theirs = await as(OTHER).watchlist({ announcementId: item!.id, performanceId: null });
    // The same title at another date is another show.
    const [older] = await db
      .insert(shows)
      .values({ userId: OTHER, kind: 'theatre', state: 'past', venueId: item!.venueId, date: '2019-03-01', productionName: 'Come From Away' })
      .returning();
    await publish(NOW, false);
    await publish();
    assert.deepEqual(await as(USER).watchedAnnouncementIds(), [item!.id]);
    assert.deepEqual(await as(OTHER).watchedAnnouncementIds(), [item!.id]);
    assert.equal(await db.$count(showAnnouncementLinks, eq(showAnnouncementLinks.showId, older!.id)), 0);
    await as(USER).watchlist({ announcementId: item!.id, performanceId: first!.id });
    await as(OTHER).watchlist({ announcementId: item!.id, performanceId: first!.id });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ id: mine.id }]);
    assert.partialDeepStrictEqual((await showsOf(OTHER)).filter((s) => s.id !== older!.id), [
      { id: theirs.id, performanceId: first!.id },
    ]);
    assert.equal((await showsOf(OTHER)).length, 2);
  });

  it('keeps a saved show whose night was put off, wherever its row has gone', async () => {
    const night = [STARTS[0]!];
    const later = new Date('2027-01-06T11:35:00Z');
    for (const how of ['called off', 'switched off', 'Ticketmaster'] as const) {
      await cleanup();
      for (const id of [USER, OTHER]) await db.insert(users).values({ id, email: `${id}@showbook.test` });
      at(NOW.toISOString());
      await store(night);
      await publish();
      const venue = await follow();
      const [item] = await row();
      const [only] = (await as(USER).performances({ announcementId: item!.id })).performances;
      await as(USER).watchlist({ announcementId: item!.id, performanceId: only!.id });
      if (how === 'switched off') await publish(NOW, false);
      if (how === 'Ticketmaster') {
        await db.insert(announcements).values({
          venueId: venue.id, kind: 'theatre', headliner: 'Come From Away', showDate: '2027-02-19',
          onSaleStatus: 'on_sale', source: 'ticketmaster',
        });
        await publish();
      }
      await store(night, later, { [STARTS[0]!]: 'postponed' });
      await publish(later, how !== 'switched off');
      const [stored] = await db.select().from(performances).where(eq(performances.id, only!.id));
      assert.partialDeepStrictEqual(stored, { status: 'postponed', revision: 2 }, how);
      at('2027-02-25T12:00:00Z');
      await runShowsNightly(new Date());
      assert.equal((await showsOf(USER)).length, 1, how);
    }
  });

  it('links one show each, so removing it leaves one added by hand', async () => {
    await store(STARTS);
    await publish();
    await follow();
    const [item] = await row();
    const [first] = (await as(USER).performances({ announcementId: item!.id })).performances;
    await as(USER).watchlist({ announcementId: item!.id, performanceId: first!.id });
    const [byHand] = await db
      .insert(shows)
      .values({
        userId: USER, kind: 'theatre', state: 'watching', venueId: item!.venueId, date: '2027-02-26',
        productionName: 'Come From Away', notes: 'with Sam', createdAt: new Date('2026-12-01T00:00:00Z'),
      })
      .returning();
    await publish();
    // Also when the row went and came back.
    await publish(NOW, false);
    await publish();
    await as(USER).unwatchlist({ announcementId: item!.id });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ id: byHand!.id, notes: 'with Sam' }]);
    assert.equal((await showsOf(USER)).length, 1);
    await publish();
    assert.deepEqual(await as(USER).watchedAnnouncementIds(), [], 'nor is it taken for the one removed');
  });

  it('leaves it to Ticketmaster when that has the same production', async () => {
    await store(STARTS);
    await publish();
    const venue = await follow();
    await db.insert(announcements).values({
      venueId: venue.id, kind: 'theatre', headliner: 'Come from Away', showDate: '2027-02-19', runEndDate: '2027-03-21',
      onSaleStatus: 'on_sale', source: 'ticketmaster',
    });
    assert.partialDeepStrictEqual(await publish(), { productions: 0, duplicates: 1, removed: 1 });
    assert.deepEqual((await row()).map((i) => i.headliner), ['Come from Away']);
  });
});

describe('saving a performance', () => {
  const saved = async () => {
    await store(STARTS);
    await publish();
    await follow();
    const [item] = await row();
    const { performances: choices } = await as(USER).performances({ announcementId: item!.id });
    const pick = (day: string, time: string) => choices.find((c) => c.localDate === day && c.localTime === time)!.id;
    return { id: item!.id, matinee: pick('2027-02-20', '13:00'), evening: pick('2027-02-20', '19:00') };
  };
  const detail = (showId: string) =>
    appRouter.createCaller(createContext({ session: { user: { id: USER } }, timeZone: null })).shows.detail({ showId });

  it('saves the evening, not the matinee, once, and for one person only', async () => {
    const { id, evening } = await saved();
    await Promise.all([1, 2].map(() => as(USER).watchlist({ announcementId: id, performanceId: evening })));
    const mine = await showsOf(USER);
    assert.equal(mine.length, 1);
    assert.partialDeepStrictEqual(mine[0], {
      state: 'watching', date: '2027-02-20', performanceId: evening, productionName: 'Come From Away',
    });
    assert.equal((await detail(mine[0]!.id)).showTime, '19:00');
    assert.equal(await db.$count(showPerformers, eq(showPerformers.showId, mine[0]!.id)), 0, 'a musical is not an artist');
    assert.equal((await as(USER).performances({ announcementId: id })).chosenId, evening);
    assert.equal((await as(OTHER).performances({ announcementId: id })).chosenId, null);
    assert.deepEqual(await showsOf(OTHER), []);

    // Another night's read, and the same performance.
    await store(STARTS, new Date('2027-01-06T11:35:00Z'));
    await publish();
    assert.equal((await showsOf(USER))[0]!.performanceId, evening);
  });

  it('changes its mind in place, and keeps the notes', async () => {
    const { id, matinee, evening } = await saved();
    const show = await as(USER).watchlist({ announcementId: id, performanceId: null });
    assert.partialDeepStrictEqual(show, { date: null, performanceId: null });
    await db.update(shows).set({ notes: 'aisle' }).where(eq(shows.id, show.id));
    for (const pick of [matinee, evening]) await as(USER).watchlist({ announcementId: id, performanceId: pick });
    // An installed app that knows nothing of performances.
    await as(USER).watchlist({ announcementId: id });
    assert.partialDeepStrictEqual(await showsOf(USER), [
      { id: show.id, date: '2027-02-20', performanceId: evening, notes: 'aisle' },
    ]);
    await as(USER).watchlist({ announcementId: id, performanceId: null });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ id: show.id, date: null, performanceId: null }]);
  });

  it('does not move a show that has tickets, or claim a time for another day', async () => {
    const { id, matinee, evening } = await saved();
    const show = await as(USER).watchlist({ announcementId: id, performanceId: evening });
    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, show.id));
    await as(USER).watchlist({ announcementId: id, performanceId: matinee });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ performanceId: evening, state: 'ticketed' }]);

    await as(USER).pickDate({ showId: show.id, performanceDate: '2027-02-20' });
    assert.equal((await detail(show.id)).showTime, '19:00');
    // Two that day, and nobody said which.
    await as(USER).pickDate({ showId: show.id, performanceDate: '2027-03-13' });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ date: '2027-03-13', performanceId: null }]);
    assert.equal((await detail(show.id)).showTime, null);
    // The only one of its day is the one.
    await as(USER).pickDate({ showId: show.id, performanceDate: '2027-02-28' });
    assert.equal((await detail(show.id)).showTime, '14:00');
  });

  it('follows a performance the venue moved only when it is chosen again', async () => {
    const { id, evening } = await saved();
    await as(USER).watchlist({ announcementId: id, performanceId: evening });
    await db.update(performances).set({ localDate: '2027-02-22' }).where(eq(performances.id, evening));
    assert.partialDeepStrictEqual(await as(USER).performances({ announcementId: id }), { chosenId: null, savedDate: '2027-02-20' });
    await as(USER).watchlist({ announcementId: id, performanceId: evening });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ date: '2027-02-22', performanceId: evening }]);
    assert.partialDeepStrictEqual(await as(USER).performances({ announcementId: id }), { chosenId: evening });
  });

  it('can leave the date open for a show saved for a day alone', async () => {
    const { id } = await saved();
    const show = await as(USER).watchlist({ announcementId: id, performanceId: null });
    await as(USER).pickDate({ showId: show.id, performanceDate: '2027-02-26' });
    assert.partialDeepStrictEqual(await as(USER).performances({ announcementId: id }), { chosenId: null, savedDate: '2027-02-26' });
    await as(USER).watchlist({ announcementId: id, performanceId: null });
    assert.partialDeepStrictEqual(await showsOf(USER), [{ id: show.id, date: null }]);
  });

  it('still saves the artist of a show the older calendar reader found', async () => {
    const { id } = await saved();
    const [ours] = await db.select().from(announcements).where(eq(announcements.id, id));
    const [other] = await db
      .insert(announcements)
      .values({
        venueId: ours!.venueId, kind: 'theatre', headliner: 'Test Venue Shows Act', showDate: '2027-03-25',
        onSaleStatus: 'announced', source: 'scraped', sourceEventId: 'test-venue-shows-old',
      })
      .returning();
    const show = await as(USER).watchlist({ announcementId: other!.id });
    assert.equal(await db.$count(showPerformers, eq(showPerformers.showId, show.id)), 1);
  });

  it('refuses a performance of something else', async () => {
    const { id, evening } = await saved();
    await db.update(performances).set({ announcementId: null }).where(and(eq(performances.id, evening)));
    await assert.rejects(as(USER).watchlist({ announcementId: id, performanceId: evening }), /no longer listed/);
  });
});
