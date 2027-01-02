import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  emailPicture, followedStories, nearStories, newByArea, openingStory, rangeWords,
  type FollowNotice, type Listing, type NearReader,
} from '../digest-content';

const NOW = new Date('2027-01-02T16:00:00Z'); // 8 AM in San Francisco
const SF = { lat: 37.77, lng: -122.42 };
const LA = { lat: 34.05, lng: -118.24 };
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

const reader: NearReader = {
  today: '2027-01-02',
  now: NOW,
  nextSale: new Map(),
  regions: [
    { id: 'la', cityName: 'Los Angeles', latitude: LA.lat, longitude: LA.lng, radiusMiles: 30 },
    { id: 'sf', cityName: 'San Francisco', latitude: SF.lat, longitude: SF.lng, radiusMiles: 30 },
  ],
  homeRegionId: 'sf',
  seenPerformerIds: new Set(),
};

let n = 0;
/** A show at its own venue in San Francisco whose tickets open in a week, unless said otherwise. */
function show(headliner: string, facts: Partial<Listing> = {}): Listing {
  n += 1;
  return {
    id: `a${n}`, kind: 'concert', headliner, headlinerPerformerId: `p-${headliner}`, venueId: `v${n}`, venueName: `Hall ${n}`,
    city: 'San Francisco', venueLat: SF.lat, venueLng: SF.lng, timeZone: 'America/Los_Angeles', showDate: '2027-06-05',
    runStartDate: null, runEndDate: null, performanceDates: null, onSaleDate: days(6), onSaleStatus: 'announced',
    imageUrl: null, upcomingEvents: 10, ...facts,
  };
}
const inLa = { city: 'Los Angeles', venueLat: LA.lat, venueLng: LA.lng };
const names = (listings: Listing[], facts: Partial<NearReader> = {}) => nearStories(listings, { ...reader, ...facts }).map((story) => story.name);

describe('shows near them', () => {
  it('are the ones just announced, not the ones played soonest', () => {
    const picked = names([
      show('Next week, on sale since summer', { showDate: '2027-01-09', onSaleDate: days(-150), onSaleStatus: 'on_sale', upcomingEvents: 500 }),
      show('Nobody knows since when', { showDate: '2027-01-05', onSaleDate: null, onSaleStatus: 'on_sale' }),
      show('Opened yesterday', { showDate: '2027-10-01', onSaleDate: days(-1), onSaleStatus: 'on_sale' }),
      show('Opens in March', { showDate: '2028-02-01', onSaleDate: days(70) }),
    ]);
    assert.deepEqual(picked, ['Opened yesterday', 'Opens in March']);
  });

  it('count one with only a presale ahead, before the general sale has a time', () => {
    const early = show('Early', { onSaleDate: null });
    const nextSale = new Map([[early.id, { kind: 'presale' as const, name: 'Artist presale', startsAt: days(1) }]]);
    assert.deepEqual(names([early, show('No sale known', { onSaleDate: null })], { nextSale }), ['Early']);
  });

  it("don't let a musical that stays crowd out a tour", () => {
    assert.deepEqual(names([show('Long musical', { kind: 'theatre', upcomingEvents: 1500 }), show('Stadium act', { upcomingEvents: 25 })]), ['Stadium act', 'Long musical']);
  });

  it('leave out what nobody can buy or what is no show', () => {
    const picked = names([
      show('Gone', { onSaleStatus: 'sold_out' }),
      show('Called off', { onSaleStatus: 'cancelled' }),
      ...['Osees Waitlist', 'Season Tickets 2027', 'Two-Night Bundle', 'Arena Parking', 'Weekend Pass'].map((name) => show(name)),
      show('Passion Pit'),
    ]);
    assert.deepEqual(picked, ['Passion Pit']);
  });

  it('put acts they have seen first, then bigger ones, home counting for more', () => {
    const acts = [show('Small', { upcomingEvents: 3 }), show('Away', { ...inLa, upcomingEvents: 40 }), show('Home', { upcomingEvents: 20 }), show('Seen', { upcomingEvents: null })];
    assert.deepEqual(names(acts, { seenPerformerIds: new Set(['p-Seen']) }), ['Seen', 'Home', 'Away', 'Small']);
    const huge = show('Stadium tour', { ...inLa, upcomingEvents: 400 });
    assert.equal(names([...acts, huge])[0], 'Stadium tour', 'a big one away still wins');
    assert.match(nearStories([acts[3]!], { ...reader, seenPerformerIds: new Set(['p-Seen']) })[0]!.kicker, /You’ve seen Seen/);
  });

  it('name one act once, take two a venue and stop at five', () => {
    const at = { venueId: 'arena', venueName: 'Arena' };
    assert.deepEqual(names([show('Tame Impala 360°', at), show('Tame Impala', at)]), ['Tame Impala']);
    assert.equal(names([show('Kiss', at), show('Kissing Booth', at)]).length, 2, 'only whole words');
    assert.equal(names(['A', 'B', 'C'].map((name) => show(name, at))).length, 2);
    assert.equal(names(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => show(name))).length, 5);
    const [both] = nearStories([show('Duo', { showDate: '2027-07-01', ...inLa }), show('Duo')], reader);
    assert.equal(both!.title, 'Duo in San Francisco and Los Angeles');
    assert.equal(both!.where, 'San Francisco Jun 5, Los Angeles Jul 1');
    assert.equal(both!.href, '/artists/p-Duo');
  });

  it('say how many more dates a tour has, and whose sale it is when they differ', () => {
    const cities = ['Oakland', 'San Jose', 'Napa', 'Davis', 'Fresno', 'Reno'];
    const [tour] = nearStories(cities.map((city, i) => show('Tour', { city, showDate: `2027-06-0${i + 1}`, ...(i === 0 && { onSaleDate: days(-1) }) })), reader);
    assert.equal(tour!.title, 'Tour in 6 cities');
    assert.ok(tour!.where.endsWith('Napa Jun 3 and 3 more'));
    assert.deepEqual(tour!.lines.slice(4).map((l) => l.label), ['And 2 more', 'Tickets in Oakland']);
    assert.equal(tour!.note, 'On sale now in Oakland');
  });

  it('give a run that has started the date of today', () => {
    const [run] = nearStories([show('Musical', { showDate: '2026-12-20', runStartDate: '2026-12-20', runEndDate: '2027-02-01' })], reader);
    assert.equal(run!.date, '2027-01-02');
  });
});

describe('how tickets stand', () => {
  const note = (facts: Partial<Listing>, sale?: { kind: 'public' | 'presale'; name: string | null; startsAt: Date }) => {
    const listing = show('Act', facts);
    return followedStories([], [{ ...listing, reason: 'artist' }], { ...reader, nextSale: new Map(sale ? [[listing.id, sale]] : []) })[0]!.note;
  };

  it("is the next sale to open, by the venue's clock", () => {
    assert.equal(note({}, { kind: 'presale', name: 'Artist presale', startsAt: new Date('2027-01-03T18:00:00Z') }), 'Artist presale tomorrow, 10 AM PT');
    assert.equal(note({ onSaleDate: new Date('2027-01-08T18:00:00Z') }), 'General sale Fri, Jan 8, 10 AM PT');
    assert.equal(note({ onSaleDate: new Date('2027-01-02T18:00:00Z') }), 'General sale today, 10 AM PT');
  });

  it('is open, sold out, or nothing when nobody said', () => {
    const later = { kind: 'presale' as const, name: 'VIP', startsAt: days(2) };
    assert.equal(note({ onSaleDate: days(-3), onSaleStatus: 'on_sale' }, later), 'On sale now');
    assert.equal(note({ onSaleDate: days(-3), onSaleStatus: 'sold_out' }), 'Sold out');
    assert.equal(note({ onSaleDate: null, onSaleStatus: 'on_sale' }), null);
    assert.equal(note({ onSaleDate: days(-3), onSaleStatus: 'cancelled' }), null);
  });
});

describe('who they follow', () => {
  const words = { kicker: 'A new show', title: 'Act at Hall', text: 'You follow the artist.', where: 'Jun 5 · Hall', action: 'See the show', email: { lines: [{ label: 'Saturday', value: '8 PM PT' }] } } as unknown as FollowNotice['words'];
  const notice = (id: string, listing: Listing | null, facts: Partial<FollowNotice> = {}): FollowNotice =>
    ({ id, kind: 'new_show', reasons: ['artist'], words, dates: [listing?.showDate ?? '2027-06-05'], listing, ...facts });

  it('is one story for an act, with every city, and each date leads to its own notice', () => {
    const stories = followedStories([
      notice('n1', show('Calvin Harris', { ...inLa, showDate: '2027-05-27', runEndDate: '2027-05-30' })),
      notice('n2', show('Calvin Harris', { city: 'Oakland', showDate: '2027-05-07', runEndDate: '2027-05-09' })),
    ], [], reader);
    assert.equal(stories.length, 1);
    const [story] = stories;
    assert.equal(story!.title, 'Calvin Harris in Oakland and Los Angeles');
    assert.equal(story!.kicker, 'You follow Calvin Harris');
    assert.deepEqual(story!.lines.map((l) => [l.value, l.href]), [['May 7 – 9', '/notices/n2'], ['May 27 – 30', '/notices/n1'], ['Fri, Jan 8, 8 AM PT', undefined]]);
    assert.equal(story!.href, '/artists/p-Calvin Harris');
  });

  it('puts artists before venues, and new tickets before ones long on sale', () => {
    const old = { onSaleDate: days(-90), onSaleStatus: 'on_sale' };
    const stories = followedStories([], [
      { ...show('At their venue', { upcomingEvents: 90 }), reason: 'venue' },
      { ...show('Artist, old sale', { ...old, upcomingEvents: 90 }), reason: 'artist' },
      { ...show('Artist, new sale'), reason: 'artist' },
    ], reader);
    assert.deepEqual(stories.map((s) => s.name), ['Artist, new sale', 'Artist, old sale', 'At their venue']);
    assert.match(stories[2]!.kicker, /^You follow Hall/);
  });

  it('keeps a notice in its own words, also when its listing is gone', () => {
    const [story] = followedStories([notice('n1', null)], [], reader);
    assert.deepEqual([story!.title, story!.href, story!.date], ['Act at Hall', '/notices/n1', '2027-06-05']);
    const [joined] = followedStories([notice('n2', show('Headliner'), { kind: 'support' })], [], reader);
    assert.equal(joined!.kicker, 'A new show');
  });
});

describe('the rest', () => {
  it('counts what is new in each area, home first', () => {
    const areas = newByArea([show('A'), show('B', inLa), show('C', inLa), show('D', { venueLat: null })], reader);
    assert.deepEqual(areas, [
      { name: 'San Francisco', count: 1, href: '/discover?tab=new&region=sf' },
      { name: 'Los Angeles', count: 2, href: '/discover?tab=new&region=la' },
    ]);
  });

  it('says when tickets they wait for open', () => {
    const at = (startsAt: string) => openingStory({ showId: 's1', date: '2027-06-05', listing: show('Act'), sale: { kind: 'public', name: null, startsAt: new Date(startsAt) } }, reader);
    assert.equal(at('2027-01-02T18:00:00Z').title, 'Act tickets open at 10 AM PT');
    assert.equal(at('2027-01-03T15:00:00Z').title, 'Act tickets open tomorrow at 7 AM PT');
    assert.equal(at('2027-01-02T18:00:00Z').href, '/shows/s1');
  });

  it('writes dates short, with the year only when it is far off', () => {
    assert.equal(rangeWords('2027-05-07', '2027-05-09', '2027-01-02'), 'May 7 – 9');
    assert.equal(rangeWords('2027-05-30', '2027-06-02', '2027-01-02'), 'May 30 – Jun 2');
    assert.equal(rangeWords('2028-02-01', '2028-02-01', '2027-01-02'), 'Feb 1, 2028');
  });

  it("shows only Ticketmaster's own pictures", () => {
    assert.ok(emailPicture('https://s1.ticketm.net/a.jpg'));
    for (const url of [null, 'nonsense', 'http://s1.ticketm.net/a.jpg', 'https://upload.wikimedia.org/a.jpg', 'https://s1.ticketm.net.evil.test/a.jpg']) assert.equal(emailPicture(url), null);
  });
});
