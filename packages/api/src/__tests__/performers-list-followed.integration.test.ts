/**
 * Integration test for performers.list with follow-only artists.
 *
 * Regression coverage for the LEFT JOIN added in PR2 (artists IA cleanup):
 * a Spotify-imported follow with no logged shows must still render a row
 * on /artists. Without the JOIN, the Get Started hub's "Import artists
 * from Spotify" door has no visible destination.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, eq, performers, shows, showPerformers, userPerformerFollows } from '@showbook/db';
import { appRouter } from '../root';
import { createContext } from '../trpc';
import {
  callerFor,
  cleanupByPrefix,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'plf01a';
const USER_ID = `${PREFIX}-user`;

const VENUE = fakeUuid(PREFIX, 'venue');
const SHOW_PERF = fakeUuid(PREFIX, 'showperf');
const FOLLOW_ONLY = fakeUuid(PREFIX, 'followonly');
const BOTH = fakeUuid(PREFIX, 'both');

const SHOW_A = fakeUuid(PREFIX, 'showA');
const SHOW_B = fakeUuid(PREFIX, 'showB');
const STATES = fakeUuid(PREFIX, 'states');

/** Days from now, as a UTC calendar date. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('performers.list — follow-only artists', () => {
  before(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(USER_ID);
    await createTestVenue({ id: VENUE, name: `${PREFIX} venue`, city: 'NYC' });

    await db.insert(performers).values([
      { id: SHOW_PERF, name: `${PREFIX} ShowOnly` },
      { id: FOLLOW_ONLY, name: `${PREFIX} FollowOnly` },
      { id: BOTH, name: `${PREFIX} Both` },
    ]).onConflictDoNothing();

    // SHOW_PERF: headliner of a past show. Not followed.
    // BOTH: headliner of an upcoming show AND followed.
    // FOLLOW_ONLY: followed only, no shows.
    await db.insert(shows).values([
      { id: SHOW_A, userId: USER_ID, venueId: VENUE, kind: 'concert', state: 'past', date: '2024-01-15' },
      { id: SHOW_B, userId: USER_ID, venueId: VENUE, kind: 'concert', state: 'ticketed', date: '2099-12-01' },
    ]).onConflictDoNothing();

    await db.insert(showPerformers).values([
      { showId: SHOW_A, performerId: SHOW_PERF, role: 'headliner', sortOrder: 0 },
      { showId: SHOW_B, performerId: BOTH, role: 'headliner', sortOrder: 0 },
    ]).onConflictDoNothing();

    await db.insert(userPerformerFollows).values([
      { userId: USER_ID, performerId: BOTH },
      { userId: USER_ID, performerId: FOLLOW_ONLY },
    ]).onConflictDoNothing();
  });

  after(async () => {
    await cleanupByPrefix(PREFIX);
  });

  it('returns followed artists with no shows alongside show-derived artists', async () => {
    const result = await callerFor(USER_ID).performers.list();
    const byId = new Map(result.map((r) => [r.id, r]));

    const showOnly = byId.get(SHOW_PERF);
    assert.ok(showOnly, 'show-derived performer should appear');
    assert.equal(showOnly!.isFollowed, false);
    assert.equal(showOnly!.showCount, 1);
    assert.equal(showOnly!.pastShowsCount, 1);
    assert.match(showOnly!.lastSeen ?? '', /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(showOnly!.nextShow, null);

    const followOnly = byId.get(FOLLOW_ONLY);
    assert.ok(followOnly, 'follow-only performer must appear (Spotify-import case)');
    assert.equal(followOnly!.isFollowed, true);
    assert.equal(followOnly!.showCount, 0);
    assert.equal(followOnly!.pastShowsCount, 0);
    assert.equal(followOnly!.futureShowsCount, 0);
    assert.equal(followOnly!.lastSeen, null);
    assert.equal(followOnly!.firstSeen, null);

    const both = byId.get(BOTH);
    assert.ok(both, 'show-derived AND followed performer must appear exactly once');
    assert.equal(both!.isFollowed, true);
    assert.equal(both!.showCount, 1);
    assert.equal(both!.futureShowsCount, 1);
    // A show still to come is the next one, not the last time they were seen.
    assert.equal(both!.lastSeen, null);
    assert.equal(both!.firstSeen, null);
    assert.match(both!.nextShow ?? '', /^\d{4}-\d{2}-\d{2}$/);

    const ourIds = new Set([SHOW_PERF, FOLLOW_ONLY, BOTH]);
    const ours = result.filter((r) => ourIds.has(r.id));
    assert.equal(ours.length, 3, 'no duplicate rows when a performer matches both sources');
  });

  it('counts only shows they went to as seen, and tonight as still to come', async () => {
    await db.insert(performers).values({ id: STATES, name: `${PREFIX} States` });
    const seed = async (name: string, state: 'past' | 'ticketed' | 'watching', date: string) => {
      const id = fakeUuid(PREFIX, name);
      await db.insert(shows).values({ id, userId: USER_ID, venueId: VENUE, kind: 'concert', state, date });
      await db.insert(showPerformers).values({ showId: id, performerId: STATES, role: 'headliner', sortOrder: 0 });
      return id;
    };
    const read = async () => {
      const row = (await callerFor(USER_ID).performers.list()).find((r) => r.id === STATES)!;
      const detail = await callerFor(USER_ID).performers.detail({ performerId: STATES });
      for (const key of ['firstSeen', 'lastSeen', 'nextShow'] as const) assert.equal(detail[key], row[key]);
      return { past: row.pastShowsCount, future: row.futureShowsCount, last: row.lastSeen, next: row.nextShow };
    };

    // Saved but never went.
    await seed('saved', 'watching', day(-30));
    assert.deepEqual(await read(), { past: 0, future: 0, last: null, next: null });

    // Tickets for a day that is over, before the nightly job ran.
    await seed('ticket', 'ticketed', day(-3));
    // Marked Went during the evening: seen, and no longer next.
    const tonight = await seed('tonight', 'past', day(0));
    assert.deepEqual(await read(), { past: 2, future: 0, last: day(0), next: null });

    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, tonight));
    assert.deepEqual(await read(), { past: 1, future: 1, last: day(-3), next: day(0) });
  });

  it('keeps an evening show in the US ahead after the UTC day has turned', async (t) => {
    await db.insert(performers).values({ id: fakeUuid(PREFIX, 'late'), name: `${PREFIX} Late` });
    const id = fakeUuid(PREFIX, 'lateshow');
    await db.insert(shows).values({ id, userId: USER_ID, venueId: VENUE, kind: 'concert', state: 'ticketed', date: '2030-06-11' });
    await db.insert(showPerformers).values({ showId: id, performerId: fakeUuid(PREFIX, 'late'), role: 'headliner', sortOrder: 0 });
    const caller = appRouter.createCaller(
      createContext({ session: { user: { id: USER_ID } }, timeZone: 'America/Los_Angeles' }),
    );
    const read = () => caller.performers.detail({ performerId: fakeUuid(PREFIX, 'late') });
    // 8 PM in Los Angeles on the day of the show.
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-06-12T03:00:00Z') });
    assert.equal((await read()).nextShow, '2030-06-11');
    assert.equal((await read()).lastSeen, null);
    // After midnight there.
    t.mock.timers.setTime(Date.parse('2030-06-12T08:00:00Z'));
    assert.equal((await read()).nextShow, null);
    assert.equal((await read()).lastSeen, '2030-06-11');
  });
  it('keeps a festival next until its last day', async () => {
    const performerId = fakeUuid(PREFIX, 'fest');
    await db.insert(performers).values({ id: performerId, name: `${PREFIX} Fest` });
    const id = fakeUuid(PREFIX, 'festshow');
    await db.insert(shows).values({
      id, userId: USER_ID, venueId: VENUE, kind: 'festival', state: 'ticketed', date: day(-1), endDate: day(1),
    });
    await db.insert(showPerformers).values({ showId: id, performerId, role: 'headliner', sortOrder: 0 });
    const read = () => callerFor(USER_ID).performers.detail({ performerId });
    assert.equal((await read()).nextShow, day(-1));
    assert.equal((await read()).lastSeen, null);
    await db.update(shows).set({ date: day(-3), endDate: day(-1) }).where(eq(shows.id, id));
    assert.equal((await read()).nextShow, null);
    assert.equal((await read()).lastSeen, day(-3));
  });
});
