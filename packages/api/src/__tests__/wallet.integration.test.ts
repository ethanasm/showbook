/**
 * A ticket shared from Apple Wallet, before and after its receipt, on the show
 * it is for. Acceptance case 02A, the Wallet half.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { announcements, db, emailImports, performances, shows, users, venues } from '@showbook/db';
import type { TicketEdits } from '../import-review';
import { recordPerformance } from '../performances';
import { callerFor, cleanupByPrefix, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'ef770001';
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NAME = `${PREFIX} Theater`;
const TITLE = `${PREFIX} Come From Away`;
const DAY = '2031-02-20';
const LA = 'America/Los_Angeles';
const SEAT = 'SEC Orchestra · ROW C · SEAT 4';
const NOTE = 'Meet Maya at the fountain.';

const PASS = {
  serialNumber: 'w-evening', passTypeIdentifier: 'pass.com.example', title: TITLE, venueName: VENUE_NAME,
  date: DAY, time: '19:00', seat: SEAT,
};

let evening: string;

async function setUp(name: string) {
  const userId = `${PREFIX}-${name}`;
  await createTestUser(userId);
  const api = callerFor(userId);
  const watch = async (more: Partial<typeof shows.$inferInsert> = {}) => {
    const [row] = await db
      .insert(shows)
      .values({
        userId, venueId: VENUE, kind: 'theatre', state: 'watching', date: DAY, performanceId: evening,
        productionName: TITLE, notes: NOTE, ...more,
      })
      .returning({ id: shows.id });
    return row!.id;
  };
  const open = async (pass: Partial<typeof PASS> = {}, edits?: TicketEdits, choice?: string) => {
    const review = await api.wallet.review({ pass: { ...PASS, ...pass }, edits, choice });
    assert.ok(review.open);
    return review;
  };
  const save = (seen: string, pass: Partial<typeof PASS> = {}, more: { edits?: TicketEdits; choice?: string; id?: string } = {}) =>
    api.wallet.save({ id: randomUUID(), ...more, pass: { ...PASS, ...pass }, seen });
  const receipt = async () => {
    const [row] = await db
      .insert(emailImports)
      .values({
        userId, messageKey: `${name}-${Math.random()}`, status: 'pending',
        ticket: {
          headliner: TITLE, production_name: TITLE, venue_name: VENUE_NAME, venue_city: 'New York', venue_state: 'NY', date: DAY,
          time: '19:00', seat: 'Orchestra, Row C, Seats 4, 5', price: '48.00', ticket_count: 2, kind_hint: 'theatre', confidence: 'high',
        },
      })
      .returning({ id: emailImports.id });
    const id = row!.id;
    const review = await api.emailForwarding.review({ id });
    assert.ok(review.open);
    return { id, review, add: () => api.emailForwarding.importTickets({ ids: [id], reviewed: { [id]: review.seen } }) };
  };
  const saved = () => db.select().from(shows).where(eq(shows.userId, userId)).orderBy(shows.createdAt);
  return { userId, api, watch, open, save, receipt, saved };
}

const cleanup = async () => {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
  await cleanupByPrefix(PREFIX);
};

describe('reviewing a Wallet ticket', () => {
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

  it('goes on the watch first, and the receipt then adds the price and the count once', async () => {
    const { watch, open, save, receipt, saved } = await setUp('first');
    const showId = await watch();
    const review = await open();
    assert.deepEqual([review.step, review.shows[0]?.id, review.result.price, review.known], ['watch', showId, null, false]);
    assert.equal((await saved())[0]?.state, 'watching', 'looking changes nothing');
    assert.deepEqual(await save(review.seen), { showId, changed: false });
    const [after] = await saved();
    assert.deepEqual([after?.state, after?.seat, after?.pricePaid, after?.notes], ['ticketed', SEAT, null, NOTE]);

    const email = await receipt();
    assert.deepEqual([email.review.step, email.review.adds], ['adds', { seat: undefined, price: '48.00', ticketCount: 2 }]);
    await email.add();
    assert.equal((await receipt()).review.step, 'same');
    const all = await saved();
    assert.deepEqual(all.map((s) => [s.id, s.pricePaid, s.ticketCount, s.notes]), [[showId, '48.00', 2, NOTE]]);
  });

  it('adds nothing after the receipt, and shared again it is still the same show', async () => {
    const { watch, open, save, receipt, saved } = await setUp('after');
    const showId = await watch();
    await (await receipt()).add();
    const [before] = await saved();
    for (const known of [false, true]) {
      const review = await open();
      assert.deepEqual([review.step, review.conflicts, review.known], ['same', false, known]);
      assert.deepEqual(await save(review.seen), { showId, changed: false });
    }
    const [after, ...more] = await saved();
    assert.deepEqual(
      [after?.seat, after?.pricePaid, after?.ticketCount, after?.notes, more.length],
      [before?.seat, '48.00', 2, NOTE, 0],
    );
  });

  it('keeps the matinee and next year as shows of their own', async () => {
    const { watch, open, save, saved } = await setUp('apart');
    const showId = await watch();
    const matinee = await open({ serialNumber: 'w-matinee', time: '13:00' });
    assert.deepEqual([matinee.step, matinee.others.map((s) => s.id)], ['new', [showId]]);
    await save(matinee.seen, { serialNumber: 'w-matinee', time: '13:00' });
    const next = { serialNumber: 'w-next', date: '2032-02-20' };
    await save((await open(next)).seen, next);
    // The listing knows the matinee is a play; nothing is listed for next year.
    assert.deepEqual(
      (await saved()).map((s) => [s.date, s.state, s.kind]),
      [[DAY, 'watching', 'theatre'], [DAY, 'ticketed', 'theatre'], ['2032-02-20', 'ticketed', 'concert']],
    );
  });

  it('saves a new show at the venue that is listed, or the only one by that name', async () => {
    const { open, save, saved } = await setUp('venue');
    const review = await open();
    assert.equal(review.ticket.venueCity, 'New York');
    await save(review.seen);
    const unlisted = { serialNumber: 'w-later', date: '2031-06-01' };
    await save((await open(unlisted)).seen, unlisted);
    assert.deepEqual((await saved()).map((s) => s.venueId), [VENUE, VENUE]);
    // The same place twice in our table is still one place.
    await createTestVenue({ id: fakeUuid(PREFIX, 'again'), name: VENUE_NAME.toUpperCase(), city: 'New York' });
    assert.equal((await open({ serialNumber: 'w-z', date: '2031-06-02' })).ticket.venueCity?.startsWith('New York'), true);
    // Two by that name: nothing says which.
    await createTestVenue({ id: fakeUuid(PREFIX, 'twin'), name: VENUE_NAME, city: 'Chicago' });
    assert.equal((await open({ serialNumber: 'w-x', date: '2031-06-02' })).ticket.venueCity, null);
    assert.equal((await open({ serialNumber: 'w-y' })).ticket.venueCity, 'New York');
    for (const extra of ['twin', 'again']) await db.delete(venues).where(eq(venues.id, fakeUuid(PREFIX, extra)));
  });

  it('knows both passes of an order, wherever the show moves', async () => {
    const { api, watch, open, save, saved } = await setUp('order');
    const showId = await watch();
    await save((await open()).seen);
    const second = { serialNumber: 'w-seat-5', seat: 'SEC Orchestra · ROW C · SEAT 5' };
    const differs = await open(second);
    assert.deepEqual([differs.step, differs.known], ['differs', false]);
    for (let sent = 0; sent < 2; sent++) await save((await open(second)).seen, second);
    assert.equal((await open(second)).known, true);
    const refs = (await saved())[0]?.sourceRefs as { wallet: { serialNumber: string }; walletPasses: unknown[] };
    const { passTypeIdentifier } = PASS;
    assert.deepEqual([refs.wallet.serialNumber, refs.walletPasses], ['w-evening', [{ serialNumber: 'w-seat-5', passTypeIdentifier }]]);

    // What editing the day does to the start the ticket gave.
    const { startTime: _old, ...moved } = refs as typeof refs & { startTime?: string };
    await db.update(shows).set({ date: '2031-03-01', performanceId: null, sourceRefs: moved }).where(eq(shows.id, showId));
    for (const pass of [PASS, { ...PASS, ...second }]) {
      assert.deepEqual(await api.wallet.review({ pass }), { open: false, status: 'imported', showId });
      assert.deepEqual(await api.shows.findByWalletSerial({ serialNumber: pass.serialNumber }), { id: showId });
      // The Add form, filled in by hand: another title, and the pass's own day.
      const byHand = await api.shows.create({
        kind: 'theatre', headliner: { name: `${TITLE} (by hand)` }, venue: { name: VENUE_NAME, city: 'New York' }, date: DAY, ticketCount: 1,
        hasTickets: true, sourceRefs: { wallet: { serialNumber: pass.serialNumber }, startTime: '19:00' },
      });
      assert.equal(byHand?.id, showId);
    }
    const [show, ...more] = await saved();
    assert.deepEqual([show?.date, more.length, 'startTime' in (show?.sourceRefs as object)], ['2031-03-01', 0, false]);
  });

  it('keeps a start the person corrected', async () => {
    const { api, open, save, saved } = await setUp('start');
    const { showId } = await save((await open()).seen);
    const start = async () => (await saved()).map((s) => (s.sourceRefs as { startTime: string }).startTime);
    const typed = { ...((await saved())[0]!.sourceRefs as object), startTime: '20:00', startTimeTyped: true };
    await db.update(shows).set({ sourceRefs: typed }).where(eq(shows.id, showId!));
    const again = await open();
    assert.deepEqual([again.step, again.shows[0]?.time], ['same', '20:00']);
    await save(again.seen);
    assert.deepEqual(await start(), ['20:00']);
    // The same through the Add form, and another pass of the order after the person said it is this show.
    await api.shows.create({
      kind: 'theatre', headliner: { name: TITLE }, venue: { name: VENUE_NAME, city: 'New York' }, date: DAY, ticketCount: 1, hasTickets: true,
      sourceRefs: { wallet: { serialNumber: PASS.serialNumber }, startTime: '19:00' },
    });
    const second = { serialNumber: 'w-start-2' };
    const asked = await open(second);
    assert.equal(asked.step, 'which');
    const chosen = await open(second, {}, showId!);
    await save(chosen.seen, second, { choice: showId! });
    assert.deepEqual(await start(), ['20:00']);
  });

  it('keeps the start of the ticket when its listing moves', async () => {
    const { api, watch, open, save } = await setUp('listing-moved');
    const showId = await watch();
    const review = await open();
    assert.equal(review.step, 'watch');
    await save(review.seen, {}, { choice: showId });
    const [listed] = await db.select().from(performances).where(eq(performances.id, evening));
    const startsAt = new Date(listed!.startsAt!.getTime() + 7 * 86_400_000);
    await db.update(performances).set({ localDate: '2031-02-27', startsAt }).where(eq(performances.id, evening));
    try {
      const show = await api.shows.detail({ showId });
      assert.deepEqual([show.date, show.clock?.start], [DAY, '19:00']);
    } finally {
      const { localDate, startsAt: before } = listed!;
      await db.update(performances).set({ localDate, startsAt: before }).where(eq(performances.id, evening));
    }
  });

  it('tells two issuers with one serial number apart', async () => {
    const { open, save, saved } = await setUp('issuers');
    await save((await open()).seen);
    const other = { passTypeIdentifier: 'pass.com.other', date: '2031-05-05' };
    const review = await open(other);
    assert.deepEqual([review.step, review.known], ['new', false]);
    await save(review.seen, other);
    assert.deepEqual((await saved()).map((s) => s.date), [DAY, '2031-05-05']);
    assert.equal((await open(other)).known, true);
  });

  it('asks for a day and a start the pass does not give', async () => {
    const { watch, open } = await setUp('gaps');
    await watch();
    assert.equal((await open({ date: undefined, time: undefined })).step, 'date');
    assert.equal((await open({ time: undefined })).step, 'time');
    assert.equal((await open({ time: undefined }, { time: '19:00' })).step, 'watch');
  });

  it('is a separate show when the person says so, and stays one', async () => {
    const { watch, open, save, saved } = await setUp('separate');
    const showId = await watch();
    const review = await open({}, {}, 'new');
    assert.equal(review.step, 'new');
    const { showId: added } = await save(review.seen, {}, { choice: 'new' });
    assert.notEqual(added, showId);
    assert.deepEqual((await saved()).map((s) => [s.id, s.state]), [[showId, 'watching'], [added, 'ticketed']]);
    // The pass now belongs to that one, whatever is answered.
    const again = await open({}, {}, showId);
    assert.deepEqual([again.known, again.shows.map((s) => s.id)], [true, [added]]);
  });

  it('adds one show however often the same save arrives', async () => {
    const { open, save, saved } = await setUp('twice');
    const { seen } = await open();
    const id = randomUUID();
    const answers = await Promise.all([1, 2].map(() => save(seen, {}, { id })));
    for (const { showId, changed } of answers) assert.ok(showId === id || changed);
    assert.deepEqual((await saved()).map((s) => s.id), [id]);
    assert.equal((await open()).step, 'same');
  });

  it('saves nothing when the page is out of date', async () => {
    const { watch, open, save, saved } = await setUp('stale');
    const showId = await watch();
    const { seen } = await open();
    await db.delete(shows).where(eq(shows.id, showId));
    assert.deepEqual(await save(seen), { showId: null, changed: true });
    assert.deepEqual(await saved(), []);
    const untimed = await open({ time: undefined });
    assert.deepEqual(await save(untimed.seen, { time: undefined }), { showId: null, changed: true });
  });

  it('points to the show it is on after that show was moved', async () => {
    const { api, open, save } = await setUp('moved');
    const { showId } = await save((await open()).seen);
    await db.update(shows).set({ date: '2031-03-01' }).where(eq(shows.id, showId!));
    assert.deepEqual(await api.wallet.review({ pass: PASS }), { open: false, status: 'imported', showId });
    // Somebody else's copy of the pass says nothing about it.
    const other = await setUp('someone');
    assert.deepEqual([(await other.open()).step, (await other.open()).shows], ['new', []]);
  });

  it('keeps a typed count when the receipt says another', async () => {
    const { open, save, receipt } = await setUp('count');
    const edits = { ticketCount: 1 };
    await save((await open({}, edits)).seen, {}, { edits });
    const { review } = await receipt();
    assert.deepEqual([review.step, review.adds.ticketCount, review.result.ticketCount], ['differs', undefined, 1]);

    const own = await setUp('own-count');
    await own.watch({ state: 'ticketed', seat: SEAT });
    await own.save((await own.open()).seen);
    assert.equal((await own.receipt()).review.adds.ticketCount, undefined);
  });
});
