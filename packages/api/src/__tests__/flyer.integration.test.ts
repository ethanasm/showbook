/**
 * A scanned flyer: what is kept of it, what the person is asked, and putting a
 * listed performance on a watch with no date. Acceptance case 02B, R3.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like } from 'drizzle-orm';
import { announcements, db, listedProductions, performances, shows, users } from '@showbook/db';
import { cleanFlyer } from '../flyer';
import { recordPerformance } from '../performances';
import { callerFor, cleanupByPrefix, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'ef680009';
const PLAYHOUSE = fakeUuid(PREFIX, 'playhouse');
const BRAVA = fakeUuid(PREFIX, 'brava');
const BRAVA_NAME = `${PREFIX} Brava Theater Center`;
const TITLE = `${PREFIX} Rent`;
const DAY = '2031-03-06';
const SF = 'San Francisco';
const FLYER = { title: TITLE, date: DAY, venue: BRAVA_NAME, city: SF, time: null };

async function setUp(name: string) {
  const userId = `${PREFIX}-${name}`;
  await createTestUser(userId);
  const api = callerFor(userId);
  /** The run at the Playhouse, watched with no date. */
  const watch = async (more: Partial<typeof shows.$inferInsert> = {}) => {
    const [row] = await db
      .insert(shows)
      .values({
        userId, venueId: PLAYHOUSE, kind: 'theatre', state: 'watching', date: null, productionName: TITLE,
        notes: 'Ask Jules about the run.', ...more,
      })
      .returning({ id: shows.id });
    return row!.id;
  };
  const show = async (id: string) => (await db.select().from(shows).where(eq(shows.id, id)))[0]!;
  return { userId, api, watch, show };
}

let announcementId: string;
const list = (localTime: string, more: { localDate?: string; sourceId?: string } = {}) =>
  recordPerformance(db, {
    source: PREFIX, sourceId: more.sourceId ?? localTime, venueId: BRAVA, announcementId, localDate: more.localDate ?? DAY, localTime,
    timeZone: 'America/Los_Angeles',
  });

const cleanup = async () => {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
  await db.delete(listedProductions).where(eq(listedProductions.source, PREFIX));
  await cleanupByPrefix(PREFIX);
};

describe('a flyer', () => {
  before(async () => {
    await cleanup();
    await createTestVenue({ id: PLAYHOUSE, name: `${PREFIX} SF Playhouse`, city: SF });
    await createTestVenue({ id: BRAVA, name: BRAVA_NAME, city: SF });
    // A venue nobody has a show at any more is deleted, and linking moves the last one away.
    await createTestUser(`${PREFIX}-keeper`);
    await db.insert(shows).values({ userId: `${PREFIX}-keeper`, venueId: PLAYHOUSE, kind: 'theatre', state: 'past', date: '2020-01-01', productionName: 'Hair' });
    announcementId = fakeUuid(PREFIX, 'run');
    await db.insert(announcements).values({
      id: announcementId, venueId: BRAVA, kind: 'theatre', headliner: TITLE, productionName: TITLE, showDate: DAY, onSaleStatus: 'on_sale',
      source: 'ticketmaster', sourceEventId: `${PREFIX}-run`,
    });
  });
  after(cleanup);

  it('keeps what is printed and leaves the rest empty', () => {
    const none = { month_day: null, year: null, time: null, venue: null, city: null };
    const flyer = cleanFlyer({
      title: '  RENT \n', kind: 'theatre', link: 'http://plain.test',
      stops: [
        { ...none, month_day: '03-06', venue: 'Brava Theater Center', city: SF },
        { ...none, month_day: '03-06', venue: 'BRAVA Theater Center', city: SF },
        { ...none, month_day: '02-30', year: '27', time: '25:00', city: 'Oakland' },
        none,
      ],
    });
    assert.deepEqual(flyer, {
      title: 'RENT', kind: 'theatre', link: null, onPass: false,
      stops: [
        { monthDay: '03-06', year: null, time: null, venue: 'Brava Theater Center', city: SF },
        { monthDay: null, year: null, time: null, venue: null, city: 'Oakland' },
      ],
    });
  });

  it('finds the undated run in that city only, and the listing once there is one', async () => {
    const { api, watch, show } = await setUp('run');
    const id = await watch();
    const review = await api.enrichment.reviewFlyer(FLYER);
    assert.deepEqual([review.step, review.shows.map((s) => s.id), review.listings], ['run', [id], []]);
    const oakland = await api.enrichment.reviewFlyer({ ...FLYER, venue: 'Oakland Theater', city: 'Oakland' });
    assert.deepEqual([oakland.step, oakland.shows, oakland.listings], ['new', [], []]);

    const listed = await list('19:30');
    const later = await api.enrichment.reviewFlyer(FLYER);
    assert.deepEqual(later.listings.map((l) => [l.id, l.time, l.venueName]), [[listed.id, '19:30', BRAVA_NAME]]);
    // Another room or start on the flyer is another performance.
    assert.deepEqual((await api.enrichment.reviewFlyer({ ...FLYER, venue: 'Curran' })).listings, []);
    assert.deepEqual((await api.enrichment.reviewFlyer({ ...FLYER, time: '14:00' })).listings, []);
    // Looking changed nothing.
    assert.deepEqual([(await show(id)).date, (await show(id)).performanceId], [null, null]);

    const input = { showId: id, performanceId: listed.id, link: 'https://brava.test/rent' };
    assert.deepEqual(await api.enrichment.linkFlyer(input), { result: 'linked' });
    const linked = await show(id);
    assert.deepEqual(
      [linked.date, linked.performanceId, linked.venueId, linked.notes, linked.state, linked.ticketUrl],
      [DAY, listed.id, BRAVA, 'Ask Jules about the run.', 'watching', 'https://brava.test/rent'],
    );
    // The answer got lost, and the button was pressed again.
    assert.deepEqual(await api.enrichment.linkFlyer(input), { result: 'already' });
    assert.equal((await api.enrichment.reviewFlyer(FLYER)).step, 'saved');
  });

  it('offers every undated run that fits, always in one order', async () => {
    const { api, watch } = await setUp('two');
    const ids = [await watch(), await watch({ notes: 'The other one.' })].sort();
    for (let i = 0; i < 2; i++) assert.deepEqual((await api.enrichment.reviewFlyer(FLYER)).shows.map((s) => s.id), ids);
  });

  it('keeps a ticket link the person saved over the listing’s', async () => {
    const { api, watch, show } = await setUp('links');
    const { id: performanceId } = await list('19:30');
    await db.update(performances).set({ ticketUrl: 'https://listing.test/rent' }).where(eq(performances.id, performanceId));
    const kept = await watch({ ticketUrl: 'https://mine.test/rent' });
    const empty = await watch();
    for (const showId of [kept, empty]) await api.enrichment.linkFlyer({ showId, performanceId });
    assert.deepEqual([(await show(kept)).ticketUrl, (await show(empty)).ticketUrl], ['https://mine.test/rent', 'https://listing.test/rent']);
  });

  it('leaves the stage of the old venue behind, and keeps it at the same one', async () => {
    const { api, watch, show } = await setUp('stage');
    const [production] = await db
      .insert(listedProductions)
      .values({ source: PREFIX, url: 'https://playhouse.test/rent', title: TITLE, firstSeenAt: new Date(), lastSeenAt: new Date() })
      .returning({ id: listedProductions.id });
    const from = { listedProductionId: production!.id };
    const { id: performanceId } = await list('19:30');
    const [away, same] = [await watch(from), await watch({ ...from, venueId: BRAVA })];
    for (const showId of [away, same]) await api.enrichment.linkFlyer({ showId, performanceId });
    assert.deepEqual([(await show(away)).listedProductionId, (await show(same)).listedProductionId], [null, production!.id]);
  });

  it('never moves a show that has a date, a ticket, or another owner', async () => {
    const mine = await setUp('mine');
    const other = await setUp('other');
    const { id: performanceId } = await list('19:30');
    const refused = async (api: typeof mine.api, showId: string, to = performanceId) =>
      assert.rejects(api.enrichment.linkFlyer({ showId, performanceId: to }), { code: 'CONFLICT' });
    const dated = await mine.watch({ date: '2031-03-09' });
    await refused(mine.api, dated);
    assert.equal((await mine.show(dated)).date, '2031-03-09');
    const ticketed = await mine.watch({ date: DAY, state: 'ticketed' });
    await refused(mine.api, ticketed);
    assert.equal((await mine.show(ticketed)).performanceId, null);
    const undated = await mine.watch();
    await refused(other.api, undated);
    const elsewhere = await mine.watch({ productionName: `${PREFIX} Hair` });
    await refused(mine.api, elsewhere);
    // A cancelled night, and one that is over.
    const cancelled = await list('14:00');
    await db.update(performances).set({ status: 'cancelled' }).where(eq(performances.id, cancelled.id));
    await refused(mine.api, undated, cancelled.id);
    await refused(mine.api, undated, (await list('20:00', { localDate: '2020-03-06', sourceId: 'past' })).id);
    assert.equal((await mine.show(undated)).date, null);
  });

  it('says so when the day is saved already, ticket or watch', async () => {
    const { api, watch } = await setUp('saved');
    await watch({ venueId: BRAVA, date: DAY, state: 'ticketed' });
    const review = await api.enrichment.reviewFlyer(FLYER);
    assert.deepEqual([review.step, review.certain, review.shows[0]!.state], ['saved', true, 'ticketed']);
    assert.equal((await api.enrichment.reviewFlyer({ ...FLYER, venue: 'Curran' })).certain, false);
    assert.equal((await api.enrichment.reviewFlyer({ ...FLYER, date: '2032-03-06' })).step, 'new');
  });

  it('keeps the link on a new watch, and only a web address', async () => {
    const { api, show } = await setUp('link');
    const make = (ticketUrl: string) =>
      api.shows.create({
        kind: 'theatre', headliner: { name: TITLE }, productionName: TITLE, hasTickets: false, date: DAY,
        venue: { name: BRAVA_NAME, city: SF }, ticketUrl,
      });
    const id = (await make('https://hall.test/rent'))?.id;
    assert.ok(id);
    assert.equal((await show(id)).ticketUrl, 'https://hall.test/rent');
    await assert.rejects(make('javascript:alert(1)'), { code: 'BAD_REQUEST' });
  });
});
