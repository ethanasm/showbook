/**
 * The review of one forwarded ticket: what the screen is told will happen, and
 * that adding it does exactly that, or nothing when that isn't true any more.
 * Acceptance cases 02A and 02B.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like } from 'drizzle-orm';
import { announcements, db, emailImports, shows, users, type EmailImportTicket } from '@showbook/db';
import type { TicketEdits } from '../import-review';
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
  const open = async (id: string, edits?: TicketEdits, choice?: string) => {
    const review = await api.emailForwarding.review({ id, edits, choice });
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
  /** What the page's button sends, after showing this. */
  const save = (id: string, seen: string, edits: TicketEdits = {}, choice?: string) =>
    api.emailForwarding.importTickets({
      ids: [id], edits: { [id]: edits }, reviewed: { [id]: seen }, ...(choice && { choices: { [id]: choice } }),
    });
  const saved = () => db.select().from(shows).where(eq(shows.userId, userId)).orderBy(shows.createdAt);
  return { userId, api, forwarded, open, watch, save, saved };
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
    assert.deepEqual(await api.emailForwarding.importTickets({ ids: [id] }), { imported: 1, failed: 0, missing: 0, changed: 0, showIds: { [id]: showId } });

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

  it('shows exactly what the show will say, whatever it had before', async () => {
    const { open, watch, forwarded, save, saved } = await setUp('result');
    const showId = await watch({ state: 'ticketed' });
    const A1 = 'Orchestra, Row A, Seat 1';
    const cases: [Partial<typeof shows.$inferInsert>, Partial<EmailImportTicket>, string, boolean][] = [
      // The count only goes on with an empty seat and price.
      [{ seat: null, pricePaid: null, ticketCount: 1 }, {}, 'adds', false],
      [{ seat: RECEIPT.seat, pricePaid: null, ticketCount: 1 }, { price: '96' }, 'differs', true],
      [{ seat: null, pricePaid: '48.00', ticketCount: 2 }, { price: null, ticket_count: null }, 'adds', false],
      [{ seat: A1, pricePaid: null, ticketCount: 2 }, {}, 'differs', true],
      [{ seat: A1, pricePaid: '52.00', ticketCount: 1 }, { price: '52', seat: A1 }, 'differs', true],
      [{ seat: A1, pricePaid: '52.00', ticketCount: 2 }, { seat: null, price: null }, 'same', false],
      [{ state: 'watching', seat: null, pricePaid: null, ticketCount: 1 }, { price: '$1,095' }, 'watch', false],
    ];
    for (const [before, email, step, conflicts] of cases) {
      await db.update(shows).set(before).where(eq(shows.id, showId));
      const id = await forwarded(email);
      const review = await open(id);
      assert.deepEqual([review.step, review.conflicts], [step, conflicts]);
      assert.equal((await save(id, review.seen)).showIds[id], showId);
      const [show, ...more] = await saved();
      assert.deepEqual(
        { seat: show?.seat, price: show?.pricePaid && Number(show.pricePaid), ticketCount: show?.ticketCount, more: more.length },
        { ...review.result, price: review.result.price && Number(review.result.price), more: 0 },
      );
    }
  });

  it('refuses a save that would not do what the page said', async () => {
    const { open, watch, forwarded, save, saved, api } = await setUp('changed');
    const refused = { imported: 0, failed: 0, missing: 0, changed: 1, showIds: {} };
    // Watched when it was opened, deleted before the save.
    const gone = await watch();
    const id = await forwarded();
    const before = await open(id);
    await db.delete(shows).where(eq(shows.id, gone));
    assert.deepEqual(await save(id, before.seen), refused);
    assert.deepEqual(await saved(), []);
    // New when it was opened, and saved on another device meanwhile.
    const fresh = await open(id);
    assert.equal(fresh.step, 'new');
    const showId = await watch();
    assert.deepEqual(await save(id, fresh.seen), refused);
    // A second email filled in the seat.
    const other = await open(id);
    await db.update(emailImports).set({ ticket: { ...RECEIPT, seat: 'Box 9' } }).where(eq(emailImports.id, id));
    assert.deepEqual(await save(id, other.seen), refused);
    // An unanswered question is no permission to guess.
    const untimed = await forwarded({ time: null });
    assert.deepEqual(await save(untimed, (await open(untimed)).seen), refused);
    assert.equal((await saved())[0]?.state, 'watching');

    assert.equal((await save(id, (await open(id)).seen)).showIds[id], showId);
    assert.equal((await save(id, other.seen)).missing, 1);
    assert.equal((await api.emailForwarding.review({ id })).open, false);
  });

  it('asks when the saved show could be either showing, and can add a second one', async () => {
    const { api, open, watch, forwarded, save, saved } = await setUp('unknown-start');
    const showId = await watch({ performanceId: null, state: 'ticketed', seat: 'Box 1', pricePaid: '20.00' });
    const id = await forwarded({ time: '13:00', seat: null });
    const review = await open(id);
    assert.deepEqual([review.step, review.shows.map((s) => s.id)], ['which', [showId]]);
    // The list asks too, so a tick there can't put it on the wrong showing.
    const [listed] = (await api.emailForwarding.pending()).tickets;
    assert.deepEqual([listed?.match, listed?.unsure, listed?.possible.map((s) => s.id)], [null, true, [showId]]);
    assert.equal((await open(id, {}, showId)).step, 'differs');
    const separate = await open(id, {}, 'new');
    assert.deepEqual([separate.step, separate.shows, separate.others.map((s) => s.id)], ['new', [], [showId]]);
    await save(id, separate.seen, {}, 'new');
    assert.deepEqual((await saved()).map((s) => s.pricePaid), ['20.00', '48.00']);
    // An answer about a show that is gone is asked again.
    const next = await forwarded({ time: '13:00' });
    await db.delete(shows).where(eq(shows.id, showId));
    assert.notDeepEqual((await open(next, {}, showId)).shows.map((s) => s.id), [showId]);
  });

  it('lets a wrong start be taken out again', async () => {
    const { open, forwarded } = await setUp('clear');
    const id = await forwarded({ time: '20:30' });
    assert.equal((await open(id)).ticket.time, '20:30');
    assert.equal((await open(id, { time: '' })).step, 'time');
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
