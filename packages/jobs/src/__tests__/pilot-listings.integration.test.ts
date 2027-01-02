/**
 * Two kinds of site from their pages to what one person sees: a theatre that
 * says only from when to when a production runs, sometimes on another stage,
 * and a club with one page of nights. Both are stand-ins.
 */
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { eq, inArray, isNotNull, like } from 'drizzle-orm';
import {
  announcements, db, listedPerformances, listedProductions, listingReads, performances, performers, showNotices, showPerformers, shows, userPerformerFollows, userRegions, userVenueFollows, users, venues,
} from '@showbook/db';
import { appRouter, createContext, getNotice, readFeed } from '@showbook/api';
import { runListings, type ListingSource } from '@showbook/scrapers';
import { findNotices } from '../find-notices';
import { publishListings } from '../publish-listings';

const P = 'test-pilot';
const USER = `${P}-user`;
const SITE = 'http://8.8.3.2';
const THEATRE: ListingSource = {
  id: `${P}-theatre`, site: 'runs', pilot: true, indexUrl: `${SITE}/`, productionPrefix: `${SITE}/`, timeZone: 'America/Los_Angeles', kind: 'theatre',
  venue: { name: 'Test Pilot Theatre', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.79, longitude: -122.41 },
};
const CLUB: ListingSource = {
  id: `${P}-club`, site: 'ticketweb', pilot: true, indexUrl: `${SITE}/club/`, productionPrefix: `${SITE}/tm-event/`, timeZone: 'America/Los_Angeles', kind: 'concert',
  venue: { name: 'Test Pilot Club', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.78, longitude: -122.44 },
};
const NOW = new Date('2027-01-05T14:35:00Z');
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const saved = { ...process.env };

interface Run { title: string; run: string; room?: string }
interface Night { title: string; day: string; label?: string; acts?: string[]; time?: string }
let runs: Record<string, Run>;
let nights: Record<string, Night>;
let down: boolean;
let asked: string[];

function respond(url: string): Response {
  const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
  asked.push(url);
  if (down) return new Response('', { status: 503 });
  if (url === THEATRE.indexUrl) {
    return html(['2020-2021-season/old', ...Object.keys(runs)].map((path) => `<a href="/${path}/">A</a>`).join('') + '<a href="/donate/">Give</a>');
  }
  if (url === CLUB.indexUrl) {
    return html(Object.entries(nights).map(([slug, { title, day, label = 'Buy Tickets', acts = [], time = '8:00 PM' }]) => `
      <div class="tw-event-item"><i class="tw-day-of-week">${day.split(' ')[0]}</i><i class="tw-event-date">${day.split(' ')[1]}</i>
      <div class="tw-name"><a href="/tm-event/${slug}/">${title}</a></div><div class="tw-attractions">${acts.map((a) => `<span>${a}</span>`).join('')}</div>
      <i class="tw-event-time">Show: ${time}</i><a class="tw-buy-tix-btn" href="https://tickets.test/${slug}">${label}</a></div>`).join('') || '<p>Nothing</p>');
  }
  const found = runs[url.slice(SITE.length + 1, -1)];
  if (!found) return new Response('', { status: 404 });
  const room = found.room ?? THEATRE.venue.name;
  return html(`<h1>${found.title}</h1><div class="playdescription"><h2>${found.run}</h2><h4 class="location">${room}</h4></div>
    <div class="buytickets"><a href="https://tickets.test/">Buy Tickets</a><p>${room} • <a href="https://maps.test/">221 4th Street</a></p></div>`);
}

const api = () => appRouter.createCaller(createContext({ session: { user: { id: USER } }, timeZone: 'America/Los_Angeles' }));
const night = async (at: Date, on = true) => {
  mock.timers.setTime(at.getTime());
  await runListings(at, [THEATRE, CLUB]);
  return publishListings(at, [THEATRE, CLUB], on);
};
const venueOf = async (source: ListingSource) => (await db.select().from(venues).where(eq(venues.name, source.venue.name)))[0]!;
const follow = async (source: ListingSource) => {
  const { id } = await venueOf(source);
  await db.insert(userVenueFollows).values({ userId: USER, venueId: id, followedAt: new Date('2026-12-01T00:00:00Z') }).onConflictDoNothing();
  return id;
};
const feed = async () => (await api().discover.followedFeed({})).items;
const listing = async (title: string) => (await feed()).find((item) => item.headliner === title);

const cleanup = async () => {
  await db.delete(users).where(eq(users.id, USER));
  for (const source of [THEATRE, CLUB]) {
    for (const { id } of await db.select({ id: venues.id }).from(venues).where(eq(venues.name, source.venue.name))) {
      await db.delete(announcements).where(eq(announcements.venueId, id));
      await db.delete(venues).where(eq(venues.id, id));
    }
    await db.delete(listedProductions).where(eq(listedProductions.source, source.id));
    await db.delete(listingReads).where(eq(listingReads.source, source.id));
  }
  await db.delete(performers).where(like(performers.name, 'Pilot %'));
};

before(cleanup);
after(cleanup);
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  process.env = { ...saved };
});
beforeEach(async () => {
  await cleanup();
  process.env.SHOW_ALERTS = 'on';
  process.env.VENUE_PILOT = `${THEATRE.id},${CLUB.id}`;
  await db.insert(users).values({ id: USER, email: `${USER}@showbook.test` });
  runs = {
    '2026-2027-season/rent': { title: 'Pilot Rent', run: 'December 11, 2026 – February 6, 2027' },
    '2026-2027-season/daughter': { title: 'Pilot Daughter', run: 'February 25 – April 3, 2027', room: 'Creativity Theater' },
  };
  nights = {
    a: { title: 'Pilot Act', day: 'Sun 1.17', acts: ['Pilot Opener'] },
    b: { title: 'Pilot Full', day: 'Tue 2.9', label: 'SOLD OUT' },
  };
  down = false;
  asked = [];
  mock.timers.enable({ apis: ['Date'], now: NOW });
  // The reader waits two seconds between requests to one site.
  mock.method(globalThis, 'setTimeout', (run: () => void) => (queueMicrotask(run), 0));
  mock.method(globalThis, 'fetch', async (url: string | URL) => respond(String(url)));
});

describe('a theatre that names only its runs', () => {
  it('lists each from its first to its last day, and never a performance', async () => {
    assert.partialDeepStrictEqual(await night(NOW), { productions: 4, performances: 2 });
    assert.ok(!asked.some((url) => url.includes('2020-2021')), 'old seasons are left alone');
    const venueId = await follow(THEATRE);
    const rent = (await listing('Pilot Rent'))!;
    assert.partialDeepStrictEqual(rent, {
      runStartDate: '2026-12-11', runEndDate: '2027-02-06', performanceDates: null, onSaleStatus: 'on_sale', ticketUrl: `${SITE}/2026-2027-season/rent/`,
    });
    assert.equal(rent.listing, undefined, 'nothing to choose from');
    assert.equal(rent.room, THEATRE.venue.name);
    assert.equal(await db.$count(performances, eq(performances.venueId, venueId)), 0);
    const card = (await api().venues.coverage({ venueId }))!;
    assert.partialDeepStrictEqual(card, { level: 'productions', source: 'official', officialUrl: THEATRE.indexUrl, delayed: false, room: null, place: null });

    const show = await api().discover.watchlist({ announcementId: rent.id });
    assert.partialDeepStrictEqual(show, { date: null, performanceId: null, state: 'watching', productionName: 'Pilot Rent' });
    assert.partialDeepStrictEqual(await api().sales.undated({ showId: show.id }), {
      runStart: '2026-12-11', runEnd: '2027-02-06', choices: [], place: null, officialUrl: `${SITE}/2026-2027-season/rent/`,
    });
  });

  it('sends people to the stage it plays on, with a date or without', async () => {
    await night(NOW);
    await follow(THEATRE);
    const play = (await listing('Pilot Daughter'))!;
    assert.equal(play.room, 'Creativity Theater');
    const place = { name: 'Creativity Theater', address: '221 4th Street' };
    const show = await api().discover.watchlist({ announcementId: play.id });
    assert.deepEqual((await api().sales.undated({ showId: show.id }))!.place, place);
    await assert.rejects(api().sales.setDate({ showId: show.id, choice: { date: '2027-04-04', time: '19:30' } }), /inside this run/);
    await api().sales.setDate({ showId: show.id, choice: { date: '2027-03-06', time: '19:30' } });
    const evening = await api().shows.detail({ showId: show.id });
    assert.deepEqual([evening.date, evening.showTime, evening.place], ['2027-03-06', '19:30', place]);
    assert.deepEqual((await api().shows.list({})).find((s) => s.id === show.id)!.place, place, 'the lists know the stage too');
    const [actor] = await db.insert(performers).values({ name: 'Pilot Actor' }).returning({ id: performers.id });
    await db.insert(showPerformers).values({ showId: show.id, performerId: actor!.id, role: 'cast', sortOrder: 0 });
    assert.deepEqual((await api().performers.userShows({ performerId: actor!.id })).map((s) => s.place), [place], "an actor's page too");
    const found = (await api().search.global({ query: 'creativity' })).shows;
    assert.deepEqual(found.map((s) => [s.id, s.venueName]), [[show.id, 'Creativity Theater']], 'search finds it by its stage and says so');
    assert.deepEqual((await api().search.global({ query: 'pilot theatre daughter' })).shows.map((s) => s.id), [show.id]);
    assert.deepEqual((await api().venues.userShows({ venueId: show.venueId })).find((s) => s.id === show.id)!.place, place);

    process.env.SCHEDULE_CHANGES = 'on';
    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, show.id));
    const { url } = await api().schedule.subscribe();
    const calendar = (await readFeed(db, /([a-z2-7]{24})\.ics$/.exec(url)![1]!, NOW))!.replace(/\r\n /g, '');
    assert.match(calendar, /^SUMMARY:Pilot Daughter @ Creativity Theater\r?$/m);
    assert.match(calendar, /^LOCATION:Creativity Theater\\, 221 4th Street\\, San Francisco\\, CA/m);

    await api().shows.update({
      showId: show.id, kind: 'theatre', headliner: { name: 'Pilot Daughter' }, productionName: 'Pilot Daughter', date: '2027-03-06',
      venue: { name: CLUB.venue.name, city: 'San Francisco', stateRegion: 'CA', country: 'US' },
    });
    const moved = await api().shows.detail({ showId: show.id });
    assert.deepEqual([moved.venueId, moved.place], [(await venueOf(CLUB)).id, null], 'its owner moved it to another venue');

    // Once Rent is over everything left is there.
    delete runs['2026-2027-season/rent'];
    await night(later(40));
    const { venueId } = (await db.select().from(listingReads).where(eq(listingReads.source, THEATRE.id)))[0]!;
    assert.partialDeepStrictEqual(await api().venues.coverage({ venueId: venueId! }), { room: 'Creativity Theater', place });
  });

  it('keeps what it knew when the site stops answering, and says how old that is', async () => {
    await night(NOW);
    const venueId = await follow(THEATRE);
    down = true;
    await night(later(3));
    assert.ok(await listing('Pilot Rent'));
    assert.partialDeepStrictEqual(await api().venues.coverage({ venueId }), { delayed: true, checkedAt: NOW });
    // A menu without any season is a page we misread.
    down = false;
    runs = {};
    await night(later(4));
    assert.ok(await listing('Pilot Rent'));
    assert.partialDeepStrictEqual(await api().venues.coverage({ venueId }), { delayed: true, checkedAt: NOW });
  });

  it('follows a run that is extended, and keeps one the site no longer links', async () => {
    await night(NOW);
    await follow(THEATRE);
    runs['2026-2027-season/rent']!.run = 'December 11, 2026 – February 20, 2027';
    delete runs['2026-2027-season/daughter'];
    await night(later(1));
    assert.equal((await listing('Pilot Rent'))!.runEndDate, '2027-02-20');
    assert.partialDeepStrictEqual(await listing('Pilot Daughter'), { runStartDate: '2027-02-25', runEndDate: '2027-04-03' });
  });
});

describe('a club with one page of nights', () => {
  it('takes nothing for gone when an entry can’t be told', async () => {
    await night(NOW);
    await follow(CLUB);
    nights.a!.title = '';
    await night(later(1));
    const gone = await db.$count(listedPerformances, isNotNull(listedPerformances.missingSince));
    assert.equal(gone, 0);
    assert.ok(await listing('Pilot Act'));
  });

  it('lists each night, and watching one saves that performance without a question', async () => {
    const [act, opener] = await db.insert(performers).values([{ name: 'Pilot Act' }, { name: 'Pilot Opener' }]).returning();
    await night(NOW);
    const venueId = await follow(CLUB);
    const item = (await listing('Pilot Act'))!;
    assert.partialDeepStrictEqual(item, {
      kind: 'concert', productionName: null, showDate: '2027-01-17', support: ['Pilot Opener'], headlinerPerformerId: act!.id, supportPerformerIds: [opener!.id], onSaleStatus: 'on_sale',
    });
    assert.equal(item.listing, undefined, 'one night, so nothing to choose');
    assert.equal((await listing('Pilot Full'))!.onSaleStatus, 'sold_out');
    assert.partialDeepStrictEqual(await api().venues.coverage({ venueId }), { level: 'performances', source: 'official', room: null });
    const show = await api().discover.watchlist({ announcementId: item.id });
    assert.equal(show.date, '2027-01-17');
    assert.ok(show.performanceId);
    assert.equal((await api().shows.detail({ showId: show.id })).showTime, '20:00');
    assert.equal((await api().discover.watchlist({ announcementId: item.id })).id, show.id, 'sent twice');
  });

  it('takes out a night that moved to another venue, and keeps what was saved', async () => {
    await night(NOW);
    await follow(CLUB);
    const show = await api().discover.watchlist({ announcementId: (await listing('Pilot Act'))!.id });
    nights.a!.label = 'SHOW MOVED TO CASTRO';
    await night(later(1));
    assert.equal(await listing('Pilot Act'), undefined);
    assert.equal(await db.$count(shows, eq(shows.id, show.id)), 1);
  });

  it('moves with a new date, as the same night', async () => {
    await night(NOW);
    await follow(CLUB);
    const before = (await listing('Pilot Act'))!;
    nights.a!.day = 'Mon 1.18';
    await night(later(1));
    assert.partialDeepStrictEqual(await listing('Pilot Act'), { id: before.id, showDate: '2027-01-18', performanceDates: ['2027-01-18'] });
  });

  it('leaves out what Ticketmaster lists that day at that time, whatever it calls it', async () => {
    await night(NOW);
    const venueId = await follow(CLUB);
    const [theirs] = await db.insert(announcements).values({
      venueId, kind: 'concert', headliner: 'Pilot Act: The Tour', showDate: '2027-01-17', onSaleStatus: 'on_sale', source: 'ticketmaster', sourceEventId: `${P}-tm`,
    }).returning();
    await db.insert(performances).values({ source: 'ticketmaster', sourceId: `${P}-tm`, venueId, announcementId: theirs!.id, localDate: '2027-01-17', localTime: '20:00' });
    assert.partialDeepStrictEqual(await night(later(1)), { duplicates: 1, removed: 1 });
    assert.deepEqual((await feed()).filter((item) => item.venueId === venueId).map((item) => item.headliner).sort(), ['Pilot Act: The Tour', 'Pilot Full']);
  });
});

describe('a saved show whose listing leaves Discover', () => {
  const place = { name: 'Creativity Theater', address: '221 4th Street' };
  const save = async () => {
    await night(NOW);
    const venueId = await follow(THEATRE);
    const item = (await listing('Pilot Daughter'))!;
    const show = await api().discover.watchlist({ announcementId: item.id });
    await api().sales.setDate({ showId: show.id, choice: { date: '2027-03-06', time: '19:30' } });
    const placeNow = async () => (await api().shows.detail({ showId: show.id })).place;
    assert.deepEqual(await placeNow(), place);
    return { venueId, item, show, placeNow };
  };

  it('keeps its stage while they are off, and is the same show when they are back', async () => {
    const { item, show, placeNow } = await save();
    await night(later(1), false);
    assert.equal(await listing('Pilot Daughter'), undefined);
    assert.deepEqual(await placeNow(), place);
    await night(later(2));
    assert.deepEqual(await placeNow(), place);
    assert.equal((await api().discover.watchlist({ announcementId: item.id })).id, show.id);
  });

  it('keeps its stage when Ticketmaster lists the run', async () => {
    const { venueId, placeNow } = await save();
    await db.insert(announcements).values({
      venueId, kind: 'theatre', headliner: 'Pilot Daughter', productionName: 'Pilot Daughter', showDate: '2027-02-25', runStartDate: '2027-02-25', runEndDate: '2027-04-03',
      onSaleStatus: 'on_sale', source: 'ticketmaster', sourceEventId: `${P}-run`,
    });
    assert.partialDeepStrictEqual(await night(later(1)), { duplicates: 1, removed: 1 });
    assert.deepEqual(await placeNow(), place);
  });
});

describe('a night that Ticketmaster lists after the club did', () => {
  const ticketmaster = async (venueId: string, performerIds: { act: string; opener: string }, date: string, at: Date) => {
    const [row] = await db.insert(announcements).values({
      venueId, kind: 'concert', headliner: 'Pilot Act: The Tour', headlinerPerformerId: performerIds.act, support: ['Pilot Opener'], supportPerformerIds: [performerIds.opener],
      showDate: date, onSaleStatus: 'on_sale', source: 'ticketmaster', sourceEventId: `${P}-${date}`, discoveredAt: at,
    }).returning();
    await db.insert(performances).values({ source: 'ticketmaster', sourceId: `${P}-${date}`, venueId, announcementId: row!.id, localDate: date, localTime: '20:00', firstSeenAt: at });
  };
  const notices = () => db.select().from(showNotices).where(eq(showNotices.userId, USER));

  it('isn’t news again, whether it was there all along or told the day before', async () => {
    const opener = (await db.insert(performers).values({ name: 'Pilot Opener' }).returning())[0]!.id;
    await db.insert(userRegions).values({ userId: USER, cityName: 'San Francisco', latitude: 37.78, longitude: -122.44, radiusMiles: 30, active: true });
    await db.insert(userPerformerFollows).values({ userId: USER, performerId: opener, followedAt: new Date('2026-12-01T00:00:00Z') });
    await night(NOW);
    const venueId = await follow(CLUB);
    const tell = (at: Date) => findNotices(new Date(at.getTime() + 600_000), true, { userIds: [USER], venueIds: [venueId] });
    await tell(NOW);
    nights.c = { title: 'Pilot New', day: 'Wed 2.10', acts: ['Pilot Opener'] };
    await night(later(1));
    await tell(later(1));
    assert.deepEqual((await notices()).map((row) => row.title), ['Pilot New']);

    const act = (await db.insert(performers).values({ name: 'Pilot Act' }).returning())[0]!.id;
    await ticketmaster(venueId, { act, opener }, '2027-01-17', later(2));
    assert.partialDeepStrictEqual(await night(later(2)), { duplicates: 1, removed: 1 });
    await tell(later(2));
    assert.deepEqual((await notices()).map((row) => row.title), ['Pilot New'], 'nor is who opens');
    await ticketmaster(venueId, { act, opener }, '2027-02-10', later(2));
    assert.partialDeepStrictEqual(await night(later(2)), { duplicates: 2, removed: 1 });
    await tell(later(2));
    assert.deepEqual((await notices()).map((row) => row.title), ['Pilot New']);

    // One that the club doesn't have is.
    await ticketmaster(venueId, { act, opener }, '2027-03-10', later(3));
    await night(later(3));
    await tell(later(3));
    assert.deepEqual((await notices()).flatMap((row) => row.dates).sort(), ['2027-02-10', '2027-03-10']);
  });

  it('is news for who follows the artist, when the club’s title didn’t name them', async () => {
    const [named, unnamed] = await db.insert(performers).values([{ name: 'Pilot Act' }, { name: 'Pilot Full Band' }]).returning();
    await db.insert(userRegions).values({ userId: USER, cityName: 'San Francisco', latitude: 37.78, longitude: -122.44, radiusMiles: 30, active: true });
    await db.insert(userPerformerFollows).values([named!, unnamed!].map(({ id }) => ({ userId: USER, performerId: id, followedAt: new Date('2026-12-01T00:00:00Z') })));
    await night(NOW);
    const { id: venueId } = await venueOf(CLUB);
    const tell = (at: Date) => findNotices(new Date(at.getTime() + 600_000), true, { userIds: [USER], venueIds: [venueId] });
    await tell(NOW);
    await ticketmaster(venueId, { act: named!.id, opener: named!.id }, '2027-01-17', later(2));
    await ticketmaster(venueId, { act: unnamed!.id, opener: unnamed!.id }, '2027-02-09', later(2));
    await night(later(2));
    await tell(later(2));
    assert.deepEqual((await notices()).map(({ kind, reasons, dates }) => ({ kind, reasons, dates })), [{ kind: 'new_show', reasons: ['artist'], dates: ['2027-02-09'] }]);
  });

  it('isn’t news at another time that day, nor for a night inside a theatre’s run', async () => {
    await night(NOW);
    const venueIds = [await follow(CLUB), await follow(THEATRE)];
    const tell = (at: Date) => findNotices(new Date(at.getTime() + 600_000), true, { userIds: [USER], venueIds });
    await tell(NOW);
    const [club] = await db.insert(announcements).values({
      venueId: venueIds[0]!, kind: 'concert', headliner: 'Pilot Act', showDate: '2027-01-17', onSaleStatus: 'on_sale', source: 'ticketmaster', sourceEventId: `${P}-other-time`, discoveredAt: later(2),
    }).returning();
    await db.insert(performances).values({ source: 'ticketmaster', sourceId: `${P}-other-time`, venueId: venueIds[0]!, announcementId: club!.id, localDate: '2027-01-17', localTime: '19:00', firstSeenAt: later(2) });
    const dates = ['2027-01-20', '2027-01-21', '2027-02-10'];
    const [run] = await db.insert(announcements).values({
      venueId: venueIds[1]!, kind: 'theatre', headliner: 'Pilot Rent', productionName: 'Pilot Rent', showDate: dates[0]!, runStartDate: dates[0], runEndDate: dates[2], performanceDates: dates,
      onSaleStatus: 'on_sale', source: 'ticketmaster', sourceEventId: `${P}-run`, discoveredAt: later(2),
    }).returning();
    await db.insert(performances).values(dates.map((date) => ({
      source: 'ticketmaster', sourceId: `${P}-${date}`, venueId: venueIds[1]!, announcementId: run!.id, localDate: date, localTime: '20:00', firstSeenAt: later(2),
    })));
    assert.partialDeepStrictEqual(await night(later(2)), { duplicates: 2, removed: 2 });
    await tell(later(2));
    // The site's run ends on February 6.
    assert.deepEqual((await notices()).map(({ kind, title, dates }) => ({ kind, title, dates })), [{ kind: 'extension', title: 'Pilot Rent', dates: ['2027-02-10'] }]);
  });
});

describe('a pilot', () => {
  it('is out of sight where it isn’t named', async () => {
    await night(NOW);
    const venueId = await follow(THEATRE);
    delete process.env.VENUE_PILOT;
    await publishListings(later(1), [THEATRE, CLUB], true);
    assert.deepEqual((await feed()).filter((item) => item.venueId === venueId), []);
    assert.partialDeepStrictEqual(await api().venues.coverage({ venueId }), { level: 'manual', source: null });
  });

  it('is news only for what came after the first read', async () => {
    const [opener] = await db.insert(performers).values({ name: 'Pilot Opener' }).returning();
    await db.insert(userPerformerFollows).values({ userId: USER, performerId: opener!.id, followedAt: new Date('2026-12-01T00:00:00Z') });
    await night(NOW);
    const venueIds = [await follow(THEATRE), await follow(CLUB)];
    const tell = (at: Date) => findNotices(at, true, { userIds: [USER], venueIds });
    await tell(new Date(NOW.getTime() + 600_000));
    assert.deepEqual(await db.select().from(showNotices).where(eq(showNotices.userId, USER)), [], 'it had all been there');

    runs['2026-2027-season/pi'] = { title: 'Pilot Pi', run: 'April 16 – June 19, 2027', room: 'Creativity Theater' };
    nights.c = { title: 'Pilot New', day: 'Wed 2.10' };
    await night(later(1));
    await tell(new Date(later(1).getTime() + 600_000));
    const made = await db.select().from(showNotices).where(inArray(showNotices.venueId, venueIds));
    assert.deepEqual(made.map((row) => [row.title, row.kind]).sort(), [['Pilot New', 'new_show'], ['Pilot Pi', 'new_show']]);
    const { words } = (await getNotice(db, USER, made.find((row) => row.title === 'Pilot Pi')!.id, later(1)))!;
    assert.match(words!.where, /^Apr 16 – Jun 19, 2027 · Creativity Theater/);
    assert.equal(words!.action, 'See the dates');
  });
});
