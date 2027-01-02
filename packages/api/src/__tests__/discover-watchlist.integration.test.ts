/**
 * discover.watchlist must be idempotent per user and announcement. A double
 * tap on a slow network, or two queued offline watches replaying, used to
 * insert two watching shows for one announcement.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/discover-watchlist.integration.test.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, announcements, performers, shows, showAnnouncementLinks } from '@showbook/db';
import { and, eq, inArray } from 'drizzle-orm';
import {
  callerFor,
  cleanupByPrefix,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'aabbf0c7';
const USER = `${PREFIX}-user`;
const OTHER_USER = `${PREFIX}-other`;
const VENUE = fakeUuid(PREFIX, 'venue');
const PERFORMER = fakeUuid(PREFIX, 'perf');
const ANN = fakeUuid(PREFIX, 'ann');
const ANN_RACE = fakeUuid(PREFIX, 'race');

async function linkedShows(userId: string, announcementId: string) {
  return db
    .select({ id: shows.id, state: shows.state })
    .from(showAnnouncementLinks)
    .innerJoin(shows, eq(showAnnouncementLinks.showId, shows.id))
    .where(
      and(
        eq(showAnnouncementLinks.announcementId, announcementId),
        eq(shows.userId, userId),
      ),
    );
}

describe('discover.watchlist idempotency', () => {
  before(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(USER);
    await createTestUser(OTHER_USER);
    await createTestVenue({ id: VENUE, name: `${PREFIX} Hall`, city: 'NYC' });
    // A linked headliner keeps the router off matchOrCreatePerformer, which
    // can call Ticketmaster.
    await db.insert(performers).values({ id: PERFORMER, name: `${PREFIX} Band` }).onConflictDoNothing();
    for (const id of [ANN, ANN_RACE]) {
      await db
        .insert(announcements)
        .values({
          id,
          venueId: VENUE,
          kind: 'concert',
          headliner: `${PREFIX} Band`,
          headlinerPerformerId: PERFORMER,
          showDate: '2030-06-01',
          onSaleStatus: 'on_sale',
          source: 'ticketmaster',
        })
        .onConflictDoNothing();
    }
  });

  after(async () => {
    // Shows created by the router get random ids, so clear them by owner.
    await db.delete(shows).where(inArray(shows.userId, [USER, OTHER_USER]));
    await cleanupByPrefix(PREFIX);
  });

  it('returns the existing show on a repeat watch instead of inserting another', async () => {
    const first = await callerFor(USER).discover.watchlist({ announcementId: ANN });
    const second = await callerFor(USER).discover.watchlist({ announcementId: ANN });

    assert.equal(second.id, first.id);
    const rows = await linkedShows(USER, ANN);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.state, 'watching');
  });

  it('still lets another user watch the same announcement', async () => {
    const mine = await callerFor(USER).discover.watchlist({ announcementId: ANN });
    const theirs = await callerFor(OTHER_USER).discover.watchlist({ announcementId: ANN });

    assert.notEqual(theirs.id, mine.id);
    assert.equal((await linkedShows(OTHER_USER, ANN)).length, 1);
  });

  // Concurrent calls share one in-process pool, so this exercises the
  // re-check inside the transaction more than true parallel requests; the
  // advisory lock covers those.
  it('creates one show when several watches race', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        callerFor(USER).discover.watchlist({ announcementId: ANN_RACE }),
      ),
    );

    assert.equal(new Set(results.map((r) => r.id)).size, 1);
    assert.equal((await linkedShows(USER, ANN_RACE)).length, 1);
  });

  it('watches again after an unwatch', async () => {
    const before = await callerFor(USER).discover.watchlist({ announcementId: ANN });
    await callerFor(USER).discover.unwatchlist({ announcementId: ANN });
    assert.equal((await linkedShows(USER, ANN)).length, 0);

    const after = await callerFor(USER).discover.watchlist({ announcementId: ANN });
    assert.notEqual(after.id, before.id);
    assert.equal((await linkedShows(USER, ANN)).length, 1);
  });

  it('says when watching again would not bring everything back', async () => {
    const caller = callerFor(USER);
    for (const [edit, restorable] of [
      [{}, true],
      [{ notes: 'Ask Sam' }, false],
      [{ date: '2031-02-03' }, false],
      [{ date: null }, true],
    ] as const) {
      const show = await caller.discover.watchlist({ announcementId: ANN });
      if (Object.keys(edit).length) await db.update(shows).set(edit).where(eq(shows.id, show.id));
      assert.deepEqual(await caller.discover.unwatchlist({ announcementId: ANN }), { success: true, restorable });
    }
  });

  it('keeps a show the user has tickets for, and lists it as saved', async () => {
    const caller = callerFor(USER);
    const show = await caller.discover.watchlist({ announcementId: ANN });
    assert.deepEqual(await caller.discover.savedShows(), []);

    for (const state of ['ticketed', 'past'] as const) {
      await db.update(shows).set({ state }).where(eq(shows.id, show.id));
      const result = await caller.discover.unwatchlist({ announcementId: ANN });
      assert.deepEqual(result, { success: false, restorable: false, state });
      assert.deepEqual(await linkedShows(USER, ANN), [{ id: show.id, state }]);
      assert.deepEqual(await caller.discover.savedShows(), [
        { announcementId: ANN, showId: show.id, state },
      ]);
    }
    // Someone else's list is untouched by it.
    assert.deepEqual(await callerFor(OTHER_USER).discover.savedShows(), []);
  });
});
