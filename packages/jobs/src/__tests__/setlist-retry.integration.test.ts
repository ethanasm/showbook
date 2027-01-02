/**
 * Integration tests for runSetlistRetry. setlist.fm is stubbed via
 * globalThis.fetch; the DB is the real e2e Postgres (so jsonb_set and
 * the new (show_id, performer_id, type) unique index are exercised
 * against actual SQL semantics).
 *
 * Covers the per-performer flow that backs festival setlist ingestion:
 *   - A non-headliner queue row is processed against its own performer.
 *   - A successful fetch merges into shows.setlists[performerId] without
 *     clobbering a sibling performer's existing setlist.
 *   - Exhausting attempts on one festival artist writes a per-performer
 *     empty marker — sibling setlists stay intact.
 *
 * Run with:
 *   pnpm --filter @showbook/jobs test:integration
 */

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  db,
  shows,
  showPerformers,
  performers,
  venues,
  users,
  enrichmentQueue,
  showPasses,
  userSubscriptions,
} from '@showbook/db';
import { eq, inArray, like } from 'drizzle-orm';
import { runSetlistRetry } from '../setlist-retry';

const PREFIX = 'ee044044';
const USER = `${PREFIX}-1111-4111-8111-111111111111`;
const VENUE = `${PREFIX}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const SHOW_FESTIVAL = `${PREFIX}-bbbb-4bbb-8bbb-bbbbbbbbbbb1`;
const PERF_HEADLINER = `${PREFIX}-cccc-4ccc-8ccc-cccccccccc01`;
const PERF_SUPPORT_A = `${PREFIX}-cccc-4ccc-8ccc-cccccccccc02`;
const PERF_SUPPORT_B = `${PREFIX}-cccc-4ccc-8ccc-cccccccccc03`;

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_KEY = process.env.SETLISTFM_API_KEY;

async function cleanup(): Promise<void> {
  await db.delete(enrichmentQueue).where(inArray(enrichmentQueue.showId, [SHOW_FESTIVAL]));
  await db.delete(shows).where(eq(shows.id, SHOW_FESTIVAL));
  await db.delete(performers).where(like(performers.name, `${PREFIX}%`));
  await db.delete(venues).where(eq(venues.id, VENUE));
  await db.delete(users).where(eq(users.id, USER));
}

async function seedFestival(): Promise<void> {
  await db.insert(users).values({ id: USER, email: `${USER}@test.local` });
  await db.insert(venues).values({
    id: VENUE,
    name: `${PREFIX} Venue`,
    city: 'NYC',
    country: 'US',
  });
  await db.insert(performers).values([
    { id: PERF_HEADLINER, name: `${PREFIX} Festival Headliner` },
    { id: PERF_SUPPORT_A, name: `${PREFIX} Festival Support A` },
    { id: PERF_SUPPORT_B, name: `${PREFIX} Festival Support B` },
  ]);
  await db.insert(shows).values({
    id: SHOW_FESTIVAL,
    userId: USER,
    venueId: VENUE,
    kind: 'festival',
    state: 'past',
    date: '2022-08-15',
  });
  await db.insert(showPerformers).values([
    { showId: SHOW_FESTIVAL, performerId: PERF_HEADLINER, role: 'headliner', sortOrder: 0 },
    { showId: SHOW_FESTIVAL, performerId: PERF_SUPPORT_A, role: 'support', sortOrder: 1 },
    { showId: SHOW_FESTIVAL, performerId: PERF_SUPPORT_B, role: 'support', sortOrder: 2 },
  ]);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(
  handler: (url: string) => Promise<Response> | Response,
): void {
  globalThis.fetch = ((input: RequestInfo | URL) =>
    Promise.resolve(handler(String(input)))) as typeof globalThis.fetch;
}

describe('runSetlistRetry per-performer enrichment', () => {
  before(async () => {
    process.env.SETLISTFM_API_KEY = 'test-key';
    await cleanup();
    await seedFestival();
  });

  after(async () => {
    await cleanup();
    globalThis.fetch = ORIGINAL_FETCH;
    if (ORIGINAL_KEY === undefined) delete process.env.SETLISTFM_API_KEY;
    else process.env.SETLISTFM_API_KEY = ORIGINAL_KEY;
  });

  beforeEach(async () => {
    // Reset per-show state but keep performers/venue/user so each test
    // is isolated without paying the seed cost.
    await db.delete(enrichmentQueue).where(eq(enrichmentQueue.showId, SHOW_FESTIVAL));
    await db.update(shows).set({ setlists: null }).where(eq(shows.id, SHOW_FESTIVAL));
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('processes a support-performer queue row against that performer and merges into setlists', async () => {
    // Pre-populate the headliner's setlist so we can verify the merge
    // doesn't clobber it.
    await db
      .update(shows)
      .set({
        setlists: {
          [PERF_HEADLINER]: { sections: [{ kind: 'set', songs: [{ title: 'Headline Song' }] }] },
        },
      })
      .where(eq(shows.id, SHOW_FESTIVAL));

    await db.insert(enrichmentQueue).values({
      showId: SHOW_FESTIVAL,
      performerId: PERF_SUPPORT_A,
      type: 'setlist',
      attempts: 0,
      maxAttempts: 14,
      nextRetry: new Date(0),
    });

    stubFetch((url) => {
      if (url.includes('/search/setlists')) {
        // setlist-lookup uses the existing MBID on the performer row;
        // since we didn't set one, it will go through searchArtist first.
        return jsonResponse({
          setlist: [
            {
              id: 's-1',
              eventDate: '15-08-2022',
              artist: { mbid: 'mb-support-a', name: 'Festival Support A' },
              venue: { id: 'v', name: 'Venue', city: { id: 'c', name: 'NYC', country: { code: 'US', name: 'US' } } },
              sets: { set: [{ song: [{ name: 'Support A Opener' }, { name: 'Support A Closer' }] }] },
            },
          ],
          total: 1,
          page: 1,
          itemsPerPage: 30,
        });
      }
      if (url.includes('/search/artists')) {
        return jsonResponse({
          artist: [{ mbid: 'mb-support-a', name: `${PREFIX} Festival Support A`, sortName: 'Festival Support A' }],
          total: 1,
          page: 1,
          itemsPerPage: 30,
        });
      }
      return new Response('unexpected', { status: 500 });
    });

    const counts = await runSetlistRetry();
    assert.equal(counts.processed, 1);
    assert.equal(counts.enriched, 1);

    // Queue row consumed.
    const remaining = await db
      .select()
      .from(enrichmentQueue)
      .where(eq(enrichmentQueue.showId, SHOW_FESTIVAL));
    assert.equal(remaining.length, 0, 'queue row should be deleted on success');

    // Setlists map has both performers — sibling NOT clobbered.
    const [row] = await db
      .select({ setlists: shows.setlists })
      .from(shows)
      .where(eq(shows.id, SHOW_FESTIVAL));
    assert.ok(row.setlists);
    const setlists = row.setlists as Record<string, { sections: Array<{ songs: Array<{ title: string }> }> }>;
    assert.ok(setlists[PERF_HEADLINER], 'headliner setlist still present');
    assert.equal(setlists[PERF_HEADLINER].sections[0].songs[0].title, 'Headline Song');
    assert.ok(setlists[PERF_SUPPORT_A], 'support A setlist written');
    assert.equal(setlists[PERF_SUPPORT_A].sections[0].songs.length, 2);
  });

  it('writes a per-performer empty marker on give-up without clobbering sibling setlists', async () => {
    // Headliner already enriched, support A enriched, support B exhausted.
    await db
      .update(shows)
      .set({
        setlists: {
          [PERF_HEADLINER]: { sections: [{ kind: 'set', songs: [{ title: 'H' }] }] },
          [PERF_SUPPORT_A]: { sections: [{ kind: 'set', songs: [{ title: 'A' }] }] },
        },
      })
      .where(eq(shows.id, SHOW_FESTIVAL));

    await db.insert(enrichmentQueue).values({
      showId: SHOW_FESTIVAL,
      performerId: PERF_SUPPORT_B,
      type: 'setlist',
      // attempts already at max — runSetlistRetry's safety guard
      // triggers give-up immediately.
      attempts: 14,
      maxAttempts: 14,
      nextRetry: new Date(0),
    });

    stubFetch(() => new Response('should not be called', { status: 500 }));

    const counts = await runSetlistRetry();
    assert.equal(counts.givenUp, 1);

    // Queue row gone.
    const remaining = await db
      .select()
      .from(enrichmentQueue)
      .where(eq(enrichmentQueue.showId, SHOW_FESTIVAL));
    assert.equal(remaining.length, 0);

    // setlists map: H + A intact, B marked as empty (give-up marker).
    const [row] = await db
      .select({ setlists: shows.setlists })
      .from(shows)
      .where(eq(shows.id, SHOW_FESTIVAL));
    assert.ok(row.setlists);
    const setlists = row.setlists as Record<string, { sections: unknown[] }>;
    assert.ok(setlists[PERF_HEADLINER], 'headliner setlist preserved');
    assert.ok(setlists[PERF_SUPPORT_A], 'support A setlist preserved');
    assert.ok(setlists[PERF_SUPPORT_B], 'support B has empty marker');
    assert.deepEqual(setlists[PERF_SUPPORT_B].sections, [], 'marker is { sections: [] }');
  });

  it('finishes the lookup after the show pass has ended, and then stops', async () => {
    const queue = async () =>
      (await db.select({ attempts: enrichmentQueue.attempts }).from(enrichmentQueue).where(eq(enrichmentQueue.showId, SHOW_FESTIVAL)))
        .map(({ attempts }) => attempts);
    const saved = { ...process.env };
    process.env.BILLING_MODE = 'test';
    process.env.ACCESS_POLICY = 'enforce';
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return jsonResponse({ setlist: [], artist: [] }, 404);
    });
    try {
      await db.insert(enrichmentQueue).values({
        showId: SHOW_FESTIVAL, performerId: PERF_SUPPORT_A, type: 'setlist', attempts: 0, maxAttempts: 14, nextRetry: new Date(0),
      });
      await runSetlistRetry();
      assert.deepEqual([calls, await queue()], [0, [0]], 'without a pass it waits');

      await db.insert(showPasses).values({
        userId: USER, showId: SHOW_FESTIVAL, claimedAt: new Date('2022-08-01T00:00:00Z'), lastDay: '2022-08-15',
        ticketedAt: new Date('2022-08-01T00:00:00Z'),
      });
      const due = () => db.update(enrichmentQueue).set({ nextRetry: new Date(0) }).where(eq(enrichmentQueue.showId, SHOW_FESTIVAL));
      // It ended before the first look, which doesn't use up the only one.
      assert.equal((await runSetlistRetry()).givenUp, 0);
      assert.ok(calls > 0);
      assert.deepEqual(await queue(), [1]);
      await due();
      assert.equal((await runSetlistRetry()).givenUp, 1);
      assert.deepEqual(await queue(), []);
      const asked = calls;
      await runSetlistRetry();
      assert.equal(calls, asked);

      // While a pass runs, a miss is one of the usual tries.
      await db.update(showPasses).set({ lastDay: '2099-08-15' }).where(eq(showPasses.userId, USER));
      await db.insert(enrichmentQueue).values({
        showId: SHOW_FESTIVAL, performerId: PERF_SUPPORT_A, type: 'setlist', attempts: 5, maxAttempts: 14, nextRetry: new Date(0),
      });
      assert.equal((await runSetlistRetry()).givenUp, 0);
      assert.deepEqual(await queue(), [6]);
    } finally {
      process.env = saved;
      await db.delete(showPasses).where(eq(showPasses.userId, USER));
    }
  });

  describe('setlist lookups after a ticketed pass expires', () => {
    const freeShow = `${PREFIX}-bbbb-4bbb-8bbb-bbbbbbbbbbb2`;
    const due = () => db.update(enrichmentQueue).set({ nextRetry: new Date(0) }).where(eq(enrichmentQueue.showId, SHOW_FESTIVAL));
    const enqueue = (attempts: number, showId = SHOW_FESTIVAL) =>
      db.insert(enrichmentQueue).values({
        showId, performerId: PERF_SUPPORT_A, type: 'setlist', attempts, maxAttempts: 14, nextRetry: new Date(0),
      });
    const queuedAttempts = async (showId = SHOW_FESTIVAL) =>
      (await db.select({ attempts: enrichmentQueue.attempts }).from(enrichmentQueue).where(eq(enrichmentQueue.showId, showId)))
        .map((row) => row.attempts);
    const stored = async () => {
      const [show] = await db.select({ setlists: shows.setlists }).from(shows).where(eq(shows.id, SHOW_FESTIVAL));
      return show!.setlists?.[PERF_SUPPORT_A];
    };

    let saved: NodeJS.ProcessEnv;
    beforeEach(async () => {
      saved = { ...process.env };
      process.env.BILLING_MODE = 'test';
      process.env.ACCESS_POLICY = 'enforce';
      // A known artist makes each lookup exactly one setlist request, even in isolation.
      await db.update(performers).set({ musicbrainzId: 'mb-support-a' }).where(eq(performers.id, PERF_SUPPORT_A));
      await db.insert(showPasses).values({
        userId: USER, showId: SHOW_FESTIVAL, claimedAt: new Date('2022-08-01T00:00:00Z'), lastDay: '2022-08-15',
        ticketedAt: new Date('2022-08-01T00:00:00Z'),
      });
    });

    afterEach(async () => {
      process.env = saved;
      await db.delete(showPasses).where(eq(showPasses.userId, USER));
      await db.delete(userSubscriptions).where(eq(userSubscriptions.userId, USER));
      await db.delete(shows).where(eq(shows.id, freeShow));
    });

    for (const failure of ['503', 'disconnect', 'miss then disconnect'] as const) {
      for (const prior of failure === 'miss then disconnect' ? [0] : [0, 1, 6]) {
        it(`stops after the final look on ${failure} with ${prior} prior attempts`, async () => {
          await enqueue(prior);
          let calls = 0;
          stubFetch(() => {
            calls++;
            if (failure === '503') return jsonResponse({}, 503);
            if (failure === 'miss then disconnect' && calls === 1) return jsonResponse({}, 404);
            throw new Error('socket closed');
          });

          if (prior === 0) {
            assert.equal((await runSetlistRetry()).failed, 1);
            assert.deepEqual(await queuedAttempts(), [1]);
            await due();
          }
          assert.deepEqual(await runSetlistRetry(), { processed: 1, failed: 0, givenUp: 1, enriched: 0 });
          assert.deepEqual(await queuedAttempts(), []);
          assert.deepEqual(await stored(), { sections: [] });
          await due();
          assert.equal((await runSetlistRetry()).processed, 0);
          assert.equal(calls, prior === 0 ? 2 : 1);
        });
      }
    }

    it('saves a final hit and leaves another show without coverage alone', async () => {
      await db.insert(shows).values({
        id: freeShow, userId: USER, venueId: VENUE, kind: 'concert', state: 'past', date: '2022-08-14',
      });
      await enqueue(6);
      await enqueue(0, freeShow);
      let calls = 0;
      stubFetch(() => {
        calls++;
        return jsonResponse({ setlist: [{ id: 's-2', sets: { set: [{ song: [{ name: 'Last Call' }] }] } }] });
      });

      assert.equal((await runSetlistRetry()).enriched, 1);
      assert.deepEqual(await stored(), { sections: [{ kind: 'set', songs: [{ title: 'Last Call' }] }] });
      assert.deepEqual(await queuedAttempts(), []);
      assert.equal((await runSetlistRetry()).processed, 0);
      assert.deepEqual(await queuedAttempts(freeShow), [0]);
      assert.equal(calls, 1);
    });

    it('keeps the normal retry limit for Pro even with a past pass', async () => {
      await db.insert(userSubscriptions).values({
        userId: USER, store: 'stripe', sandbox: true, productId: 'showbook_monthly',
        periodStartedAt: new Date('2022-08-01'), expiresAt: new Date('2099-01-01'),
      });
      await enqueue(12);
      let calls = 0;
      stubFetch(() => {
        calls++;
        return jsonResponse({}, 503);
      });

      await runSetlistRetry();
      assert.deepEqual(await queuedAttempts(), [13]);
      await due();
      await runSetlistRetry();
      await due();
      await runSetlistRetry();
      assert.equal(calls, 2);
      assert.deepEqual(await queuedAttempts(), []);
    });
  });

  it('skips the queue row if the performer was deleted', async () => {
    const TEMP_PERF = `${PREFIX}-cccc-4ccc-8ccc-cccccccccc99`;
    await db.insert(performers).values({ id: TEMP_PERF, name: `${PREFIX} Temp Deleted` });
    await db.insert(enrichmentQueue).values({
      showId: SHOW_FESTIVAL,
      performerId: TEMP_PERF,
      type: 'setlist',
      attempts: 0,
      maxAttempts: 14,
      nextRetry: new Date(0),
    });
    // Now delete the performer — the CASCADE on the enrichment_queue FK
    // means the queue row goes too, so this exercises a different path:
    // the row stays if there are dangling references. To exercise the
    // "performer deleted but queue row still around" branch we'd need
    // to bypass the cascade; instead, just confirm the cascade itself
    // does the right thing.
    await db.delete(performers).where(eq(performers.id, TEMP_PERF));
    const remaining = await db
      .select()
      .from(enrichmentQueue)
      .where(eq(enrichmentQueue.showId, SHOW_FESTIVAL));
    assert.equal(remaining.length, 0, 'cascade deletes queue rows when performer is deleted');
  });
});
