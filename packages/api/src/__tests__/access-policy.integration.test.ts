/**
 * Free, Pass and Pro against Postgres: who may spend, the one free pass, and
 * what the nightly jobs still do. Each test uses its own accounts.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/access-policy.integration.test.ts
 */

import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, gte, inArray, like, sql } from 'drizzle-orm';
import {
  accounts,
  announcements,
  db,
  emailForwardingAddresses,
  emailImports,
  performances,
  performers,
  pgClient,
  showAnnouncementLinks,
  showPasses,
  showPerformers,
  shows,
  usedTrials,
  userPerformerFollows,
  userSubscriptions,
  userVenueFollows,
  users,
  venues,
} from '@showbook/db';
import { DEMO_USER_ID } from '@showbook/shared';
import { getAccess, paidWork, planCovers, planIncludesShow } from '../access-policy';
import { runAsUser, runForTarget } from '../cost-actor';
import { PlanRequiredError } from '../daily-limit';
import { forwardingAddress, inboundEmailConfig } from '../inbound-email/config';
import { processInboundEmail } from '../inbound-email/process';
import { readFlyer } from '../flyer';
import { recordPerformance } from '../performances';
import { loadHypeSource, loadPlaylistShow } from '../playlist-source';
import { admitPassUse, claimPass, extendPass, passShows, prepareSetlist, restorePass } from '../show-pass';
import { chargePaidCall, reserveLlmSpend, takeFestivalFill, takeSetlistFmCall, takeTicketmasterCall } from '../spend';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'acc3550a';
const VENUE = fakeUuid(PREFIX, 'venue');
const OTHER_VENUE = fakeUuid(PREFIX, 'other-venue');
const LA = 'America/Los_Angeles';
const DAY = 86_400_000;
const user = (name: string) => `${PREFIX}-${name}`;
const showId = (name: string) => fakeUuid(PREFIX, name);
const saved = { ...process.env };
const STARTED = new Date(Date.now() - 1000);

/** Before every show below, which are all on 2031-05-10. */
const NOW = new Date('2031-05-01T12:00:00Z');
const at = (iso: string) => new Date(iso);

async function cleanup() {
  await db.delete(shows).where(like(shows.userId, `${PREFIX}%`));
  await db.delete(performances).where(eq(performances.source, PREFIX));
  await cleanupByPrefix(PREFIX);
  // Has no link to an account. The names below are the same every run.
  await db.delete(usedTrials).where(gte(usedTrials.usedAt, STARTED));
}

async function account(name: string, showNames: string[] = [], state: 'watching' | 'ticketed' = 'watching') {
  const id = user(name);
  await createTestUser(id);
  for (const show of showNames) {
    await createTestShow({ id: showId(show), userId: id, venueId: VENUE, state, date: '2031-05-10' });
    // So that none of them looks like another.
    await db.update(shows).set({ seat: show }).where(eq(shows.id, showId(show)));
  }
  return id;
}

async function subscribe(userId: string, values: Partial<typeof userSubscriptions.$inferInsert> = {}) {
  await db.insert(userSubscriptions).values({
    userId, store: 'stripe', sandbox: true, productId: 'showbook_monthly',
    periodStartedAt: new Date(Date.now() - DAY), expiresAt: new Date('2032-01-01T00:00:00Z'), ...values,
  });
}

const passOf = async (userId: string) =>
  (await db.select().from(showPasses).where(eq(showPasses.userId, userId)))[0];
const tier = async (userId: string, now = NOW) => (await getAccess(db, userId, now)).tier;
const as = <T>(userId: string, fn: () => T) => runAsUser({ userId, exempt: false }, fn);

before(async () => {
  await cleanup();
  for (const id of [VENUE, OTHER_VENUE]) {
    await createTestVenue({ id, name: `${PREFIX} ${id === VENUE ? 'Hall' : 'Club'}`, city: 'Los Angeles', stateRegion: 'CA' });
  }
  await db.update(venues).set({ timeZone: LA }).where(eq(venues.id, VENUE));
});
after(cleanup);
beforeEach(() => {
  process.env.BILLING_MODE = 'test';
  process.env.ACCESS_POLICY = 'enforce';
  process.env.TOKEN_KEY = '0'.repeat(64);
});
afterEach(() => {
  process.env = { ...saved };
});

describe('00D who may spend', () => {
  it('changes nothing while it is off, or on a live server', async () => {
    const id = await account('off', ['off']);
    for (const env of [
      { ACCESS_POLICY: '', BILLING_MODE: 'off' },
      { ACCESS_POLICY: 'enforce', BILLING_MODE: 'off' },
      { ACCESS_POLICY: 'enforce', BILLING_MODE: 'live' },
      { ACCESS_POLICY: 'enforce', BILLING_MODE: 'test', DATABASE_URL: 'postgresql://localhost/showbook_prod' },
    ]) {
      Object.assign(process.env, env);
      assert.equal(await planCovers(db, { kind: 'user', userId: id, exempt: false }, { api: 'x' }), true);
      assert.equal(await paidWork(db), null);
      assert.equal(await as(id, takeTicketmasterCall), true);
      await as(id, () => chargePaidCall('places.photo'));
      assert.equal(await callerFor(id).pass.status(), null);
      await assert.rejects(callerFor(id).pass.shows(), { code: 'NOT_FOUND' });
      await assert.rejects(callerFor(id).pass.claim({ showId: showId('off') }), { code: 'NOT_FOUND' });
    }
    assert.equal(await passOf(id), undefined);
  });

  it('gives each kind of account its tier', async () => {
    const accounts: Array<[string, Partial<typeof userSubscriptions.$inferInsert> | null, string]> = [
      ['free', null, 'free'],
      ['monthly', {}, 'pro'],
      ['old-apple-product', { store: 'app_store', productId: 'showbook_yearly' }, 'pro'],
      ['trial', { isTrial: true }, 'pro'],
      ['cancelled-still-paid', { willRenew: false }, 'pro'],
      ['expired', { willRenew: false, expiresAt: new Date('2031-04-30T00:00:00Z') }, 'free'],
      // A refund ends the period on the spot.
      ['refunded', { expiresAt: new Date(Date.now() - 1000), willRenew: false, refundedIds: ['sub_x'] }, 'free'],
    ];
    for (const [name, subscription, expected] of accounts) {
      const id = await account(name);
      if (subscription) await subscribe(id, subscription);
      assert.equal(await tier(id), expected, name);
    }
    const lifetime = await account('lifetime');
    const { email } = (await db.query.users.findFirst({ where: eq(users.id, lifetime) }))!;
    process.env.BILLING_FREE_EMAILS = email!;
    assert.equal(await tier(lifetime), 'pro');
    assert.equal(await tier(DEMO_USER_ID), 'free');
  });

  it('refuses a free account every paid call and shared key, and nothing in the logbook', async () => {
    const id = await account('refused', ['refused']);
    await as(id, async () => {
      await assert.rejects(chargePaidCall('places.photo'), PlanRequiredError);
      await assert.rejects(reserveLlmSpend('openai/gpt-oss-120b', { maxInputTokens: 10, maxOutputTokens: 10 }), PlanRequiredError);
      assert.equal(await takeTicketmasterCall(), false);
      assert.equal(await takeSetlistFmCall(), false);
      assert.equal(await takeFestivalFill(), false);
    });
    const caller = callerFor(id);
    const made = await caller.shows.create({
      kind: 'theatre', headliner: { name: 'A Play' }, venue: { name: 'A New Room', city: 'Fresno' }, date: '2020-02-02',
    });
    assert.ok(made);
    assert.equal((await caller.shows.list({})).length, 2);
    assert.equal(await caller.subscription.status(), null, 'the old paywall stays out of the way');
  });

  it('costs nothing for 50 free accounts asking for 20 venue photos each', async () => {
    const ids = Array.from({ length: 50 }, (_, n) => user(`crowd-${n}`));
    await Promise.all(ids.map((id) => createTestUser(id)));
    const asked = await Promise.allSettled(ids.flatMap((id) =>
      Array.from({ length: 20 }, () => as(id, () => chargePaidCall('places.photo')))));
    assert.equal(asked.length, 1000);
    assert.ok(asked.every((a) => a.status === 'rejected' && a.reason instanceof PlanRequiredError));
    const [{ rows } = { rows: -1 }] = await pgClient<{ rows: number }[]>`
      SELECT count(*)::int AS rows FROM mcpbg_counters WHERE key LIKE ${`%${PREFIX}-crowd-%`}`;
    assert.equal(rows, 0, 'no meter was touched');
  });

  it('is read again at every call, so losing Pro stops work already queued', async () => {
    const id = await account('downgraded');
    await subscribe(id);
    assert.equal(await as(id, takeTicketmasterCall), true);
    await db.update(userSubscriptions).set({ willRenew: false, expiresAt: new Date(Date.now() - 1000) }).where(eq(userSubscriptions.userId, id));
    assert.equal(await as(id, takeTicketmasterCall), false);
  });

  it('covers only the show and venue of a pass', async () => {
    const id = await account('pass-scope', ['scope-mine', 'scope-other']);
    await claimPass(db, id, showId('scope-mine'), new Date());
    const allowed = (target: Parameters<typeof runForTarget>[0]) => as(id, () => runForTarget(target, takeTicketmasterCall));
    assert.equal(await allowed({ showId: showId('scope-mine') }), true);
    assert.equal(await allowed({ venueId: VENUE }), true);
    assert.equal(await allowed({ showId: showId('scope-other') }), false);
    assert.equal(await allowed({ venueId: OTHER_VENUE }), false);
    assert.equal(await allowed({}), false);
    assert.equal(await as(id, takeTicketmasterCall), false);
  });
});

describe('04C what the subscription page is told', () => {
  const soon = () => new Date(Date.now() + 20 * DAY);
  const follow = async (userId: string, artists: number, places: string[]) => {
    for (let i = 0; i < artists; i += 1) {
      const performerId = fakeUuid(PREFIX, `${userId}-${i}`);
      await db.insert(performers).values({ id: performerId, name: `${PREFIX} ${userId} ${i}` });
      await db.insert(userPerformerFollows).values({ userId, performerId });
    }
    for (const venueId of places) await db.insert(userVenueFollows).values({ userId, venueId });
  };

  it('keeps access while either of two stores runs, and ends with the last', async () => {
    const id = await account('two-stores', ['two-stores-show']);
    await subscribe(id, { expiresAt: soon() });
    await subscribe(id, { store: 'app_store', productId: 'showbook_yearly', expiresAt: soon() });
    await follow(id, 5, [VENUE, OTHER_VENUE]);
    const status = async () => (await callerFor(id).pass.status())!;
    const both = await status();
    assert.deepEqual([both.tier, both.webRefunded, both.followsOver], ['pro', false, 0]);
    assert.deepEqual(both.stores.map((s) => [s.store, s.state]).sort(), [['app_store', 'active'], ['stripe', 'active']]);

    const change = (store: 'stripe' | 'app_store', values: Partial<typeof userSubscriptions.$inferInsert>) =>
      db.update(userSubscriptions).set(values).where(and(eq(userSubscriptions.userId, id), eq(userSubscriptions.store, store)));
    await change('stripe', { expiresAt: new Date(), willRenew: false, refundedIds: ['sub_1'] });
    const one = await status();
    assert.deepEqual([one.tier, one.webRefunded, one.stores.map((s) => s.store)], ['pro', true, ['app_store']]);

    // Nothing is deleted with it: they choose which follows stay active.
    await change('app_store', { expiresAt: new Date(), paymentFailedAt: new Date() });
    const none = await status();
    assert.deepEqual([none.tier, none.passAvailable, none.followsOver], ['free', true, 3]);
    assert.deepEqual(none.stores.map((s) => s.state), ['unpaid']);
    const { artists, venues: places, limits } = await callerFor(id).follows.list();
    assert.deepEqual([artists.length, places.length, limits], [5, 2, { artists: 3, venues: 1 }]);
    const keep = artists.slice(2).map((a) => a.id);
    await callerFor(id).follows.setActive({ artistIds: keep, venueIds: [OTHER_VENUE] });
    const kept = await callerFor(id).follows.list();
    assert.deepEqual(kept.artists.filter((a) => a.active).map((a) => a.id).sort(), [...keep].sort());
    assert.equal((await db.select().from(shows).where(eq(shows.userId, id))).length, 1);
  });

  it('can look for a pretend purchase without a store to ask', async () => {
    const id = await account('restoring');
    assert.deepEqual(await callerFor(id).subscription.refresh(), { open: false });
    await subscribe(id, { store: 'app_store', expiresAt: soon() });
    assert.deepEqual(await callerFor(id).subscription.refresh(), { open: true });
  });
});

describe('00D the pass', () => {
  it('goes to one show when two phones claim at once', async () => {
    const id = await account('race', ['race-a', 'race-b']);
    const claims = await Promise.allSettled(['race-a', 'race-b'].map((name) => claimPass(db, id, showId(name), NOW)));
    assert.deepEqual(claims.map((c) => c.status).sort(), ['fulfilled', 'rejected']);
    const held = (await passOf(id))!.showId!;
    // The reply got lost: asking again for the same show succeeds.
    assert.equal((await claimPass(db, id, held, NOW)).showId, held);
  });

  it('reads one flyer on a pass, and the same picture again for free', async () => {
    const id = await account('flyer', ['flyer']);
    const reads: string[] = [];
    let limit = false;
    const charge = async () => {
      if (limit) throw new Error('daily limit');
    };
    const read = (image: string, fail = false) =>
      readFlyer(db, id, image, async (sent) => {
        reads.push(sent);
        if (fail) throw new Error('timeout');
        return { title: 'Rent', kind: 'theatre', link: null, stops: [] };
      }, charge);
    await claimPass(db, id, showId('flyer'), new Date());
    // The day's limit takes nothing off the pass.
    limit = true;
    await assert.rejects(read('zero'), /daily limit/);
    limit = false;
    await assert.rejects(read('one', true), /timeout/);
    assert.equal((await read('one')).title, 'Rent');
    await assert.rejects(read('two'), (err: unknown) => err instanceof PlanRequiredError);
    assert.deepEqual(reads, ['one', 'one']);
  });

  it("refuses another account's show, a show that is over, and one without a date", async () => {
    await account('owner', ['owned']);
    const id = await account('refusals', ['undated']);
    await db.update(shows).set({ date: null }).where(eq(shows.id, showId('undated')));
    await assert.rejects(claimPass(db, id, showId('owned'), NOW), { code: 'NOT_FOUND' });
    await assert.rejects(claimPass(db, id, showId('undated'), NOW), /Pick a date/);
    await assert.rejects(claimPass(db, user('owner'), showId('owned'), at('2031-06-01T00:00:00Z')), /over/);
    assert.equal(await passOf(id), undefined);
  });

  it("ends at the end of the venue's day, or at noon after a ticket", async () => {
    const id = await account('ends', ['ends']);
    const { endsAt } = await claimPass(db, id, showId('ends'), NOW);
    assert.equal(endsAt.toISOString(), '2031-05-11T07:00:00.000Z'); // midnight in Los Angeles
    assert.equal(await tier(id, at('2031-05-11T06:59:00Z')), 'pass');
    assert.equal(await tier(id, at('2031-05-11T07:00:00Z')), 'free');

    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, showId('ends')));
    // A ticket found too late doesn't bring it back.
    assert.equal(await extendPass(db, id, showId('ends'), at('2031-05-11T08:00:00Z')), false);
    assert.equal(await tier(id, at('2031-05-11T08:00:00Z')), 'free');
    assert.equal(await extendPass(db, id, showId('ends'), NOW), true);
    assert.equal(await extendPass(db, id, showId('ends'), NOW), false);
    assert.equal(await tier(id, at('2031-05-11T18:59:00Z')), 'pass');
    assert.equal(await tier(id, at('2031-05-11T19:00:00Z')), 'free');
  });

  it('can be looked at for every show it could go on, without using it', async () => {
    const id = await account('look', ['look-watch', 'look-over', 'look-undated', 'look-cancelled', 'look-later']);
    await createTestShow({ id: showId('look-ticket'), userId: id, venueId: VENUE, state: 'ticketed', date: '2031-05-09' });
    const set = (name: string, values: Partial<typeof shows.$inferInsert>) =>
      db.update(shows).set(values).where(eq(shows.id, showId(name)));
    const performance = (name: string, more: object) =>
      recordPerformance(db, { source: PREFIX, sourceId: name, venueId: VENUE, localDate: '2031-05-10', timeZone: LA, ...more });
    await set('look-watch', { performanceId: (await performance('look-watch', { localTime: '19:00' })).id });
    await set('look-cancelled', { performanceId: (await performance('look-cancelled', { status: 'cancelled' })).id });
    await set('look-over', { date: '2031-04-30' });
    await set('look-undated', { date: null });
    await set('look-later', { date: '2032-01-02', kind: 'theatre', productionName: 'The Play' });

    const found = await passShows(db, id, { now: NOW });
    assert.deepEqual(found.map((s) => s.id), ['look-ticket', 'look-watch', 'look-later'].map(showId));
    assert.deepEqual(found.map(({ until, ticketed }) => [until, ticketed]), [
      ['Sat, May 10, 2031 · noon PT', true],
      ['Sat, May 10, 2031 · 7 PM PT', false],
      ['Fri, Jan 2, 2032 · end of day PT', false],
    ]);
    assert.equal(found[2]!.title, 'The Play');
    assert.equal(await passOf(id), undefined);
    // Nobody else's.
    assert.deepEqual(await passShows(db, await account('look-other'), { now: NOW }), []);

    const before = await callerFor(id).pass.status();
    assert.deepEqual([before?.tier, before?.passAvailable, before?.pass], ['free', true, null]);
    assert.equal(before?.subscription.state, 'none');
    await callerFor(id).pass.claim({ showId: showId('look-later') });
    const after = await callerFor(id).pass.status();
    assert.deepEqual([after?.tier, after?.passAvailable, after?.pass?.title], ['pass', false, 'The Play']);
    // The app's lock stays out of it.
    assert.equal(await callerFor(id).subscription.status(), null);
  });

  it('says which performance, by its listed time, its ticket or its seat', async () => {
    const id = await account('when', ['when-listed', 'when-ticket', 'when-moved', 'when-seat', 'when-none']);
    const set = (name: string, values: Partial<typeof shows.$inferInsert>) =>
      db.update(shows).set({ state: 'ticketed', ...values }).where(eq(shows.id, showId(name)));
    const performance = async (name: string, localDate: string, localTime: string) =>
      (await recordPerformance(db, { source: PREFIX, sourceId: name, venueId: VENUE, localDate, localTime, timeZone: LA })).id;
    const date = '2031-05-10';
    await set('when-listed', { date, seat: null, performanceId: await performance('when-listed', date, '13:00'), sourceRefs: { startTime: '12:00' } });
    await set('when-ticket', { date, sourceRefs: { startTime: '19:30' }, seat: 'FLOOR' });
    // Moved to the next day at 9 PM: this ticket is still for the 10th.
    await set('when-moved', { date, seat: null, performanceId: await performance('when-moved', '2031-05-11', '21:00'), sourceRefs: { startTime: '20:00' } });
    await set('when-seat', { date, sourceRefs: { startTime: 'soon' }, seat: 'GA' });
    await set('when-none', { date, seat: ' ' });
    const found = new Map((await passShows(db, id, { now: NOW })).map((show) => [show.id, [show.start, show.seat]]));
    assert.deepEqual(
      ['when-listed', 'when-ticket', 'when-moved', 'when-seat', 'when-none'].map((name) => found.get(showId(name))),
      [['1 PM PT', null], ['7:30 PM PT', 'FLOOR'], ['8 PM PT', null], [null, 'GA'], [null, null]],
    );
  });

  it("can't be used on either of two tickets that look the same, until a start tells them apart", async () => {
    const names = ['twin-a', 'twin-b', 'twin-seat', 'twin-timed'];
    const id = await account('twins', names, 'ticketed');
    const [matinee, evening, seated, timed] = names.map(showId) as [string, string, string, string];
    const same = { kind: 'theatre' as const, productionName: 'Summer Sky and the Unusually Long Evening' };
    for (const [show, more] of [
      [matinee, { seat: 'GA', notes: 'Matinee with Sam' }],
      [evening, { seat: 'ga ', notes: 'Evening with Alex', sourceRefs: { gmailMessageId: 'm1', wallet: { serialNumber: 's1' } } }],
      [seated, { seat: 'Row F' }],
      [timed, { seat: 'GA', sourceRefs: { startTime: '20:00' } }],
    ] as const) await db.update(shows).set({ ...same, ...more }).where(eq(shows.id, show));
    const caller = callerFor(id);

    const twins = async () => (await passShows(db, id, { now: NOW })).filter((s) => s.lookalike).map((s) => s.id).sort();
    assert.deepEqual(await twins(), [matinee, evening].sort());
    for (const show of [matinee, evening]) await assert.rejects(claimPass(db, id, show, NOW), /same details/);
    assert.equal(await passOf(id), undefined);

    // Each is opened with its own note, and leads to the other.
    const ticket = await caller.pass.ticket({ showId: evening });
    assert.deepEqual([ticket?.show.note, ticket?.other, ticket?.zone], ['Evening with Alex', matinee, 'Pacific Time']);
    assert.equal(await caller.pass.ticket({ showId: seated }), null);
    await account('twins-other');
    await assert.rejects(callerFor(user('twins-other')).pass.ticket({ showId: evening }), { code: 'NOT_FOUND' });
    await assert.rejects(callerFor(user('twins-other')).pass.confirmStart({ showId: evening, time: '19:00' }), { code: 'NOT_FOUND' });
    await assert.rejects(caller.pass.confirmStart({ showId: evening, time: '25:00' }));

    await caller.pass.confirmStart({ showId: evening, time: '19:00' });
    assert.deepEqual(await twins(), []);
    const named = (await passShows(db, id, { now: NOW })).find((s) => s.start === '7 PM PT');
    assert.equal(named?.id, evening);
    // Where the ticket came from stays, or it would be imported twice.
    const [refs] = await db.select({ refs: shows.sourceRefs }).from(shows).where(eq(shows.id, evening));
    assert.deepEqual(refs!.refs, {
      gmailMessageId: 'm1', wallet: { serialNumber: 's1' }, startTime: '19:00', startTimeTyped: true,
    });
    // A start typed wrong can be corrected. One from an import can't be changed here.
    const again = await caller.pass.ticket({ showId: evening });
    assert.deepEqual([again?.time, again?.other, again?.show.typed], ['19:00', null, true]);
    await caller.pass.confirmStart({ showId: evening, time: '13:00' });
    await caller.pass.confirmStart({ showId: evening, time: '19:00' });
    await assert.rejects(caller.pass.confirmStart({ showId: timed, time: '13:00' }), { code: 'NOT_FOUND' });
    assert.equal(await caller.pass.ticket({ showId: timed }), null);
    assert.equal(await passOf(id), undefined, 'looking and confirming use nothing');
    await claimPass(db, id, named!.id, NOW);
    assert.equal((await passOf(id))?.showId, evening);
    const [kept] = await db.select({ notes: shows.notes, seat: shows.seat }).from(shows).where(eq(shows.id, evening));
    assert.deepEqual(kept, { notes: 'Evening with Alex', seat: 'ga ' });
  });

  it('can be used on a performance that was saved twice', async () => {
    const id = await account('twice', ['twice-a', 'twice-b'], 'ticketed');
    await db.update(shows).set({ seat: 'GA', sourceRefs: { startTime: '19:00' } }).where(eq(shows.userId, id));
    await claimPass(db, id, showId('twice-b'), NOW);
    assert.equal((await passOf(id))?.showId, showId('twice-b'));
  });

  it("keeps a listed performance's own start", async () => {
    const id = await account('listed', ['listed']);
    const performance = await recordPerformance(db, {
      source: PREFIX, sourceId: 'listed', venueId: VENUE, localDate: '2031-05-10', localTime: '20:00', timeZone: LA,
    });
    await db.update(shows).set({ performanceId: performance.id }).where(eq(shows.id, showId('listed')));
    await assert.rejects(callerFor(id).pass.confirmStart({ showId: showId('listed'), time: '13:00' }), { code: 'NOT_FOUND' });
  });

  it('follows the listing of a show watched in Discover, which no performance is tied to', async () => {
    const watched = async (name: string, ...times: (string | [string, string])[]) => {
      const id = await account(name, [name]);
      const [listed] = await db.insert(announcements).values({
        venueId: VENUE, kind: 'concert', headliner: name, showDate: '2031-05-10', runStartDate: '2031-05-10', runEndDate: '2031-05-10',
        source: 'ticketmaster', sourceEventId: `${PREFIX}-${name}`, onSaleStatus: 'on_sale',
      }).returning();
      await db.insert(showAnnouncementLinks).values({ showId: showId(name), announcementId: listed!.id });
      const say = (localTime: string, status?: 'cancelled', event = '') => recordPerformance(db, {
        source: PREFIX, sourceId: `${name}-${localTime}${event}`, venueId: VENUE, announcementId: listed!.id, localDate: '2031-05-10', localTime, timeZone: LA, status,
      });
      for (const time of times) await (typeof time === 'string' ? say(time) : say(time[0], undefined, time[1]));
      return { id, say };
    };
    const one = await watched('found', '20:00');
    const [found] = await passShows(db, one.id, { now: NOW });
    assert.deepEqual([found?.start, found?.until], ['8 PM PT', 'Sat, May 10, 2031 · 8 PM PT']);
    await assert.rejects(callerFor(one.id).pass.confirmStart({ showId: showId('found'), time: '13:00' }), { code: 'NOT_FOUND' });
    const { endsAt } = await claimPass(db, one.id, showId('found'), NOW);
    assert.equal(endsAt.toISOString(), '2031-05-11T03:00:00.000Z');
    assert.deepEqual([await tier(one.id, at('2031-05-11T02:59:00Z')), await tier(one.id, endsAt)], ['pass', 'free']);
    await one.say('20:00', 'cancelled');
    assert.equal((await passOf(one.id))!.claimedAt, null, 'given back');

    // Nobody said which of the two it is.
    const two = await watched('found-twice', '14:00', '20:00');
    const [unsure] = await passShows(db, two.id, { now: NOW });
    assert.deepEqual([unsure?.start, unsure?.until], [null, 'Sat, May 10, 2031 · end of day PT']);
    // The ticket says.
    await db.update(shows).set({ sourceRefs: { startTime: '14:00' } }).where(eq(shows.id, showId('found-twice')));
    assert.equal((await passShows(db, two.id, { now: NOW }))[0]?.start, '2 PM PT');

    // A ticket for a time the listing doesn't have isn't the one that gets called off.
    const other = await watched('found-other', '20:00');
    await db.update(shows).set({ sourceRefs: { startTime: '14:00' } }).where(eq(shows.id, showId('found-other')));
    await claimPass(db, other.id, showId('found-other'), NOW);
    await other.say('20:00', 'cancelled');
    assert.notEqual((await passOf(other.id))!.claimedAt, null);

    // Plain and VIP tickets for one performance: on while either is.
    const vip = await watched('found-vip', '20:00', ['20:00', 'vip']);
    assert.equal((await passShows(db, vip.id, { now: NOW }))[0]?.start, '8 PM PT');
    assert.equal((await callerFor(vip.id).shows.detail({ showId: showId('found-vip') })).clock?.start, '20:00');
    await claimPass(db, vip.id, showId('found-vip'), NOW);
    await vip.say('20:00', 'cancelled', 'vip');
    assert.notEqual((await passOf(vip.id))!.claimedAt, null);
    await vip.say('20:00', 'cancelled');
    assert.equal((await passOf(vip.id))!.claimedAt, null);
  });

  it('says the new day of a show that moved after the pass was used on it', async () => {
    const id = await account('pass-moved', ['pass-moved']);
    const set = (values: Partial<typeof shows.$inferInsert>) =>
      db.update(shows).set(values).where(eq(shows.id, showId('pass-moved')));
    await set({ date: '2031-05-10', state: 'ticketed', sourceRefs: { startTime: '19:00' } });
    await claimPass(db, id, showId('pass-moved'), NOW);
    const now = async () => {
      const [show] = await passShows(db, id, { showId: showId('pass-moved'), now: NOW });
      return [show!.day, show!.start];
    };
    for (const [date, day] of [
      ['2031-05-10', 'Sat, May 10, 2031'], ['2031-05-17', 'Sat, May 17, 2031'], ['2031-05-03', 'Sat, May 3, 2031'], [null, ''],
    ] as const) {
      await set({ date });
      assert.deepEqual(await now(), [day, date ? '7 PM PT' : '7 PM']);
    }
  });

  it('says the whole of a festival, and looks up the artist whose setlist it predicts', async () => {
    const id = await account('fest', ['fest']);
    const artist = fakeUuid(PREFIX, 'fest-artist');
    await db.insert(performers).values({ id: artist, name: `${PREFIX} Artist`, musicbrainzId: fakeUuid(PREFIX, 'mbid') });
    assert.equal((await passShows(db, id, { now: NOW }))[0]!.setlist, false);
    await db.update(shows).set({ kind: 'festival', endDate: '2031-05-12' }).where(eq(shows.id, showId('fest')));
    await db.insert(showPerformers).values({ showId: showId('fest'), performerId: artist, role: 'headliner', sortOrder: 0 });
    const [found] = await passShows(db, id, { now: NOW });
    assert.deepEqual([found!.setlist, found!.day, found!.until], [
      true, 'Sat, May 10 to Mon, May 12, 2031', 'Mon, May 12, 2031 · end of day PT',
    ]);

    const holder = globalThis as unknown as { __showbookSender?: unknown };
    const before = holder.__showbookSender;
    const sent: unknown[] = [];
    holder.__showbookSender = { send: async (...job: unknown[]) => void sent.push(job) };
    try {
      await as(id, () => prepareSetlist(db, id, showId('fest')));
    } finally {
      holder.__showbookSender = before;
    }
    assert.deepEqual(sent, [
      ['enrichment/setlist-corpus-fill', { performerId: artist, mode: 'predict', userId: id, showId: showId('fest') }],
    ]);
  });

  it("doesn't move when its owner edits the date", async () => {
    const id = await account('moved', ['moved']);
    await claimPass(db, id, showId('moved'), NOW);
    await db.update(shows).set({ date: '2033-01-01' }).where(eq(shows.id, showId('moved')));
    assert.equal(await tier(id, at('2031-05-12T00:00:00Z')), 'free');
  });

  it('is extended by marking the show as ticketed in the app', async () => {
    const id = await account('marks', ['marks']);
    await claimPass(db, id, showId('marks'), new Date());
    assert.equal((await passOf(id))!.ticketedAt, null);
    await callerFor(id).shows.updateState({ showId: showId('marks'), newState: 'ticketed' });
    assert.ok((await passOf(id))!.ticketedAt);
    // As if the first try had stopped right after marking the show.
    await db.update(showPasses).set({ ticketedAt: null }).where(eq(showPasses.userId, id));
    await callerFor(id).shows.updateState({ showId: showId('marks'), newState: 'ticketed' });
    assert.ok((await passOf(id))!.ticketedAt, 'a resend finishes it');
  });

  it('comes back once when the event is cancelled, and not again after it is reused', async () => {
    const id = await account('cancel', ['cancel-a', 'cancel-b']);
    const night = { source: PREFIX, sourceId: 'cancel', venueId: VENUE, localDate: '2031-05-10' };
    const performance = await recordPerformance(db, night);
    await db.update(shows).set({ performanceId: performance.id })
      .where(inArray(shows.id, [showId('cancel-a'), showId('cancel-b')]));
    await claimPass(db, id, showId('cancel-a'), NOW);
    for (let n = 0; n < 5; n++) assert.equal(await admitPassUse(db, id, showId('cancel-a'), 'email', `m${n}`), true);

    const cancelled = { ...night, status: 'cancelled' as const };
    await Promise.all([recordPerformance(db, cancelled), recordPerformance(db, cancelled)]);
    assert.equal(await tier(id), 'free');
    assert.equal((await passOf(id))!.claimedAt, null);

    // Un-cancelled and claimed for the same show again: the old notice is spent.
    const back = await recordPerformance(db, night);
    await claimPass(db, id, showId('cancel-b'), NOW);
    assert.equal(await restorePass(db, showId('cancel-b'), `${back.id}:${back.revision - 1}`), false);
    assert.equal(await tier(id), 'pass');
    assert.equal(await admitPassUse(db, id, showId('cancel-b'), 'email', 'm0'), true, 'its emails start over');
  });

  it('keeps running while the event is postponed without a new date', async () => {
    const id = await account('postponed', ['postponed']);
    const night = { source: PREFIX, sourceId: 'postponed', venueId: VENUE, localDate: '2031-05-10' };
    const performance = await recordPerformance(db, night);
    await db.update(shows).set({ performanceId: performance.id }).where(eq(shows.id, showId('postponed')));
    await claimPass(db, id, showId('postponed'), NOW);
    await recordPerformance(db, { ...night, status: 'postponed' });
    assert.equal(await tier(id, at('2031-08-01T00:00:00Z')), 'pass');
    await recordPerformance(db, { ...night, localDate: '2031-09-01' });
    assert.equal(await tier(id, at('2031-09-01T20:00:00Z')), 'pass');
    assert.equal(await tier(id, at('2031-09-02T08:00:00Z')), 'free');
  });

  it('reads five emails and one flyer, however many arrive at once', async () => {
    const id = await account('uses', ['uses']);
    await claimPass(db, id, showId('uses'), NOW);
    const use = (kind: 'email' | 'flyer', key: string) => admitPassUse(db, id, showId('uses'), kind, key);
    const emails = await Promise.all(Array.from({ length: 12 }, (_, n) => use('email', `m${n}`)));
    assert.equal(emails.filter(Boolean).length, 5);
    const flyers = await Promise.all(['f1', 'f2', 'f3'].map((key) => use('flyer', key)));
    assert.equal(flyers.filter(Boolean).length, 1);
    // A redelivery of one that was read is not a sixth.
    const admitted = `m${emails.indexOf(true)}`;
    assert.equal(await use('email', admitted), true);
    assert.equal(await admitPassUse(db, id, showId('race-a'), 'email', 'm1'), false);
  });
});

describe('00D one pass a person', () => {
  const marks = async () => Number((await db.select({ n: sql`count(*)` }).from(usedTrials))[0]!.n);
  const signUp = async (name: string, email: string, sub: string) => {
    const id = user(name);
    await db.insert(users).values({ id, email: `${PREFIX}-${email}@test.local` });
    await db.insert(accounts).values({ userId: id, type: 'oauth', provider: 'google', providerAccountId: `${PREFIX}-${sub}` });
    await createTestShow({ id: showId(name), userId: id, venueId: VENUE, state: 'watching', date: '2031-05-10' });
    return id;
  };
  const available = async (id: string) => (await callerFor(id).pass.status())!.passAvailable;
  const remove = (id: string) => callerFor(id).account.delete({ confirmation: 'DELETE' });

  it('stays used after deleting the account, by email or by sign-in', async () => {
    const first = await signUp('again-1', 'again', 'sub-again');
    assert.equal(await available(first), true);
    await claimPass(db, first, showId('again-1'), NOW);
    const before = await marks();
    await remove(first);
    assert.equal(await marks(), before + 2, 'only when the account goes, and only hashes');

    const sameSignIn = await signUp('again-2', 'new-address', 'sub-again');
    assert.equal(await available(sameSignIn), false);
    await assert.rejects(claimPass(db, sameSignIn, showId('again-2'), NOW), { code: 'CONFLICT' });
    assert.equal(await passOf(sameSignIn), undefined);
    // Deleted a second time, the new email is known too.
    await remove(sameSignIn);
    assert.equal(await available(await signUp('again-3', 'new-address', 'sub-new')), false);
  });

  it('is there again for somebody who never used it, or got it back', async () => {
    const unused = await signUp('unused-1', 'unused', 'sub-unused');
    const restored = await signUp('restored-1', 'restored', 'sub-restored');
    await claimPass(db, restored, showId('restored-1'), NOW);
    assert.equal(await restorePass(db, showId('restored-1'), 'cancelled-1'), true);
    const before = await marks();
    await remove(unused);
    await remove(restored);
    assert.equal(await marks(), before);
    assert.equal(await available(await signUp('unused-2', 'unused', 'sub-unused')), true);
    const back = await signUp('restored-2', 'restored', 'sub-restored');
    await claimPass(db, back, showId('restored-2'), NOW);

    // Nothing is kept while this is off, and nobody is asked for a key.
    Object.assign(process.env, { ACCESS_POLICY: '', BILLING_MODE: 'off', TOKEN_KEY: '' });
    await remove(back);
    assert.equal(await marks(), before);
  });
});

describe('00D predictions', () => {
  it('are for the show of a pass and for Pro, and for everybody while this is off', async () => {
    const artist = fakeUuid(PREFIX, 'predicted');
    await db.insert(performers).values({ id: artist, name: `${PREFIX}-predicted`, musicbrainzId: artist });
    const ids = {
      free: await account('sees-free', ['sees-free']),
      pass: await account('sees-pass', ['sees-pass', 'sees-pass-other']),
      pro: await account('sees-pro', ['sees-pro']),
    };
    await subscribe(ids.pro);
    for (const show of ['sees-free', 'sees-pass', 'sees-pass-other', 'sees-pro']) {
      await db.insert(showPerformers).values({ showId: showId(show), performerId: artist, role: 'headliner', sortOrder: 0 });
      await db.update(shows).set({ kind: 'concert' }).where(eq(shows.id, showId(show)));
    }
    await claimPass(db, ids.pass, showId('sees-pass'), NOW);
    const reason = async (id: string, show: string) => {
      const answer = await callerFor(id).setlistIntel.predictedSetlist({ showId: showId(show) });
      return answer.style === 'cold' ? answer.reason : answer.style;
    };
    // Nobody has setlists of this artist, which only those who may see them hear.
    assert.equal(await reason(ids.free, 'sees-free'), 'needs_pro');
    assert.equal(await reason(ids.pass, 'sees-pass-other'), 'needs_pro');
    assert.equal(await reason(ids.pass, 'sees-pass'), 'no_corpus');
    assert.equal(await reason(ids.pro, 'sees-pro'), 'no_corpus');
    assert.equal(await planIncludesShow(db, DEMO_USER_ID, showId('sees-free')), true);

    await db.update(shows).set({ kind: 'festival' }).where(eq(shows.id, showId('sees-free')));
    const { entries } = await callerFor(ids.free).setlistIntel.predictedFestivalSetlists({ showId: showId('sees-free') });
    assert.deepEqual(entries.map(({ prediction }) => prediction.style === 'cold' && prediction.reason), ['needs_pro']);
    const source = await loadPlaylistShow(db, ids.free, showId('sees-free'), 'hype');
    await assert.rejects(loadHypeSource(source), { message: 'prediction_cold:needs_pro' });

    Object.assign(process.env, { ACCESS_POLICY: '', BILLING_MODE: 'off' });
    assert.equal(await reason(ids.free, 'sees-free'), 'no_corpus');
  });
});

describe('00D forwarded mail', () => {
  const DOMAIN = 'in.example.test';
  const mail = (id: string) =>
    Buffer.from(
      `From: Ticketmaster <orders@ticketmaster.com>\r\nTo: x@${DOMAIN}\r\nSubject: Your ticket order confirmation\r\nMessage-ID: <${id.replace(' ', '.')}@mail.test>\r\nContent-Type: text/plain\r\n\r\nYou're going! Order confirmation. Seats: Row A. Venue: Hall. Total $50. Order ${id.split(' ')[0]}.\r\n`,
    );
  let reads = 0;
  const deliver = async (userId: string, token: string, id: string, headliner = 'The Band') => {
    await db.insert(emailForwardingAddresses).values({ userId, token }).onConflictDoNothing();
    return processInboundEmail(
      { recipient: forwardingAddress(token, inboundEmailConfig()!), raw: mail(id) },
      {
        extractFromEmail: async () => {
          reads++;
          return { headliner, date: '2031-05-10', venue_name: 'Hall', confidence: 'high' } as never;
        },
      },
    );
  };
  beforeEach(() => {
    reads = 0;
    process.env.INBOUND_EMAIL_DOMAIN = DOMAIN;
    process.env.INBOUND_EMAIL_SECRET = 'x'.repeat(40);
  });

  it('bounces for a free account before any AI reads it', async () => {
    const id = await account('mail-free');
    const result = await deliver(id, 'a'.repeat(24), 'one');
    assert.equal(result.outcome, 'pro_required');
    assert.match(result.reject!, /Showbook Pro/);
    assert.equal(reads, 0);
    assert.equal((await db.select().from(emailImports).where(eq(emailImports.userId, id))).length, 0);
  });

  it("keeps only the pass's own show, and stops after five", async () => {
    const id = await account('mail-pass', ['mail-pass']);
    const band = fakeUuid(PREFIX, 'the-band');
    await db.insert(performers).values({ id: band, name: 'The Band' });
    await db.insert(showPerformers).values({ showId: showId('mail-pass'), performerId: band, role: 'headliner', sortOrder: 0 });
    await claimPass(db, id, showId('mail-pass'), new Date());
    const token = 'b'.repeat(24);
    assert.equal((await deliver(id, token, 'p1')).outcome, 'pending');
    assert.equal((await deliver(id, token, 'p1')).outcome, 'duplicate');
    assert.equal((await deliver(id, token, 'p2', 'Somebody Else')).outcome, 'pro_required');
    for (const n of ['p3', 'p4', 'p5']) assert.equal((await deliver(id, token, n)).outcome, 'merged');
    assert.equal(reads, 5);
    assert.equal((await deliver(id, token, 'p6')).outcome, 'pro_required');
    assert.equal(reads, 5);
    // The third one forwarded again isn't a sixth email.
    assert.equal((await deliver(id, token, 'p3 again')).outcome, 'merged');
  });
});

describe('00D nightly jobs', () => {
  it('work only for covered shows, artists and venues', async () => {
    const free = await account('jobs-free', ['jobs-free']);
    const pass = await account('jobs-pass', ['jobs-pass', 'jobs-pass-other']);
    const pro = await account('jobs-pro', ['jobs-pro']);
    await subscribe(pro);
    await claimPass(db, pass, showId('jobs-pass'), NOW);
    const artist = (name: string) => fakeUuid(PREFIX, `artist-${name}`);
    for (const name of ['jobs-free', 'jobs-pass', 'jobs-pro', 'followed-free', 'followed-pro']) {
      await db.insert(performers).values({ id: artist(name), name: `${PREFIX} ${name}` });
    }
    for (const name of ['jobs-free', 'jobs-pass', 'jobs-pro']) {
      await db.insert(showPerformers).values({ showId: showId(name), performerId: artist(name), role: 'headliner', sortOrder: 0 });
    }
    await db.insert(userPerformerFollows).values([
      { userId: free, performerId: artist('followed-free') },
      { userId: pro, performerId: artist('followed-pro') },
    ]);
    await db.insert(userVenueFollows).values({ userId: free, venueId: OTHER_VENUE });

    const work = (await paidWork(db, NOW))!;
    assert.ok(work.userIds.includes(pro) && !work.userIds.includes(free) && !work.userIds.includes(pass));
    const covered = await db.select({ id: shows.id }).from(shows)
      .where(and(inArray(shows.userId, [free, pass, pro]), work.show()));
    assert.deepEqual(covered.map((s) => s.id).sort(), [showId('jobs-pass'), showId('jobs-pro')].sort());
    const artists = await db.select({ name: performers.name }).from(performers)
      .where(and(like(performers.name, `${PREFIX} %`), work.performer(performers.id)));
    assert.deepEqual(artists.map((a) => a.name.split(' ')[1]).sort(), ['followed-pro', 'jobs-pass', 'jobs-pro']);
    const rooms = await db.select({ id: venues.id }).from(venues)
      .where(and(inArray(venues.id, [VENUE, OTHER_VENUE]), work.venue(venues.id)));
    assert.deepEqual(rooms.map((v) => v.id), [VENUE]);
  });
});
