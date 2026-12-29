/**
 * Integration tests for the venue scraper's database side: what a scraped
 * page turns into, and which venues a nightly run checks. The page fetch and
 * the LLM are faked.
 */
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, db, sql, venues, venueScrapeRuns } from '@showbook/db';
import { desc, eq } from 'drizzle-orm';
import { runScrapers } from '@showbook/scrapers';
import { persistScrapedEvents } from '@showbook/scrapers/src/run';
import { __test as llm } from '@showbook/scrapers/src/llm';

const PREFIX = 'eea0060b';
const VENUE = `${PREFIX}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const PAGE = 'http://8.8.2.1/calendar/';

function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE FROM announcements WHERE venue_id::text LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM venues WHERE id::text LIKE ${`${PREFIX}%`}`);
}

const rows = () =>
  db.select().from(announcements).where(eq(announcements.venueId, VENUE)).orderBy(announcements.showDate);

const event = (title: string, startDate: string, endDate: string | null, url: string | null = null) => ({
  title,
  startDate,
  endDate,
  url,
  sourceQuote: title,
});

before(cleanup);
after(async () => {
  mock.restoreAll();
  llm.setClient(null);
  await cleanup();
});
beforeEach(async () => {
  await cleanup();
  await db.insert(venues).values({
    id: VENUE,
    name: `${PREFIX} Playhouse`,
    city: 'San Francisco',
    country: 'US',
    scrapeConfig: { type: 'llm', url: PAGE, frequencyDays: 7 },
  });
});

describe('persistScrapedEvents', () => {
  it('stores a run that has already opened, with its range and no invented dates', async () => {
    const created = await persistScrapedEvents(VENUE, [
      event('Rent', day(-18), day(39), 'https://x.test/rent'),
      event('Closed Show', day(-40), day(-1)),
      event('One Night', day(5), null),
    ]);
    assert.equal(created, 2);
    const [rent, oneNight] = await rows();
    assert.equal(rent!.productionName, 'Rent');
    assert.equal(rent!.headlinerPerformerId, null);
    assert.equal(rent!.showDate, day(-18));
    assert.equal(rent!.runEndDate, day(39));
    assert.equal(rent!.performanceDates, null);
    assert.equal(rent!.ticketUrl, 'https://x.test/rent');
    assert.deepEqual(oneNight!.performanceDates, [day(5)]);
  });

  it('updates an extended run instead of adding a second one', async () => {
    await persistScrapedEvents(VENUE, [event('Rent', day(-18), day(39))]);
    // The page now says only "through ...", which reads as starting today.
    const created = await persistScrapedEvents(VENUE, [event('RENT', day(0), day(60))]);
    assert.equal(created, 0);
    const all = await rows();
    assert.equal(all.length, 1);
    assert.equal(all[0]!.showDate, day(-18));
    assert.equal(all[0]!.runEndDate, day(60));
  });

  it('keeps two shows apart when only their pages differ', async () => {
    const created = await persistScrapedEvents(VENUE, [
      event('Lizard Boy', day(50), day(90), 'https://x.test/lizard-boy'),
      event('Lizard Boy', day(56), day(90), 'https://x.test/perfect-daughter'),
    ]);
    assert.equal(created, 2);
  });

  it('leaves a show Ticketmaster already announced alone', async () => {
    await db.insert(announcements).values({
      venueId: VENUE,
      kind: 'theatre',
      headliner: 'Rent',
      showDate: day(3),
      runStartDate: day(3),
      runEndDate: day(9),
      onSaleStatus: 'on_sale',
      source: 'ticketmaster',
    });
    const created = await persistScrapedEvents(VENUE, [
      event('Rent', day(1), day(20), 'https://x.test/rent'),
    ]);
    assert.equal(created, 0);
    const all = await rows();
    assert.equal(all.length, 1);
    assert.equal(all[0]!.runEndDate, day(9));
  });
});

describe('runScrapers', () => {
  let pageStatus = 200;
  let pageHtml = '<p>Rent</p>';
  let found = () => [event('Rent', day(-18), day(39))];
  before(() => {
    const realFetch = globalThis.fetch;
    mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
      if (!String(input).startsWith('http://8.8.2.1/')) return realFetch(input, init);
      if (input !== PAGE) return new Response('', { status: 404 });
      return new Response(pageHtml, {
        status: pageStatus,
        headers: { 'content-type': 'text/html' },
      });
    });
    llm.setClient({
      chat: {
        completions: {
          create: async () => ({
            choices: [
              { message: { content: JSON.stringify({ events: found() }) } },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }),
        },
      },
    });
  });

  it('scrapes a due venue, then not again until its frequency is up', async () => {
    assert.deepEqual(await runScrapers({ venueId: VENUE }), {
      attempted: 1,
      succeeded: 1,
      failed: 0,
      eventsCreated: 1,
      notDue: 0,
    });
    // Not due tonight; asking for it by id scrapes it regardless.
    const nightly = await runScrapers();
    assert.ok(nightly.notDue >= 1);
    assert.equal((await db.select().from(venueScrapeRuns).where(eq(venueScrapeRuns.venueId, VENUE))).length, 1);
    assert.equal((await runScrapers({ venueId: VENUE })).attempted, 1);
  });

  it('records a failed page and tries it again on the next run', async () => {
    pageStatus = 503;
    try {
      assert.equal((await runScrapers({ venueId: VENUE })).failed, 1);
    } finally {
      pageStatus = 200;
    }
    const [run] = await db.select().from(venueScrapeRuns).where(eq(venueScrapeRuns.venueId, VENUE));
    assert.equal(run!.status, 'error');
    assert.match(run!.errorMessage ?? '', /HTTP 503/);
    await runScrapers();
    assert.equal((await rows()).length, 1);
  });

  it('says a calendar drawn by JavaScript could not be read, but accepts an empty one', async () => {
    const lastRun = async () =>
      (
        await db
          .select()
          .from(venueScrapeRuns)
          .where(eq(venueScrapeRuns.venueId, VENUE))
          .orderBy(desc(venueScrapeRuns.startedAt))
      )[0]!;
    found = () => [];
    pageHtml = '<h1>Calendar</h1><p>Loading...</p><script>loadShows()</script>';
    assert.equal((await runScrapers({ venueId: VENUE })).failed, 1);
    assert.match((await lastRun()).errorMessage ?? '', /JavaScript/);

    pageHtml = '<h1>Calendar</h1><p>Closed until Mar 5</p>';
    assert.equal((await runScrapers({ venueId: VENUE })).succeeded, 1);
    assert.equal((await lastRun()).eventsFound, 0);
  });
});
