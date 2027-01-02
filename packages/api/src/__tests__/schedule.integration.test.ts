/**
 * Schedule changes from the seller's listing and from forwarded email, up to
 * what the page, a phone and a calendar are told. Apple is a function.
 */
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import {
  announcements, calendarFeeds, db, emailImports, listedPerformances, listedProductions, performances, showAnnouncementLinks, showChanges, showPasses, shows, showSchedules, users, venues,
  type EmailUpdate,
} from '@showbook/db';
import { recordPerformance, type PerformanceInput } from '../performances';
import type { PushMessage } from '../push/apns';
import { quietSpan } from '../push/quiet-hours';
import { deliverDuePushes } from '../push/deliver';
import { FeedBusyError, openFeed, readFeed, revokeFeed } from '../schedule/calendar';
import { holdHolder } from '../schedule/changes';
import { applyEmailChange } from '../schedule/email';
import { scheduleOfShow } from '../schedule/read';
import { queueDueScheduleReminders } from '../schedule/reminders';
import { addToSavedShow, savedShows } from '../saved-show-tickets';
import { claimPass, passShows } from '../show-pass';
import { getAccess } from '../access-policy';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'b05b0003';
const VENUE = fakeUuid(PREFIX, 'venue');
const OTHER = fakeUuid(PREFIX, 'other-venue');
const KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const saved = { ...process.env };
const PLANS = { BILLING_MODE: 'test', ACCESS_POLICY: 'enforce' };
/** Now, or 8 in the morning at the venue when nobody is told anything, so the tests pass at night too. */
const awake = (now = new Date()) => quietSpan(now, { start: '22:00', end: '08:00', timeZone: 'America/Los_Angeles' })?.until ?? now;
const SEEN = new Date('2031-01-05T12:00:00Z');
const later = (days: number) => new Date(SEEN.getTime() + days * 86_400_000);

async function cleanup() {
  await db.delete(shows).where(like(shows.userId, `${PREFIX}%`));
  await db.delete(performances).where(eq(performances.source, PREFIX));
  await db.delete(listedProductions).where(eq(listedProductions.source, PREFIX));
  await cleanupByPrefix(PREFIX);
}

async function person(name: string) {
  const userId = `${PREFIX}-${name}`;
  await createTestUser(userId);
  await callerFor(userId).push.register({ installationId: fakeUuid(PREFIX, `phone-${name}`), token: fakeUuid(PREFIX, name).replaceAll('-', '').repeat(2), sandbox: false });
  return userId;
}

/** A listed show on Feb 20, 2031 at 7 PM, and somebody with a ticket to it. */
async function setUp(name: string, more: Partial<typeof shows.$inferInsert> = {}) {
  const userId = await person(name);
  const showId = fakeUuid(PREFIX, `show-${name}`);
  const announcementId = fakeUuid(PREFIX, `ann-${name}`);
  await db.insert(announcements).values({
    id: announcementId, venueId: VENUE, kind: 'concert', headliner: name, showDate: '2031-02-20', onSaleStatus: 'announced', source: 'ticketmaster',
  });
  await createTestShow({ id: showId, userId, venueId: VENUE, state: 'ticketed', date: '2031-02-20' });
  await db.update(shows).set({ seat: 'Row F', pricePaid: '120.00', ticketCount: 2, notes: 'Bring earplugs', ...more }).where(eq(shows.id, showId));
  await db.insert(showAnnouncementLinks).values({ showId, announcementId });
  const list = (to: Partial<PerformanceInput> = {}, id = 'main') =>
    recordPerformance(db, {
      source: PREFIX, sourceId: `${name}-${id}`, venueId: VENUE, announcementId, localDate: '2031-02-20', localTime: '19:00',
      timeZone: 'America/Los_Angeles', seenAt: SEEN, ...to,
    });
  await list();
  const sent: PushMessage[] = [];
  return {
    userId, showId, list, sent,
    show: async () => (await db.select().from(shows).where(eq(shows.id, showId)))[0]!,
    changes: () => db.select().from(showChanges).where(eq(showChanges.showId, showId)).orderBy(showChanges.createdAt),
    page: (now = new Date()) => scheduleOfShow(db, userId, showId, now),
    push: async (now = awake()) => {
      await queueDueScheduleReminders(db, now, { userIds: [userId] });
      await deliverDuePushes(db, async (m) => (sent.push(m), { kind: 'accepted' }), () => now, { userIds: [userId] });
      return sent.length;
    },
  };
}

const MOVED = { localDate: '2031-03-20', seenAt: later(1) };
const entry = (ics: string | null, showId: string) => {
  const found = ics?.replaceAll('\r\n ', '').split('BEGIN:VEVENT').find((e) => e.includes(`UID:show-${showId}@showbook`));
  return found === undefined ? undefined : Object.fromEntries(found.trim().split('\r\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
};

before(async () => {
  await cleanup();
});
beforeEach(async () => {
  Object.assign(process.env, {
    SCHEDULE_CHANGES: 'on', APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', APNS_PRIVATE_KEY: KEY, WIKIDATA_ENRICHMENT_DISABLED: '1',
  });
  await createTestVenue({ id: VENUE, name: `${PREFIX} Hall`, city: 'Oakland' });
  await db.update(venues).set({ timeZone: 'America/Los_Angeles' }).where(eq(venues.id, VENUE));
  await createTestVenue({ id: OTHER, name: `${PREFIX} Annex`, city: 'Oakland' });
});
afterEach(async () => {
  process.env = { ...saved };
  await cleanup();
});
after(cleanup);

describe('a show its seller moved', () => {
  it('follows once, keeps the ticket, and tells its owner once', async () => {
    const t = await setUp('moved');
    await t.list(MOVED);
    await t.list({ ...MOVED, seenAt: later(2) });
    const show = await t.show();
    assert.deepEqual(
      [show.date, show.state, show.seat, show.pricePaid, show.ticketCount, show.notes],
      ['2031-03-20', 'ticketed', 'Row F', '120.00', 2, 'Bring earplugs'],
    );
    const changes = await t.changes();
    assert.equal(changes.length, 1);
    assert.deepEqual([changes[0]!.fromDate, changes[0]!.fromTime, changes[0]!.toDate, changes[0]!.toTime], ['2031-02-20', '19:00:00', '2031-03-20', '19:00:00']);
    assert.equal(await t.push(), 1);
    assert.equal(await t.push(), 1);
    const page = await t.page();
    assert.equal(page.status, 'rescheduled');
    assert.equal(page.change!.now, 'Thu, Mar 20, 2031 · 7 PM PT');
    assert.match(page.change!.checked, /^Official seller · Checked .* PT$/);

    await callerFor(t.userId).schedule.acknowledge({ showId: t.showId, changeId: page.change!.id });
    assert.deepEqual([(await t.page()).status, (await t.page()).change], [null, null]);
    assert.equal((await callerFor(t.userId).shows.detail({ showId: t.showId })).showTime, '19:00');
  });

  it('ignores an answer from before the one it has', async () => {
    const t = await setUp('stale');
    await t.list({ ...MOVED, seenAt: later(3) });
    await t.list({ seenAt: later(2) });
    assert.equal((await t.show()).date, '2031-03-20');
    assert.equal((await t.changes()).length, 1);
  });

  it('follows a second move of the same show', async () => {
    const t = await setUp('twice');
    await t.list(MOVED);
    await t.list({ localDate: '2031-04-02', seenAt: later(2) });
    assert.equal((await t.show()).date, '2031-04-02');
    assert.equal((await t.changes()).length, 2);
    assert.equal((await t.page()).change!.previously, 'Thu, Mar 20, 2031 · 7 PM PT');
  });

  it('leaves a show alone that could be the other performance that day', async () => {
    const t = await setUp('two');
    await t.list({ localTime: '14:00' }, 'matinee');
    await t.list(MOVED);
    assert.equal((await t.show()).date, '2031-02-20');
    await db.update(shows).set({ sourceRefs: { startTime: '14:00' } }).where(eq(shows.id, t.showId));
    await t.list({ localTime: '14:00', localDate: '2031-03-21', seenAt: later(2) }, 'matinee');
    assert.equal((await t.show()).date, '2031-03-21');
  });

  it('is not cancelled by its VIP package alone', async () => {
    const t = await setUp('vip');
    await t.list({}, 'vip');
    await t.list({ status: 'cancelled', seenAt: later(1) }, 'vip');
    assert.equal((await t.show()).ticketStatus, null);
    await t.list({ status: 'cancelled', seenAt: later(1) });
    assert.equal((await t.show()).ticketStatus, 'cancelled');
    assert.equal((await t.changes()).length, 1);
  });

  it('is not cancelled by a VIP package when it was picked from the venue itself', async () => {
    const t = await setUp('picked');
    const [picked] = await db.select().from(performances).where(eq(performances.sourceId, 'picked-main'));
    await db.update(shows).set({ performanceId: picked!.id }).where(eq(shows.id, t.showId));
    await t.list({ source: 'ticketmaster', sourceId: `${PREFIX}-tm` });
    await t.list({ source: 'ticketmaster', sourceId: `${PREFIX}-tm-vip` });
    await t.list({ source: 'ticketmaster', sourceId: `${PREFIX}-tm-vip`, status: 'cancelled', seenAt: later(1) });
    assert.equal((await t.show()).ticketStatus, null);
    await t.list({ source: 'ticketmaster', sourceId: `${PREFIX}-tm`, status: 'cancelled', seenAt: later(2) });
    assert.equal((await t.show()).ticketStatus, 'cancelled');
    assert.equal(await t.push(), 1, 'although the venue still lists it');
  });

  it('does not take the evening for theirs once the matinee is off', async () => {
    const t = await setUp('matinee');
    await t.list({ localTime: '14:00' }, 'matinee');
    await t.list({ localTime: '14:00', status: 'cancelled', seenAt: later(1) }, 'matinee');
    await t.list({ ...MOVED, seenAt: later(2) });
    assert.deepEqual([(await t.show()).date, (await t.show()).ticketStatus, (await t.changes()).length], ['2031-02-20', null, 0]);
  });

  it('keeps a venue set by hand when only the id of the place changes', async () => {
    const t = await setUp('sameplace');
    await t.list({ sourceVenueId: 'A', seenAt: later(1) });
    await db.update(shows).set({ venueId: OTHER }).where(eq(shows.id, t.showId));
    await t.list({ sourceVenueId: 'B', seenAt: later(2) });
    assert.deepEqual([(await t.show()).venueId, (await t.changes()).length], [OTHER, 0]);
  });

  it('leaves a show alone that its owner changed in between', async () => {
    const t = await setUp('between');
    const was = { id: t.showId, userId: t.userId, venueId: VENUE, date: '2031-02-20', performanceId: null };
    assert.equal((await holdHolder(db, was))?.show.id, t.showId);
    await db.update(shows).set({ date: '2031-02-21' }).where(eq(shows.id, t.showId));
    assert.equal(await holdHolder(db, was), null);
  });

  it('survives an edit in a form that was opened before', async () => {
    const t = await setUp('form');
    const edit = (date: string, opened?: string) =>
      callerFor(t.userId).shows.update({
        showId: t.showId, kind: 'concert', headliner: { name: `${PREFIX} act` }, venue: { name: `${PREFIX} Hall`, city: 'Oakland', country: 'US' },
        date, seat: 'Row G', ...(opened && { opened: { date: opened, venueId: VENUE } }),
      });
    await t.list({ ...MOVED, sourceVenueId: 'A' });
    await t.list({ ...MOVED, sourceVenueId: 'B', venueId: OTHER, seenAt: later(2) });
    await edit('2031-02-20', '2031-02-20');
    let show = await t.show();
    assert.deepEqual([show.date, show.venueId, show.seat], ['2031-03-20', OTHER, 'Row G']);
    await edit('2031-02-22', '2031-02-20');
    show = await t.show();
    assert.equal(show.date, '2031-02-22', 'a date they typed is theirs');
  });

  it('keeps a change that arrives while an edit is being saved', async () => {
    const t = await setUp('midsave');
    const api = callerFor(t.userId).shows;
    // The edit waits for the seller's answer, which has the show already.
    let edit: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.select().from(shows).where(eq(shows.id, t.showId)).for('update');
      edit = api.update({
        showId: t.showId, kind: 'concert', headliner: { name: `${PREFIX} act` }, venue: { name: `${PREFIX} Hall`, city: 'Oakland', country: 'US' },
        date: '2031-02-20', seat: 'Row G', opened: { date: '2031-02-20', venueId: VENUE },
      });
      await new Promise((done) => setTimeout(done, 500));
      await recordPerformance(tx, {
        source: PREFIX, sourceId: 'midsave-main', venueId: VENUE, localTime: '19:00', timeZone: 'America/Los_Angeles', ...MOVED,
      });
    });
    await edit;
    const show = await t.show();
    assert.deepEqual([show.date, show.seat], ['2031-03-20', 'Row G']);
  });

  it('is told about the change although the listing says more since', async () => {
    const t = await setUp('more');
    const [picked] = await db.select().from(performances).where(eq(performances.sourceId, 'more-main'));
    await db.update(shows).set({ performanceId: picked!.id }).where(eq(shows.id, t.showId));
    await t.list(MOVED);
    await t.list({ ...MOVED, endsAt: new Date('2031-03-21T05:30:00Z'), seenAt: later(2) });
    assert.equal(await t.push(), 1);
    await t.list({ localDate: '2031-04-02', seenAt: later(3) });
    await t.list({ status: 'cancelled', localDate: '2031-04-02', seenAt: later(4) });
    assert.equal(await t.push(), 2, 'only the newest news goes out');
    assert.match(JSON.stringify(t.sent[1]!.payload), /cancelled/);
  });

  it('hears once of what was off before changes were followed, unless its owner knows better', async () => {
    const t = await setUp('before');
    delete process.env.SCHEDULE_CHANGES;
    await t.list({ status: 'postponed', seenAt: later(1) });
    process.env.SCHEDULE_CHANGES = 'on';
    await t.list({ status: 'postponed', seenAt: later(2) });
    await t.list({ status: 'postponed', seenAt: later(3) });
    assert.deepEqual((await t.changes()).map((c) => c.kind), ['postponed']);
    await t.list({ status: 'cancelled', seenAt: later(4) });
    await db.update(shows).set({ ticketStatus: null }).where(eq(shows.id, t.showId));
    await t.list({ status: 'cancelled', seenAt: later(5) });
    assert.equal((await t.show()).ticketStatus, null);
  });

  for (const status of ['postponed', 'cancelled'] as const) {
    it(`hears of one that was ${status} before, when it was picked from the listing`, async () => {
      const t = await setUp(`tied-${status}`);
      const [picked] = await db.select().from(performances).where(eq(performances.sourceId, `tied-${status}-main`));
      await db.update(shows).set({ performanceId: picked!.id }).where(eq(shows.id, t.showId));
      delete process.env.SCHEDULE_CHANGES;
      await t.list({ status, seenAt: later(1) });
      process.env.SCHEDULE_CHANGES = 'on';
      await t.list({ status, seenAt: later(2) });
      await t.list({ status, seenAt: later(3) });
      assert.deepEqual((await t.changes()).map((c) => c.kind), [status]);
      assert.equal((await t.show()).ticketStatus, status === 'cancelled' ? 'cancelled' : null);
      assert.equal(await t.push(), 1);
    });
  }

  it('is not cancelled again after its owner took it back', async () => {
    const t = await setUp('tookback');
    await db.update(shows).set({ ticketStatus: 'cancelled' }).where(eq(shows.id, t.showId));
    await t.list({ status: 'postponed', seenAt: later(1) });
    await t.list({ status: 'cancelled', seenAt: later(2) });
    await db.update(shows).set({ ticketStatus: null }).where(eq(shows.id, t.showId));
    await t.list({ status: 'cancelled', seenAt: later(3) });
    assert.equal((await t.show()).ticketStatus, null);
    assert.equal(await t.push(), 0, 'and nobody is told of what they have dealt with');
  });

  it('is not announced once its owner gave it a date, nor to somebody who saved it like that', async () => {
    const t = await setUp('owndate');
    await t.list({ status: 'postponed', seenAt: later(1) });
    await db.update(shows).set({ date: '2031-03-01' }).where(eq(shows.id, t.showId));
    assert.equal(await t.push(), 0);
    const late = await setUp('late');
    delete process.env.SCHEDULE_CHANGES;
    await late.list({ status: 'postponed', seenAt: later(1) });
    process.env.SCHEDULE_CHANGES = 'on';
    await db.update(shows).set({ createdAt: later(2) }).where(eq(shows.id, late.showId));
    await late.list({ status: 'postponed', seenAt: later(3) });
    assert.equal((await late.page()).change!.kind, 'postponed');
    assert.equal(await late.push(), 0);
  });

  it('only changes venue when the seller names another one', async () => {
    const t = await setUp('room');
    await t.list({ sourceVenueId: 'A', seenAt: later(1) });
    await t.list({ sourceVenueId: 'A', venueId: OTHER, seenAt: later(2) });
    await t.list({ sourceVenueId: 'A', seenAt: later(3) });
    assert.equal((await t.changes()).length, 0, 'the same place, filed under another of our venues and back');
    await t.list({ sourceVenueId: 'B', venueId: OTHER, seenAt: later(4) });
    assert.equal((await t.show()).venueId, OTHER);
    const { change } = await t.page();
    assert.deepEqual([change!.previously, change!.now, change!.directionsUrl], [
      `${PREFIX} Hall`,
      `${PREFIX} Annex · Oakland`,
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${PREFIX} Annex, Oakland`)}`,
    ]);
  });

  it('does nothing while it is switched off', async () => {
    const t = await setUp('off');
    delete process.env.SCHEDULE_CHANGES;
    await t.list(MOVED);
    assert.equal((await t.show()).date, '2031-02-20');
    assert.equal((await t.changes()).length, 0);
    assert.equal(await callerFor(t.userId).schedule.forShow({ showId: t.showId }), null);
  });

  it("says nothing of somebody else's show", async () => {
    const t = await setUp('mine');
    await t.list(MOVED);
    const other = callerFor(await person('other'));
    const { change } = await t.page();
    await assert.rejects(other.schedule.forShow({ showId: t.showId }), /not found/i);
    await assert.rejects(other.schedule.acknowledge({ showId: t.showId, changeId: change!.id }), /not found/i);
    await assert.rejects(other.schedule.setDeliveryReminder({ showId: t.showId, date: '2031-03-01' }), /not found/i);
  });
});

describe('postponed, then on again', () => {
  it('waits without a date, then names the conflict on the new one', async () => {
    const t = await setUp('postponed');
    await createTestShow({ id: fakeUuid(PREFIX, 'clash'), userId: t.userId, venueId: OTHER, state: 'ticketed', date: '2031-03-20' });
    await t.list({ status: 'postponed', seenAt: later(1) });
    let page = await t.page();
    assert.deepEqual([page.status, page.change!.now, page.change!.canAcknowledge, page.conflict, page.delivery], ['postponed', 'Date pending', false, null, null]);
    await t.list({ ...MOVED, seenAt: later(2) });
    page = await t.page();
    assert.equal(page.change!.previously, 'Date pending');
    assert.equal(page.conflict!.title, 'Possible same-day conflict');
    assert.match(page.conflict!.detail, /Thu, Mar 20, 2031 · Time pending · .*Annex$/);
    await db.update(shows).set({ sourceRefs: { startTime: '20:00' } }).where(eq(shows.id, fakeUuid(PREFIX, 'clash')));
    assert.match((await t.page()).conflict!.title, /^Possible/, 'the other venue has no time zone');
    await db.update(venues).set({ timeZone: 'America/Los_Angeles' }).where(eq(venues.id, OTHER));
    assert.match((await t.page()).conflict!.title, /^Overlaps with/);
    await db.update(shows).set({ sourceRefs: { startTime: '13:00' } }).where(eq(shows.id, fakeUuid(PREFIX, 'clash')));
    assert.equal((await t.page()).conflict, null);
  });
});

describe('the pass and the private calendar', () => {
  it('keep one entry through a move and a cancellation, and the pass comes back once', async () => {
    Object.assign(process.env, PLANS);
    const t = await setUp('pass');
    const now = new Date('2031-01-06T12:00:00Z');
    await claimPass(db, t.userId, t.showId, now);
    await createTestShow({ id: fakeUuid(PREFIX, 'unrelated'), userId: t.userId, venueId: OTHER, state: 'ticketed', date: '2031-03-01' });
    const url = await openFeed(db, t.userId);
    assert.equal(await openFeed(db, t.userId), url);
    const token = /\/api\/calendar\/([a-z2-7]{24})\.ics$/.exec(url)![1]!;
    const read = async (at = now) => entry(await readFeed(db, token, at), t.showId);
    assert.equal((await read())!.DTSTART, '20310221T030000Z');
    assert.equal((await read())!.SEQUENCE, '0');
    assert.doesNotMatch((await readFeed(db, token, now))!, /unrelated|Annex|Row F|120\.00|earplugs/);

    await t.list(MOVED);
    const moved = (await read())!;
    const first = (await readFeed(db, token, now))!;
    assert.match(first, /20310321T020000Z/);
    assert.deepEqual([moved.SEQUENCE, moved.DTSTART, moved.STATUS], ['1', '20310321T020000Z', 'CONFIRMED']);
    const access = await getAccess(db, t.userId, now);
    assert.equal(access.tier === 'pass' && access.endsAt?.toISOString(), '2031-03-21T19:00:00.000Z');

    await t.list({ ...MOVED, status: 'cancelled', seenAt: later(4) });
    await t.list({ ...MOVED, status: 'cancelled', seenAt: later(5) });
    const cancelled = (await read())!;
    assert.deepEqual([cancelled.SEQUENCE, cancelled.STATUS, cancelled.DTSTART], ['2', 'CANCELLED', '20310321T020000Z']);
    assert.equal((await t.page(now)).change!.passRestored, true);
    for (const key of Object.keys(PLANS)) delete process.env[key];
    assert.equal((await t.page(now)).change!.passRestored, false, 'nobody offers a pass where everything is open already');
    Object.assign(process.env, PLANS);
    assert.equal((await t.show()).pricePaid, '120.00');

    await claimPass(db, t.userId, fakeUuid(PREFIX, 'unrelated'), now);
    await t.list({ ...MOVED, status: 'cancelled', seenAt: later(6) });
    const { passRestored, passUsedSince } = (await t.page(now)).change!;
    assert.deepEqual([passRestored, passUsedSince], [false, true], 'it no longer offers a pass that is used');
    const [pass] = await db.select().from(showPasses).where(eq(showPasses.userId, t.userId));
    assert.equal(pass!.showId, fakeUuid(PREFIX, 'unrelated'));
    assert.equal(await t.push(), 1, 'the cancellation, which took the place of the move');

    await revokeFeed(db, t.userId);
    assert.equal(await readFeed(db, token, now), null);
    assert.notEqual(await openFeed(db, t.userId), url);
    assert.equal((await db.select().from(calendarFeeds).where(eq(calendarFeeds.userId, t.userId))).length, 1);
  });

  it('is refused without a plan', async () => {
    Object.assign(process.env, PLANS);
    const t = await setUp('free');
    await assert.rejects(callerFor(t.userId).schedule.subscribe(), /Pro/);
    await t.list(MOVED);
    assert.equal((await t.show()).date, '2031-02-20', 'changes are followed for Pro and for the show on a pass');
    assert.equal((await callerFor(t.userId).schedule.calendar({}))!.tier, 'none');
  });
});

describe('who can read a calendar', () => {
  it('not with the address of an account that was taken away, and not without end', async () => {
    const t = await setUp('reader');
    const token = /([a-z2-7]{24})\.ics$/.exec(await openFeed(db, t.userId))![1]!;
    assert.ok(await readFeed(db, token, SEEN));
    assert.equal(await readFeed(db, token, SEEN, () => false), null);
    await db.update(users).set({ approved: false }).where(eq(users.id, t.userId));
    assert.equal(await readFeed(db, token, SEEN), null);
    await db.update(users).set({ approved: true }).where(eq(users.id, t.userId));
    process.env.BILLING_MODE = 'test';
    assert.equal(await readFeed(db, token, SEEN), null, 'they have to subscribe first, so Settings is closed to them');
    delete process.env.BILLING_MODE;
    for (let i = 1; i < 30; i++) await readFeed(db, token, SEEN);
    await assert.rejects(readFeed(db, token, SEEN), FeedBusyError);
  });
});

describe('postponed past its old date', () => {
  const PAST = '2024-02-20';
  const putOff = async (name: string, state: 'ticketed' | 'watching') => {
    const t = await setUp(name, { state, date: PAST, seat: null, pricePaid: null });
    await t.list({ localDate: PAST, seenAt: later(1) });
    await t.list({ localDate: PAST, status: 'postponed', seenAt: later(2) });
    return t;
  };

  it('stays ahead through an edit, and gets its new date', async () => {
    const t = await putOff('waiting', 'ticketed');
    const edit = (date: string) =>
      callerFor(t.userId).shows.update({
        showId: t.showId, kind: 'concert', headliner: { name: `${PREFIX} act` }, venue: { name: `${PREFIX} Hall`, city: 'Oakland', country: 'US' }, date, seat: 'Row G',
      });
    await edit(PAST);
    assert.equal((await t.show()).state, 'ticketed');
    await t.list({ ...MOVED, seenAt: later(3) });
    assert.deepEqual([(await t.show()).date, (await t.show()).state], ['2031-03-20', 'ticketed']);
    await edit('2024-03-01');
    assert.equal((await t.show()).state, 'past', 'a date typed by hand counts');
  });

  it('stays ahead when a save is repeated, which keeps the new date', async () => {
    const t = await putOff('repeated', 'ticketed');
    const sent = {
      kind: 'concert' as const, headliner: { name: `${PREFIX} act` }, venue: { name: `${PREFIX} Hall`, city: 'Oakland', country: 'US' },
      date: PAST, hasTickets: true,
    };
    const again = { ...sent, showId: t.showId, seat: 'Row G', sent: [sent] };
    await callerFor(t.userId).shows.update(again);
    assert.deepEqual([(await t.show()).state, (await t.show()).seat], ['ticketed', 'Row G']);
    await t.list({ ...MOVED, seenAt: later(3) });
    const late = await callerFor(t.userId).shows.update({ ...again, date: '2024-03-01' });
    assert.deepEqual([late?.date, late?.state, late?.keptNewer], ['2031-03-20', 'ticketed', ['date']]);
  });

  it('becomes ticketed when a ticket is added to a watched one', async () => {
    const t = await putOff('bought', 'watching');
    const [match] = await savedShows(db, t.userId, [PAST]);
    assert.equal(await addToSavedShow(db, t.userId, match!, { date: PAST, hasTickets: true, seat: 'Row G', sourceRefs: {} } as unknown as Parameters<typeof addToSavedShow>[3]), true);
    assert.deepEqual([(await t.show()).state, (await t.show()).seat], ['ticketed', 'Row G']);
  });
});

describe('a change somebody forwarded', () => {
  const change = (more: Partial<Extract<EmailUpdate, { kind: 'change' }>>): EmailUpdate => ({
    kind: 'change', headliner: 'X', production_name: null, venue_name: null, venue_city: null, date: '2031-02-20', time: null, link: null,
    change: 'date', new_date: null, new_time: null, new_venue: null, refund_by: null, ...more,
  });
  const forward = async (userId: string, showId: string | null, key: string, update: EmailUpdate) => {
    const id = fakeUuid(PREFIX, `mail-${userId}-${key}`);
    await db.insert(emailImports).values({ id, userId, messageKey: id, status: 'update', showId, update, receivedAt: SEEN });
    return id;
  };

  it('moves the show once and refuses what is older', async () => {
    const t = await setUp('mail');
    const first = await forward(t.userId, t.showId, 'a', change({ new_date: '2031-03-20', new_time: '20:00' }));
    assert.equal(await applyEmailChange(db, t.userId, first), 'applied');
    assert.equal(await applyEmailChange(db, t.userId, first), 'already');
    const copy = await forward(t.userId, t.showId, 'b', change({ new_date: '2031-03-20', new_time: '20:00' }));
    assert.equal(await applyEmailChange(db, t.userId, copy), 'already');
    const old = await forward(t.userId, t.showId, 'c', change({ new_date: '2031-02-27' }));
    assert.equal(await applyEmailChange(db, t.userId, old), 'older');
    assert.equal((await t.show()).date, '2031-03-20');
    const [pick] = await passShows(db, t.userId, { now: SEEN });
    assert.match(pick!.start!, /^8 PM/, 'the pass picker knows the new start');
    assert.equal((await t.changes()).length, 1);
    assert.match((await t.page()).change!.checked, /^From an email you forwarded/);
    // The seller says the same a day later.
    await t.list({ ...MOVED, localTime: '20:00' });
    assert.equal((await t.changes()).length, 1);
    assert.equal(await t.push(), 0, 'they told us, so nobody tells them');
  });

  it('gives the show page its evening, and a start its owner corrects stays', async () => {
    const t = await setUp('evening');
    const api = callerFor(t.userId).shows;
    await db.update(shows).set({ performanceId: null }).where(eq(shows.id, t.showId));
    await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'a', change({ new_date: '2031-03-20', new_time: '20:30' })));
    const evening = await api.detail({ showId: t.showId });
    assert.deepEqual([evening.date, evening.clock?.start, evening.clock?.zone, evening.schedule], ['2031-03-20', '20:30', 'PT', null]);
    const plan = { showId: t.showId, doors: null, ends: null, entrance: null, entryNotes: null };
    assert.equal((await api.setPlan({ ...plan, forDate: '2031-03-20', start: '21:00', was: { start: '20:30' } })).clock?.start, '21:00');
    await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'b', change({ date: '2031-03-20', change: 'postponed' })));
    assert.equal((await api.detail({ showId: t.showId })).schedule, 'postponed');
    // Home reads the list, also once the old date has passed.
    const listed = async () => (await api.list({})).find((show) => show.id === t.showId)?.schedule;
    assert.equal(await listed(), 'postponed');
    await db.update(shows).set({ date: '2024-02-20' }).where(eq(shows.id, t.showId));
    await db.update(showSchedules).set({ forDate: '2024-02-20' }).where(eq(showSchedules.showId, t.showId));
    assert.equal(await listed(), 'postponed');
    process.env.SCHEDULE_CHANGES = 'off';
    assert.equal((await api.detail({ showId: t.showId })).schedule, null);
  });

  it('keeps a start that the show did not have', async () => {
    const t = await setUp('nostart');
    await db.delete(showAnnouncementLinks).where(eq(showAnnouncementLinks.showId, t.showId));
    const mail = await forward(t.userId, t.showId, 'a', change({ change: 'time', new_time: '20:30' }));
    assert.equal(await applyEmailChange(db, t.userId, mail), 'applied');
    assert.equal((await callerFor(t.userId).shows.detail({ showId: t.showId })).clock?.start, '20:30');
    assert.equal((await t.changes()).length, 0, 'nothing was said before, so nothing changed');
  });

  it('is done with an email that says what the show says already', async () => {
    const t = await setUp('known');
    const room = await forward(t.userId, t.showId, 'a', change({ change: 'venue', new_venue: `${PREFIX} hall` }));
    assert.equal(await applyEmailChange(db, t.userId, room), 'already');
    const refund = { refund_by: { date: '2031-01-21', time: null, zone: null } };
    assert.equal(await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'b', change(refund))), 'applied');
    const again = await forward(t.userId, t.showId, 'c', change(refund));
    assert.equal(await applyEmailChange(db, t.userId, again), 'already');
    const [mail] = await db.select().from(emailImports).where(eq(emailImports.id, again));
    assert.deepEqual([mail!.status, mail!.update], ['imported', null]);
  });

  it("can't reach another account's show", async () => {
    const t = await setUp('victim');
    const other = await person('thief');
    const mail = await forward(other, null, 'a', change({ change: 'cancelled' }));
    assert.equal(await applyEmailChange(db, other, mail, { showId: t.showId }), 'gone');
    assert.equal(await applyEmailChange(db, t.userId, mail, { showId: t.showId }), 'gone');
    assert.equal((await t.show()).ticketStatus, null);
  });

  it('says so when it does not know what changed', async () => {
    const t = await setUp('vague');
    assert.equal(await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'a', change({}))), 'incomplete');
  });

  it('cancels without giving a pass back: anybody can write an email', async () => {
    Object.assign(process.env, PLANS);
    const t = await setUp('mailcancel');
    await claimPass(db, t.userId, t.showId, new Date('2031-01-06T12:00:00Z'));
    assert.equal(await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'a', change({ change: 'cancelled' }))), 'applied');
    assert.equal((await t.page()).status, 'cancelled');
    const [pass] = await db.select().from(showPasses).where(eq(showPasses.userId, t.userId));
    assert.equal(pass!.showId, t.showId);
    await t.list({ status: 'cancelled', seenAt: later(1) });
    const [back] = await db.select().from(showPasses).where(eq(showPasses.userId, t.userId));
    assert.equal(back!.showId, null, 'the seller says so too');
    assert.equal((await t.page()).change!.passRestored, true);
  });

  it('goes with the account, when its venue has no other shows', async () => {
    const t = await setUp('leaving');
    const alone = fakeUuid(PREFIX, 'leaving-hall');
    await createTestVenue({ id: alone, name: `${PREFIX} Loft`, city: 'Oakland' });
    const before = fakeUuid(PREFIX, 'show-leaving-first');
    await createTestShow({ id: before, userId: t.userId, venueId: alone, state: 'ticketed', date: '2031-02-19' });
    await db.update(shows).set({ venueId: alone }).where(eq(shows.id, t.showId));
    for (const [key, showId] of [['a', t.showId], ['b', before]] as const) {
      const mail = await forward(t.userId, showId, key, change({ date: null, new_date: '2031-03-20' }));
      assert.equal(await applyEmailChange(db, t.userId, mail), 'applied');
    }
    await db.delete(users).where(eq(users.id, t.userId));
    assert.equal((await db.select().from(venues).where(eq(venues.id, alone))).length, 0);
  });

  it('moves a show out of a venue that nothing else uses', async () => {
    const t = await setUp('lastone');
    const alone = fakeUuid(PREFIX, 'alone');
    await createTestVenue({ id: alone, name: `${PREFIX} Cellar`, city: 'Oakland' });
    await db.update(shows).set({ venueId: alone }).where(eq(shows.id, t.showId));
    const mail = await forward(t.userId, t.showId, 'a', change({ change: 'venue', new_venue: `${PREFIX} Annex` }));
    assert.equal(await applyEmailChange(db, t.userId, mail), 'applied');
    assert.equal((await t.show()).venueId, OTHER);
    assert.equal((await db.select().from(venues).where(eq(venues.id, alone))).length, 0);
    assert.equal((await t.page()).change!.previously, `${PREFIX} Cellar`);
  });

  it('reminds of the last refund deadline only', async () => {
    const t = await setUp('refund', { ticketUrl: 'https://tickets.example/show' });
    const now = new Date('2031-01-10T12:00:00Z');
    const by = (date: string, time: string | null, link: string) =>
      change({ change: 'postponed', refund_by: { date, time, zone: 'PT' }, link });
    await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'a', by('2031-01-21', '17:00', 'https://evil.example/refund')));
    let { refund } = await t.page(now);
    assert.deepEqual([refund!.deadline, refund!.url, refund!.canRemind], ['Request by Jan 21 · 5 PM PT', 'https://tickets.example/show', true]);
    await callerFor(t.userId).schedule.setRefundReminder({ showId: t.showId, on: true });
    await applyEmailChange(db, t.userId, await forward(t.userId, t.showId, 'b', by('2031-01-24', '17:00', 'https://www.axs.com/refund')));
    ({ refund } = await t.page(now));
    assert.deepEqual([refund!.deadline, refund!.url, refund!.reminder], ['New deadline · Jan 24 · 5 PM PT', 'https://www.axs.com/refund', true]);
    assert.equal(await t.push(new Date('2031-01-21T02:00:00Z')), 0, 'the old deadline is no longer announced');
    assert.equal(await t.push(new Date('2031-01-24T01:30:00Z')), 1);
    assert.equal(await t.push(new Date('2031-01-24T03:00:00Z')), 1);
    assert.match(JSON.stringify(t.sent[0]!.payload), /refund deadline/);
  });
});

describe('waiting for a delivery', () => {
  it('reminds once in the morning, and not after the show was cancelled', async () => {
    const t = await setUp('delivery');
    const me = callerFor(t.userId).schedule;
    await assert.rejects(me.setDeliveryReminder({ showId: t.showId, date: '2031-02-21' }), /before the show/);
    await assert.rejects(me.setDeliveryReminder({ showId: t.showId, date: '2020-02-21' }), /later day/);
    await db.update(shows).set({ alertsMuted: true }).where(eq(shows.id, t.showId));
    await me.setDeliveryReminder({ showId: t.showId, date: '2031-02-14' });
    const [unmuted] = await db.select({ muted: shows.alertsMuted }).from(shows).where(eq(shows.id, t.showId));
    assert.equal(unmuted!.muted, false, 'asking to be told ends the silence');
    assert.match((await t.page(SEEN)).delivery!.label, /^Check delivery · Fri, Feb 14$/);
    assert.equal(await t.push(new Date('2031-02-14T10:00:00Z')), 0);
    assert.equal(await t.push(new Date('2031-02-14T18:00:00Z')), 1);
    assert.equal(await t.push(new Date('2031-02-14T19:00:00Z')), 1);
    // Queued, taken away before it went out, and set again.
    await me.setDeliveryReminder({ showId: t.showId, date: '2031-02-16' });
    const morning = new Date('2031-02-16T18:00:00Z');
    await queueDueScheduleReminders(db, morning, { userIds: [t.userId] });
    await me.setDeliveryReminder({ showId: t.showId, date: null });
    assert.equal(await t.push(morning), 1);
    await me.setDeliveryReminder({ showId: t.showId, date: '2031-02-16' });
    assert.equal(await t.push(morning), 2);
    await me.setDeliveryReminder({ showId: t.showId, date: '2031-02-15' });
    await t.list({ status: 'postponed', seenAt: later(1) });
    t.sent.length = 0;
    await t.push(new Date('2031-02-15T18:00:00Z'));
    assert.ok(t.sent.every((m) => !JSON.stringify(m.payload).includes('delivery')));
  });
});

describe('a watched show given another performance', () => {
  /** As if the venue's own website had it. */
  async function fromSite(sourceId: string, localTime: string, room: string) {
    const [production] = await db.insert(listedProductions).values({
      source: PREFIX, url: `https://hall.example/${sourceId}`, title: 'Room', firstSeenAt: SEEN, lastSeenAt: SEEN,
    }).returning();
    const [listed] = await db.insert(listedPerformances).values({
      productionId: production!.id, sourceId, localDate: '2031-02-20', localTime, timeZone: 'America/Los_Angeles', status: 'scheduled', room, firstSeenAt: SEEN, lastSeenAt: SEEN,
    }).returning();
    const [performance] = await db.update(performances).set({ sourceId: listed!.id }).where(eq(performances.sourceId, sourceId)).returning();
    return performance!.id;
  }

  // The evening of a day with a matinee, and something its seller said about it.
  async function setUpTwo(name: string, to: Partial<PerformanceInput>) {
    process.env.SHOW_ALERTS = 'on';
    const t = await setUp(name, { state: 'watching' });
    await t.list({ localTime: '14:00' }, 'matinee');
    const matinee = await fromSite(`${name}-matinee`, '14:00', 'Main Stage');
    const [evening] = await db.select().from(performances).where(eq(performances.sourceId, `${name}-main`));
    await db.update(shows).set({ performanceId: evening!.id }).where(eq(shows.id, t.showId));
    await t.list({ ...to, seenAt: later(1) });
    assert.equal((await t.changes()).length, 1);
    const detail = () => callerFor(t.userId).shows.detail({ showId: t.showId });
    return { ...t, matinee, detail, watch: (performanceId: string | null) => callerFor(t.userId).discover.watchlist({ announcementId: fakeUuid(PREFIX, `ann-${name}`), performanceId }) };
  }

  for (const [what, to] of Object.entries({
    moved: { localTime: '20:00' }, postponed: { status: 'postponed' as const }, cancelled: { status: 'cancelled' as const },
  })) {
    it(`leaves behind that the other one was ${what}, straight or by way of no date`, async () => {
      for (const way of ['straight', 'undated']) {
        const t = await setUpTwo(`${what}-${way}`, to);
        if (way === 'undated') {
          await t.watch(null);
          const open = await t.detail();
          assert.deepEqual([open.date, open.schedule, open.ticketStatus], [null, null, null]);
          await callerFor(t.userId).sales.setDate({ showId: t.showId, choice: { performanceId: t.matinee } });
        } else {
          assert.equal((await t.watch(t.matinee)).ticketStatus, null);
        }
        const show = await t.detail();
        assert.deepEqual([show.date, show.showTime, show.schedule, show.ticketStatus], ['2031-02-20', '14:00', null, null], way);
        assert.deepEqual([(await t.page()).status, (await t.page()).change], [null, null], way);
        assert.equal(await t.push(), 0, 'its news isn’t theirs any more');
      }
    });
  }

  it('names the listing’s room only while it is still at that venue', async () => {
    process.env.SHOW_ALERTS = 'on';
    const t = await setUp('room');
    const performanceId = await fromSite('room-main', '19:00', 'Old Theater');
    await db.update(shows).set({ performanceId }).where(eq(shows.id, t.showId));
    const room = async () => (await callerFor(t.userId).shows.detail({ showId: t.showId })).listing?.room;
    assert.equal(await room(), 'Old Theater');
    await db.update(shows).set({ venueId: OTHER }).where(eq(shows.id, t.showId));
    assert.equal(await room(), null);
  });
});
