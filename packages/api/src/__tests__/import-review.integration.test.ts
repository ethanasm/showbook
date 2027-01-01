/**
 * The review of one forwarded ticket: what the screen is told will happen, and
 * that adding it does exactly that. Acceptance cases 02A and 02B.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like } from 'drizzle-orm';
import { announcements, db, emailImports, shows, users, type EmailImportTicket } from '@showbook/db';
import { recordPerformance } from '../performances';
import { callerFor, cleanupByPrefix, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'ef680001';
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NAME = `${PREFIX} Theater`;
const TITLE = `${PREFIX} Come From Away`;
const DAY = '2031-02-20';
const LA = 'America/Los_Angeles';

const RECEIPT: EmailImportTicket = {
  headliner: TITLE,
  production_name: TITLE,
  venue_name: VENUE_NAME,
  venue_city: 'New York',
  venue_state: 'NY',
  date: DAY,
  time: '19:00',
  seat: 'Orchestra, Row C, Seat 4',
  price: '48.00',
  ticket_count: 2,
  kind_hint: 'theatre',
  confidence: 'high',
};

async function setUp(name: string) {
  const userId = `${PREFIX}-${name}`;
  await createTestUser(userId);
  const api = callerFor(userId);
  const forwarded = async (ticket: Partial<EmailImportTicket> = {}) => {
    const [row] = await db
      .insert(emailImports)
      .values({ userId, messageKey: `${name}-${Math.random()}`, status: 'pending', ticket: { ...RECEIPT, ...ticket } })
      .returning({ id: emailImports.id });
    return row!.id;
  };
  const open = async (id: string, edits?: Parameters<typeof api.emailForwarding.review>[0]['edits']) => {
    const review = await api.emailForwarding.review({ id, edits });
    assert.ok(review.open);
    return review;
  };
  /** The 7 PM, watched, with a note. */
  const watch = async (more: Partial<typeof shows.$inferInsert> = {}) => {
    const [row] = await db
      .insert(shows)
      .values({
        userId, venueId: VENUE, kind: 'theatre', state: 'watching', date: DAY, performanceId: evening,
        productionName: TITLE, notes: 'Meet Maya at the fountain.', ...more,
      })
      .returning({ id: shows.id });
    return row!.id;
  };
  const saved = () => db.select().from(shows).where(eq(shows.userId, userId)).orderBy(shows.createdAt);
  return { userId, api, forwarded, open, watch, saved };
}

let evening: string;

// The shows go with their people: they have ids of their own.
const cleanup = async () => {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
  await cleanupByPrefix(PREFIX);
};

describe('reviewing a forwarded ticket', () => {
  before(async () => {
    await cleanup();
    await createTestVenue({ id: VENUE, name: VENUE_NAME, city: 'New York' });
    const announcementId = fakeUuid(PREFIX, 'run');
    await db.insert(announcements).values({
      id: announcementId, venueId: VENUE, kind: 'theatre', headliner: TITLE, productionName: TITLE, showDate: DAY, onSaleStatus: 'on_sale',
      source: 'ticketmaster', sourceEventId: `${PREFIX}-run`,
    });
    const at = (localTime: string) =>
      recordPerformance(db, {
        source: PREFIX, sourceId: `${DAY}-${localTime}`, venueId: VENUE, announcementId, localDate: DAY, localTime, timeZone: LA,
      });
    await at('13:00');
    evening = (await at('19:00')).id;
  });
  after(cleanup);

  it('puts the receipt on the watched evening, once', async () => {
    const { api, forwarded, open, watch, saved } = await setUp('receipt');
    const showId = await watch();
    const id = await forwarded();
    const review = await open(id);
    assert.equal(review.step, 'watch');
    assert.deepEqual(
      review.shows.map(({ id, time, notes }) => ({ id, time, notes })),
      [{ id: showId, time: '19:00', notes: 'Meet Maya at the fountain.' }],
    );
    assert.deepEqual(await api.emailForwarding.importTickets({ ids: [id] }), { imported: 1, failed: 0, missing: 0, showIds: { [id]: showId } });

    // Opened again, here or on another device.
    assert.deepEqual(await api.emailForwarding.review({ id }), { open: false, status: 'imported', showId });
    // The same receipt once more, then the same seat without a price.
    assert.equal((await open(await forwarded())).step, 'same');
    assert.equal((await open(await forwarded({ price: null, ticket_count: null }))).step, 'same');
    const [show, ...more] = await saved();
    assert.deepEqual([show?.id, show?.state, show?.pricePaid, show?.ticketCount, more.length], [showId, 'ticketed', '48.00', 2, 0]);
    assert.equal(show?.notes, 'Meet Maya at the fountain.');
  });

  it('asks which showing when the receipt gives no start, and adds the one picked', async () => {
    const { api, forwarded, open, watch, saved } = await setUp('time');
    const showId = await watch();
    const id = await forwarded({ time: null });
    const review = await open(id);
    assert.equal(review.step, 'time');
    assert.deepEqual(review.times, [{ time: '13:00', timeZone: LA }, { time: '19:00', timeZone: LA }]);
    assert.equal((await open(id, { time: '19:00' })).step, 'watch');
    // The matinee is a show of its own, and the evening is named as the one that stays.
    const matinee = await open(id, { time: '13:00' });
    assert.deepEqual([matinee.step, matinee.shows, matinee.others.map((s) => s.id)], ['new', [], [showId]]);
    // Looking changed nothing.
    assert.equal((await saved())[0]?.state, 'watching');

    await api.emailForwarding.importTickets({ ids: [id], edits: { [id]: { time: '13:00' } } });
    const all = await saved();
    assert.deepEqual(all.map((s) => s.state), ['watching', 'ticketed']);
    assert.equal((all[1]?.sourceRefs as { startTime: string }).startTime, '13:00');
  });

  it('keeps next year apart, and asks for a day the email never gave', async () => {
    const { forwarded, open, watch } = await setUp('year');
    await watch();
    assert.equal((await open(await forwarded({ date: '2032-02-20' }))).step, 'new');
    const undated = await forwarded({ date: null });
    assert.equal((await open(undated)).step, 'date');
    assert.equal((await open(undated, { date: DAY })).step, 'watch');
  });

  it('fills in a missing price, and leaves the person’s own corrections alone', async () => {
    const { api, forwarded, open, watch, saved } = await setUp('price');
    const showId = await watch({ state: 'ticketed', seat: RECEIPT.seat, ticketCount: 2 });
    const receipt = await forwarded();
    assert.equal((await open(receipt)).step, 'adds');
    await api.emailForwarding.importTickets({ ids: [receipt] });
    assert.equal((await saved())[0]?.pricePaid, '48.00');

    await db.update(shows).set({ seat: 'Balcony, Row A, Seat 9', pricePaid: '52.00' }).where(eq(shows.id, showId));
    const again = await forwarded();
    const review = await open(again);
    // Another seat can also be the day's other showing, so a start settles it.
    assert.equal(review.step, 'differs');
    await api.emailForwarding.importTickets({ ids: [again] });
    const [show, ...more] = await saved();
    assert.deepEqual([show?.seat, show?.pricePaid, more.length], ['Balcony, Row A, Seat 9', '52.00', 0]);
  });

  it('saves what the person typed over what the email said', async () => {
    const { api, forwarded, open, watch, saved } = await setUp('edits');
    await watch();
    const id = await forwarded();
    const edits = { seat: 'Box 2', price: '', ticketCount: 3 };
    assert.deepEqual((({ seat, price, ticketCount }) => [seat, price, ticketCount])((await open(id, edits)).ticket), ['Box 2', null, 3]);
    await api.emailForwarding.importTickets({ ids: [id], edits: { [id]: edits } });
    const [show] = await saved();
    assert.deepEqual([show?.seat, show?.pricePaid, show?.ticketCount], ['Box 2', null, 3]);
  });

  it('asks before it picks a date for an undated watch', async () => {
    const { api, forwarded, open, watch, saved } = await setUp('undated');
    const showId = await watch({ date: null, performanceId: null });
    const id = await forwarded();
    const review = await open(id);
    assert.deepEqual([review.step, review.shows.map((s) => s.id)], ['which', [showId]]);
    await api.emailForwarding.importTickets({ ids: [id], choices: { [id]: showId } });
    assert.deepEqual((await saved()).map((s) => [s.id, s.date, s.state]), [[showId, DAY, 'ticketed']]);
  });

  it('shows nobody else’s ticket', async () => {
    const mine = await setUp('owner');
    const other = await setUp('other');
    const id = await mine.forwarded();
    await assert.rejects(other.api.emailForwarding.review({ id }), { code: 'NOT_FOUND' });
    assert.equal((await other.api.emailForwarding.importTickets({ ids: [id] })).missing, 1);
    const [row] = await db.select().from(emailImports).where(eq(emailImports.id, id));
    assert.equal(row?.status, 'pending');
  });
});
