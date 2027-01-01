/**
 * The nightly reading of a venue's own website, from its pages to the
 * database. The site is a stand-in with the schedule the plan wrote down for
 * Berkeley Playhouse: 17 performances, two of them on February 20 and March
 * 13, across the March clock change. Made up from that table, not copied from
 * the site or from what the reader returned.
 */
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, asc, db, eq, listedPerformances, listedProductions, performances, sql, venues } from '@showbook/db';
import { runListings, type ListingSource } from '@showbook/scrapers';
import { checkVenueListings } from '../health-check/checks';

const SITE = 'http://8.8.3.1';
const PLAY = `${SITE}/event/play/`;
const SOURCE: ListingSource = {
  id: 'test-listings',
  indexUrl: `${SITE}/shows/`,
  productionPrefix: `${SITE}/event/`,
  timeZone: 'America/Los_Angeles',
};
const NIGHT_1 = new Date('2027-01-05T11:35:00Z');
const NIGHT_2 = new Date('2027-01-06T11:35:00Z');
const NIGHT_3 = new Date('2027-01-07T11:35:00Z');

interface Night {
  id: string;
  start: string;
  tickets: boolean;
  status?: string;
}
const EXPECTED = [
  ...['02-19', '02-26', '02-27', '03-05', '03-06', '03-12'].map((d) => `2027-${d}T19:00:00-08:00`),
  '2027-02-20T13:00:00-08:00',
  '2027-02-20T19:00:00-08:00',
  ...['02-21', '02-28', '03-07'].map((d) => `2027-${d}T14:00:00-08:00`),
  '2027-03-13T13:00:00-08:00',
  '2027-03-13T19:00:00-08:00',
  ...['03-14', '03-21'].map((d) => `2027-${d}T14:00:00-07:00`),
  ...['03-19', '03-20'].map((d) => `2027-${d}T19:00:00-07:00`),
];
const schedule = (): Night[] => EXPECTED.map((start, i) => ({ id: String(100 + i), start, tickets: true }));

let site: Map<string, Night[]>;
let broken: Set<string>;
let asked: string[];
let calendarWorks: boolean;

function respond(url: string, init: RequestInit): Response {
  const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
  if (broken.has(url)) return new Response('', { status: 503 });
  if (url === SOURCE.indexUrl) {
    return html(
      `<title>Shows</title>${[...site.keys()].map((u) => `<a href="${u}?ref=menu#top">A</a><a href="${u}">B</a>`).join('')}<a href="/donate/">Give</a>`,
    );
  }
  if (url === `${SITE}/ajax` && init.method === 'POST') {
    if (!calendarWorks) return html('0');
    const form = init.body as URLSearchParams;
    const nights = [...site.values()][Number(form.get('event'))]!;
    return html(
      JSON.stringify({
        events: nights.map((n) => ({
          id: n.id,
          start: String(Date.parse(n.start) / 1000),
          tickets: n.tickets ? `https://tickets.test/?a::b=${n.id}` : '',
          buytext: 'Buy Tickets',
        })),
      }),
    );
  }
  const nights = site.get(url);
  if (!nights) return new Response('', { status: 404 });
  const event = (n: Night) => ({
    '@type': 'Event',
    name: 'Play',
    startDate: n.start,
    eventStatus: `https://schema.org/${n.status ?? 'EventScheduled'}`,
    location: { '@type': 'Place', name: 'Main Room' },
  });
  return html(
    `<meta property="og:title" content="Play">${[...nights, ...nights].reverse().map((n) => `<script type="application/ld+json">${JSON.stringify(event(n))}</script>`).join('')}
    <div vem-admin-url="${SITE}/ajax" vem-calendar-id="1" vem-event="${[...site.keys()].indexOf(url)}"></div>`,
  );
}

const cleanup = () => db.delete(listedProductions).where(eq(listedProductions.source, SOURCE.id));
const rows = () =>
  db
    .select({ url: listedProductions.url, p: listedPerformances })
    .from(listedPerformances)
    .innerJoin(listedProductions, eq(listedProductions.id, listedPerformances.productionId))
    .where(eq(listedProductions.source, SOURCE.id))
    .orderBy(asc(listedPerformances.startsAt))
    .then((all) => all.map((r) => ({ url: r.url, ...r.p })));
const read = (at: Date) => runListings(at, [SOURCE]);
const count = async () => {
  const [row] = await db.execute<Record<string, number>>(
    sql`select (select count(*)::int from ${announcements}) a, (select count(*)::int from ${venues}) v, (select count(*)::int from ${performances}) p`,
  );
  return row;
};

before(cleanup);
after(cleanup);
afterEach(() => mock.restoreAll());
beforeEach(async () => {
  await cleanup();
  site = new Map([[PLAY, schedule()]]);
  broken = new Set();
  asked = [];
  calendarWorks = true;
  // The reader waits two seconds between requests to one site.
  mock.method(globalThis, 'setTimeout', (run: () => void) => (queueMicrotask(run), 0));
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    asked.push(url);
    return respond(url, init);
  });
});

describe('runListings', () => {
  it('stores one production with its 17 performances, and shows them to no one', async () => {
    const catalog = await count();
    const result = await read(NIGHT_1);
    assert.deepEqual(result, { sources: 1, failed: 0, dropped: 0, newPerformances: 17, ticketsOpened: 0 });

    const found = await rows();
    assert.equal(new Set(found.map((r) => r.url)).size, 1);
    assert.deepEqual(
      found.map((r) => r.startsAt!.getTime()),
      EXPECTED.map((s) => Date.parse(s)).sort((a, b) => a - b),
    );
    assert.deepEqual(
      found.map((r) => `${r.localDate}T${r.localTime}`),
      EXPECTED.map((s) => s.slice(0, 19)).sort(),
    );
    assert.equal(new Set(found.map((r) => r.localDate)).size, 15);
    assert.ok(found.every((r) => r.room === 'Main Room' && r.ticketUrl!.endsWith(r.sourceId)));
    assert.ok(found.every((r) => r.ticketsSeenAt!.getTime() === r.firstSeenAt.getTime() && r.saleStartsAt === null));
    assert.deepEqual(await count(), catalog, 'announcements, venues and performances are untouched');
    assert.ok(asked.every((url) => url.startsWith(SITE)), asked.join());
  });

  it('adds nothing when the same pages are read again', async () => {
    await read(NIGHT_1);
    const before = await rows();
    site.get(PLAY)!.reverse();
    assert.equal((await read(NIGHT_2)).newPerformances, 0);
    assert.deepEqual(
      (await rows()).map(({ lastSeenAt, ...r }) => (assert.deepEqual(lastSeenAt, NIGHT_2), r)),
      before.map(({ lastSeenAt: _, ...r }) => r),
    );
  });

  it('notes the night tickets opened, an added show and a moved one', async () => {
    const nights = site.get(PLAY)!;
    const evening = nights.find((n) => n.start === '2027-02-20T19:00:00-08:00')!;
    evening.tickets = false;
    await read(NIGHT_1);
    assert.equal((await rows()).find((r) => r.sourceId === evening.id)!.ticketsSeenAt, null);

    evening.tickets = true;
    nights[0]!.start = '2027-02-19T20:00:00-08:00';
    nights.push({ id: '200', start: '2027-03-22T19:00:00-07:00', tickets: false });
    assert.deepEqual(await read(NIGHT_2), { sources: 1, failed: 0, dropped: 0, newPerformances: 1, ticketsOpened: 1 });

    const found = await rows();
    assert.equal(found.length, 18);
    assert.deepEqual(found.find((r) => r.sourceId === evening.id)!.ticketsSeenAt, NIGHT_2);
    assert.equal(found.find((r) => r.sourceId === nights[0]!.id)!.localTime, '20:00:00');
    assert.equal((await read(NIGHT_3)).ticketsOpened, 0);
  });

  it('follows a show whose id the site changed', async () => {
    await read(NIGHT_1);
    for (const night of site.get(PLAY)!) night.id = `new-${night.id}`;
    assert.equal((await read(NIGHT_2)).newPerformances, 0);
    const found = await rows();
    assert.equal(found.length, 17);
    assert.ok(found.every((r) => r.sourceId.startsWith('new-') && r.firstSeenAt.getTime() === NIGHT_1.getTime()));
  });

  it('keeps everything when the site is down, its calendar breaks or the shows vanish', async () => {
    await read(NIGHT_1);
    const before = await rows();

    broken.add(SOURCE.indexUrl);
    assert.equal((await read(NIGHT_2)).failed, 1);
    broken.clear();
    calendarWorks = false;
    assert.equal((await read(NIGHT_2)).dropped, 0);
    calendarWorks = true;
    site.set(PLAY, []);
    assert.equal((await read(NIGHT_2)).dropped, 1);
    site.clear();
    assert.equal((await read(NIGHT_2)).dropped, 1);

    assert.deepEqual(await rows(), before);
    assert.ok((await rows()).every((r) => r.status === 'scheduled'));
  });

  it('stores a cancellation only when the site says so', async () => {
    await read(NIGHT_1);
    site.get(PLAY)![0]!.status = 'EventCancelled';
    site.get(PLAY)!.splice(1, 1);
    await read(NIGHT_2);
    const found = await rows();
    assert.deepEqual(found.filter((r) => r.status === 'cancelled').map((r) => r.sourceId), ['100']);
    assert.deepEqual(found.find((r) => r.sourceId === '101')!.lastSeenAt, NIGHT_1);
  });

  it('reads the other productions when one page fails', async () => {
    const other = `${SITE}/event/other/`;
    site.set(other, [{ id: '300', start: '2027-05-21T19:00:00-07:00', tickets: true }]);
    broken.add(PLAY);
    assert.equal((await read(NIGHT_1)).newPerformances, 1);
    assert.deepEqual((await rows()).map((r) => r.url), [other]);
  });
});

describe('checkVenueListings', () => {
  const check = (at: Date) => checkVenueListings([SOURCE], at);

  it('warns when a venue was never read or not for two days', async () => {
    assert.match((await check(NIGHT_1)).summary, /never/);
    await read(NIGHT_1);
    assert.equal((await check(NIGHT_2)).status, 'ok');
    assert.equal((await check(new Date('2027-01-08T11:35:00Z'))).status, 'warn');
  });
});
