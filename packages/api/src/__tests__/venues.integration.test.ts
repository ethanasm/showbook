/**
 * Integration coverage for routers/venues.ts. Hits list, count, search,
 * follow/unfollow, rename, detail, followed, userShows, and the read
 * paths around scrapeStatus / upcomingAnnouncements.
 *
 * createFromPlace, backfillCoordinates, backfillTicketmaster all hit
 * external HTTP — we leave those to dedicated unit tests / skip here.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     node --import tsx --test src/__tests__/venues.integration.test.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';

// Stub pg-boss so follow mutations don't keep the process alive.
const __globals = globalThis as unknown as {
  __showbookSender?: { send: () => Promise<string | null>; start: () => Promise<void> };
};
__globals.__showbookSender = {
  send: async () => 'fake-job-id',
  start: async () => {},
};

// Stub fetch — venues.follow tries to backfill googlePlaceId via
// geocodeVenue (HTTP). The router catches errors, so a throwing fetch is
// safe and keeps the test offline.
const __originalFetch = globalThis.fetch;
globalThis.fetch = (async () => {
  throw new Error('network disabled (test stub)');
}) as typeof globalThis.fetch;

import {
  db,
  userVenueFollows,
  userVenueNames,
  announcements,
} from '@showbook/db';
import { eq, and, sql } from 'drizzle-orm';
import {
  callerFor,
  cleanupByPrefix,
  createTestShow,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'cc222222';

const USER_A = `${PREFIX}-user-a`;
const USER_B = `${PREFIX}-user-b`;

const VENUE_WITH_SHOWS = fakeUuid(PREFIX, 'vws');
const VENUE_FOLLOWED_ONLY = fakeUuid(PREFIX, 'vfo');
const VENUE_FOR_RENAME = fakeUuid(PREFIX, 'vrn');
const VENUE_FOR_DETAIL = fakeUuid(PREFIX, 'vdt');
const VENUE_UNAUTHORIZED = fakeUuid(PREFIX, 'vun');
const VENUE_FOR_FOLLOW = fakeUuid(PREFIX, 'vff');
const VENUE_FOR_UNFOLLOW = fakeUuid(PREFIX, 'vuf');
const VENUE_SEARCH = fakeUuid(PREFIX, 'vsrch');
const VENUE_OVERRIDE = fakeUuid(PREFIX, 'vovr');
const SHOW_OVERRIDE = fakeUuid(PREFIX, 'sovr');
const USER_CASCADE = `${PREFIX}-user-cascade`;
const VENUE_CASCADE = fakeUuid(PREFIX, 'vcas');

const SHOW_PAST = fakeUuid(PREFIX, 'spast');
const SHOW_FUTURE = fakeUuid(PREFIX, 'sftr');

const ANN_UPCOMING = fakeUuid(PREFIX, 'aup');
const ANN_PAST = fakeUuid(PREFIX, 'apt');

async function preCleanup(): Promise<void> {
  const p = `${PREFIX}%`;
  await db.execute(
    sql`DELETE FROM user_venue_names WHERE venue_id IN (SELECT id FROM venues WHERE id::text LIKE ${p})`,
  );
  await db.execute(
    sql`DELETE FROM user_venue_follows WHERE venue_id IN (SELECT id FROM venues WHERE id::text LIKE ${p})`,
  );
  await db.execute(
    sql`DELETE FROM user_performer_follows WHERE performer_id IN (SELECT id FROM performers WHERE id::text LIKE ${p})`,
  );
}

describe('venues router', () => {
  before(async () => {
    await preCleanup();
    await cleanupByPrefix(PREFIX);
    await createTestUser(USER_A);
    await createTestUser(USER_B);

    await createTestVenue({
      id: VENUE_WITH_SHOWS,
      name: `${PREFIX} With Shows`,
      city: 'NYC',
      latitude: 40.7128,
      longitude: -74.006,
      stateRegion: 'NY',
    });
    await createTestVenue({
      id: VENUE_FOLLOWED_ONLY,
      name: `${PREFIX} Followed Only`,
      city: 'LA',
      latitude: 34.05,
      longitude: -118.25,
    });
    await createTestVenue({
      id: VENUE_FOR_RENAME,
      name: `${PREFIX} OldRenameName`,
      city: 'Chicago',
    });
    await createTestVenue({
      id: VENUE_FOR_DETAIL,
      name: `${PREFIX} Detail Venue`,
      city: 'Reykjavik',
      // Deliberately far from every region any other integration file
      // creates. Nobody follows this venue, so its announcements are
      // orphans to the `cleanup_announcements_after_user_regions_delete`
      // trigger: a file running alongside this one that deletes an NYC
      // region (user-delete-cascade does) swept them when this venue sat
      // at NYC coordinates, and `detail` / `upcomingAnnouncements` then
      // failed depending on timing.
      latitude: 64.1466,
      longitude: -21.9426,
    });
    await createTestVenue({
      id: VENUE_UNAUTHORIZED,
      name: `${PREFIX} Unauthorized Venue`,
      city: 'Boston',
    });
    await createTestVenue({
      id: VENUE_FOR_FOLLOW,
      name: `${PREFIX} For Follow`,
      city: 'Seattle',
    });
    await createTestVenue({
      id: VENUE_FOR_UNFOLLOW,
      name: `${PREFIX} For Unfollow`,
      city: 'Honolulu',
      latitude: 21.3,
      longitude: -157.85,
    });
    await createTestVenue({
      id: VENUE_SEARCH,
      name: `${PREFIX} SearchUniqueXyz`,
      city: 'Denver',
    });
    await createTestVenue({
      id: VENUE_OVERRIDE,
      name: `${PREFIX} Canonical Override Venue`,
      city: 'Portland',
    });

    // USER_A has shows at VENUE_WITH_SHOWS (past + future) and
    // VENUE_FOR_DETAIL.
    await createTestShow({
      id: SHOW_PAST,
      userId: USER_A,
      venueId: VENUE_WITH_SHOWS,
      kind: 'concert',
      state: 'past',
      date: '2023-05-10',
    });
    await createTestShow({
      id: SHOW_FUTURE,
      userId: USER_A,
      venueId: VENUE_WITH_SHOWS,
      kind: 'concert',
      state: 'ticketed',
      date: '2099-06-15',
    });
    await createTestShow({
      id: fakeUuid(PREFIX, 'sdetail'),
      userId: USER_A,
      venueId: VENUE_FOR_DETAIL,
      kind: 'concert',
      state: 'past',
      date: '2024-04-01',
    });
    // USER_A has a show at VENUE_OVERRIDE → standing to set a per-user alias,
    // and the venue shows up in shows.list for the cross-surface assertion.
    await createTestShow({
      id: SHOW_OVERRIDE,
      userId: USER_A,
      venueId: VENUE_OVERRIDE,
      kind: 'concert',
      state: 'past',
      date: '2024-07-04',
    });

    // USER_A follows VENUE_FOLLOWED_ONLY directly (no shows).
    await db
      .insert(userVenueFollows)
      .values({ userId: USER_A, venueId: VENUE_FOLLOWED_ONLY })
      .onConflictDoNothing();

    // Pre-set follow on VENUE_FOR_UNFOLLOW for USER_A to test unfollow.
    await db
      .insert(userVenueFollows)
      .values({ userId: USER_A, venueId: VENUE_FOR_UNFOLLOW })
      .onConflictDoNothing();

    // Announcement seeds for upcomingAnnouncements + detail.upcomingCount.
    await db.insert(announcements).values([
      {
        id: ANN_UPCOMING,
        venueId: VENUE_FOR_DETAIL,
        kind: 'concert',
        headliner: `${PREFIX} Future Headliner`,
        showDate: '2099-12-31',
        onSaleStatus: 'on_sale',
        source: 'ticketmaster',
      },
      {
        id: ANN_PAST,
        venueId: VENUE_FOR_DETAIL,
        kind: 'concert',
        headliner: `${PREFIX} Past Headliner`,
        showDate: '2020-01-01',
        onSaleStatus: 'on_sale',
        source: 'ticketmaster',
      },
    ]).onConflictDoNothing();
  });

  after(async () => {
    globalThis.fetch = __originalFetch;
    await preCleanup();
    await cleanupByPrefix(PREFIX);
  });

  describe('list', () => {
    it('returns venues for the user with isFollowed flag and counts', async () => {
      const list = await callerFor(USER_A).venues.list();
      const ids = list.map((r) => r.id);
      assert.ok(ids.includes(VENUE_WITH_SHOWS));
      // Followed-only venue (no shows) should NOT appear in list — list is
      // keyed off shows.venueId.
      assert.equal(ids.includes(VENUE_FOLLOWED_ONLY), false);
      const v = list.find((r) => r.id === VENUE_WITH_SHOWS);
      assert.ok(v);
      assert.equal(v!.isFollowed, false);
      assert.ok((v!.pastShowsCount ?? 0) >= 1);
      assert.ok((v!.futureShowsCount ?? 0) >= 1);
    });

    it('returns empty for a user with no shows', async () => {
      const u = `${PREFIX}-empty`;
      await createTestUser(u);
      const list = await callerFor(u).venues.list();
      const ours = list.filter((v) => v.id.startsWith(PREFIX));
      assert.equal(ours.length, 0);
    });
  });

  describe('count', () => {
    it('returns distinct venue count for the caller', async () => {
      const c = await callerFor(USER_A).venues.count();
      assert.ok(typeof c === 'number');
      assert.ok(c >= 2); // VENUE_WITH_SHOWS + VENUE_FOR_DETAIL
    });

    it('returns 0 for user with no shows', async () => {
      const c = await callerFor(USER_B).venues.count();
      assert.equal(c, 0);
    });
  });

  describe('search', () => {
    it('matches by name ILIKE', async () => {
      const matches = await callerFor(USER_A).venues.search({ query: 'SearchUniqueXyz' });
      assert.ok(matches.some((v) => v.id === VENUE_SEARCH));
    });

    it('returns empty array when query matches nothing', async () => {
      const matches = await callerFor(USER_A).venues.search({
        query: 'NoSuchVenueZZZ987',
      });
      const ours = matches.filter((v) => v.id.startsWith(PREFIX));
      assert.equal(ours.length, 0);
    });
  });

  describe('detail', () => {
    it('returns venue with isFollowed/userShowCount/upcomingCount', async () => {
      const detail = await callerFor(USER_A).venues.detail({ venueId: VENUE_FOR_DETAIL });
      assert.equal(detail.id, VENUE_FOR_DETAIL);
      assert.equal(detail.isFollowed, false);
      assert.ok(Number(detail.userShowCount) >= 1);
      assert.ok(Number(detail.upcomingCount) >= 1);
    });

    it('throws NOT_FOUND for unknown venue', async () => {
      await assert.rejects(
        () =>
          callerFor(USER_A).venues.detail({
            venueId: '00000000-0000-0000-0000-000000000000',
          }),
        (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
      );
    });
  });

  describe('followed', () => {
    it('returns the venues the caller follows', async () => {
      const list = await callerFor(USER_A).venues.followed();
      const ids = list.map((v) => v.id);
      assert.ok(ids.includes(VENUE_FOLLOWED_ONLY));
    });

    it('returns empty for a user who follows nothing', async () => {
      const list = await callerFor(USER_B).venues.followed();
      const ours = list.filter((v) => v.id.startsWith(PREFIX));
      assert.equal(ours.length, 0);
    });
  });

  describe('follow', () => {
    it('inserts a follow row and is idempotent', async () => {
      const res1 = await callerFor(USER_B).venues.follow({ venueId: VENUE_FOR_FOLLOW });
      assert.equal(res1.success, true);
      const res2 = await callerFor(USER_B).venues.follow({ venueId: VENUE_FOR_FOLLOW });
      assert.equal(res2.success, true);
      const rows = await db
        .select()
        .from(userVenueFollows)
        .where(
          and(
            eq(userVenueFollows.userId, USER_B),
            eq(userVenueFollows.venueId, VENUE_FOR_FOLLOW),
          ),
        );
      assert.equal(rows.length, 1);
    });
  });

  describe('unfollow', () => {
    it('removes the follow row and reports deleted=false when venue stays', async () => {
      // VENUE_FOR_UNFOLLOW has coords + at least one announcement-less venue
      // → the cleanup_orphaned_venue trigger drops the venue when its
      // shows + announcements are gone. We need a venue that has at least
      // one user show OR an announcement to keep `deleted: false`. Add a
      // sticky show so the trigger doesn't drop the venue.
      await createTestShow({
        id: fakeUuid(PREFIX, 'sufkeep'),
        userId: USER_A,
        venueId: VENUE_FOR_UNFOLLOW,
        kind: 'concert',
        state: 'past',
        date: '2024-01-01',
      });

      const res = await callerFor(USER_A).venues.unfollow({ venueId: VENUE_FOR_UNFOLLOW });
      assert.equal(res.success, true);
      assert.equal(res.deleted, false);
      const rows = await db
        .select()
        .from(userVenueFollows)
        .where(
          and(
            eq(userVenueFollows.userId, USER_A),
            eq(userVenueFollows.venueId, VENUE_FOR_UNFOLLOW),
          ),
        );
      assert.equal(rows.length, 0);
    });

    it('unfollow is idempotent (no error if not previously followed)', async () => {
      const res = await callerFor(USER_B).venues.unfollow({ venueId: VENUE_FOR_UNFOLLOW });
      assert.equal(res.success, true);
    });
  });

  describe('rename', () => {
    it('rename allowed when caller follows the venue (and trims input)', async () => {
      // USER_A follows VENUE_FOLLOWED_ONLY.
      const updated = await callerFor(USER_A).venues.rename({
        venueId: VENUE_FOLLOWED_ONLY,
        name: '  cc222222 NewName Trimmed  ',
      });
      assert.equal(updated.name, 'cc222222 NewName Trimmed');
    });

    it('rename allowed when caller has a show at the venue', async () => {
      const updated = await callerFor(USER_A).venues.rename({
        venueId: VENUE_WITH_SHOWS,
        name: 'cc222222 Renamed With Shows',
      });
      assert.equal(updated.name, 'cc222222 Renamed With Shows');
    });

    it('rejects with FORBIDDEN when caller has no follow + no show', async () => {
      await assert.rejects(
        () =>
          callerFor(USER_B).venues.rename({
            venueId: VENUE_UNAUTHORIZED,
            name: 'should not change',
          }),
        (err: unknown) => err instanceof TRPCError && err.code === 'FORBIDDEN',
      );
    });
  });

  describe('upcomingAnnouncements', () => {
    it('keeps a run that has opened until its last night', async () => {
      const venueId = fakeUuid(PREFIX, 'vrun');
      const day = (offset: number) =>
        new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
      await createTestVenue({ id: venueId, name: `${PREFIX} RunVenue`, city: 'Reykjavik' });
      await db.insert(userVenueFollows).values({ userId: USER_A, venueId }).onConflictDoNothing();
      const run = (headliner: string, start: number, end: number) => ({
        venueId,
        kind: 'theatre' as const,
        headliner,
        showDate: day(start),
        runStartDate: day(start),
        runEndDate: day(end),
        onSaleStatus: 'announced' as const,
        source: 'scraped' as const,
      });
      await db.insert(announcements).values([run('Rent', -18, 39), run('Closed', -30, -2)]);
      const list = await callerFor(USER_A).venues.upcomingAnnouncements({ venueId });
      assert.deepEqual(list.map((a) => a.headliner), ['Rent']);
      const detail = await callerFor(USER_A).venues.detail({ venueId });
      assert.equal(detail.upcomingCount, 1);
    });

    it('returns only future-dated announcements for the venue', async () => {
      const list = await callerFor(USER_A).venues.upcomingAnnouncements({
        venueId: VENUE_FOR_DETAIL,
        limit: 50,
      });
      const ids = list.map((a) => a.id);
      assert.ok(ids.includes(ANN_UPCOMING));
      assert.equal(ids.includes(ANN_PAST), false);
    });
  });

  describe('userShows', () => {
    it('returns shows at the venue for the caller', async () => {
      const list = await callerFor(USER_A).venues.userShows({ venueId: VENUE_WITH_SHOWS });
      const ids = list.map((s) => s.id);
      assert.ok(ids.includes(SHOW_PAST) || ids.includes(SHOW_FUTURE));
    });

    it('returns empty for a user with no shows at the venue', async () => {
      const list = await callerFor(USER_B).venues.userShows({ venueId: VENUE_WITH_SHOWS });
      assert.equal(list.length, 0);
    });
  });

  describe('saveScrapeConfig + scrapeStatus', () => {
    // Setting a scrape config is admin only; make USER_A the admin here
    // (createTestUser gives every test user `<id>@test.local`).
    let prevAdminEmails: string | undefined;
    before(() => {
      prevAdminEmails = process.env.ADMIN_EMAILS;
      process.env.ADMIN_EMAILS = `${USER_A}@test.local`;
    });
    after(() => {
      if (prevAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevAdminEmails;
    });

    it('rejects a non-admin with FORBIDDEN, even one who follows the venue', async () => {
      const venueId = fakeUuid(PREFIX, 'vscna');
      await createTestVenue({ id: venueId, name: `${PREFIX} NonAdminVenue`, city: 'Austin' });
      await db
        .insert(userVenueFollows)
        .values({ userId: USER_B, venueId })
        .onConflictDoNothing();
      await assert.rejects(
        () =>
          callerFor(USER_B).venues.saveScrapeConfig({
            venueId,
            config: { url: 'https://example.com/calendar', frequencyDays: 7 },
          }),
        (err: unknown) => err instanceof TRPCError && err.code === 'FORBIDDEN',
      );
      const status = await callerFor(USER_B).venues.scrapeStatus({ venueId });
      assert.equal(status.config, null);
    });

    it('saves a scrape config and reads it back via scrapeStatus', async () => {
      const venueId = fakeUuid(PREFIX, 'vsc');
      await createTestVenue({ id: venueId, name: `${PREFIX} ScrapeVenue`, city: 'Austin' });
      // Reading the status is gated on follow/ownership — USER_A must follow it.
      await db
        .insert(userVenueFollows)
        .values({ userId: USER_A, venueId })
        .onConflictDoNothing();
      const res = await callerFor(USER_A).venues.saveScrapeConfig({
        venueId,
        config: { url: 'https://example.com/calendar', frequencyDays: 7 },
      });
      assert.equal(res.success, true);

      const status = await callerFor(USER_A).venues.scrapeStatus({ venueId });
      assert.ok(status.config);
      assert.equal(status.lastRun, null);
    });

    it('clearing the config (config=null) removes it', async () => {
      const venueId = fakeUuid(PREFIX, 'vscclr');
      await createTestVenue({ id: venueId, name: `${PREFIX} ClearVenue`, city: 'Austin' });
      await db
        .insert(userVenueFollows)
        .values({ userId: USER_A, venueId })
        .onConflictDoNothing();
      // Save then clear
      await callerFor(USER_A).venues.saveScrapeConfig({
        venueId,
        config: { url: 'https://example.com/x', frequencyDays: 7 },
      });
      const cleared = await callerFor(USER_A).venues.saveScrapeConfig({
        venueId,
        config: null,
      });
      assert.equal(cleared.success, true);
      const status = await callerFor(USER_A).venues.scrapeStatus({ venueId });
      assert.equal(status.config, null);
    });

    it('scrapeStatus throws FORBIDDEN for a venue the caller does not follow', async () => {
      // The follow/ownership gate runs before the venue-existence check, so an
      // unknown (or simply unfollowed) venue surfaces as FORBIDDEN — the caller
      // can't hold a follow on a row they have no relationship with.
      await assert.rejects(
        () =>
          callerFor(USER_A).venues.scrapeStatus({
            venueId: '00000000-0000-0000-0000-000000000000',
          }),
        (err: unknown) => err instanceof TRPCError && err.code === 'FORBIDDEN',
      );
    });
  });

  describe('per-user venue name overrides', () => {
    it('rename is user-specific: it does not touch the canonical name or other users', async () => {
      await callerFor(USER_A).venues.rename({
        venueId: VENUE_OVERRIDE,
        name: 'My Private Spot',
      });

      // USER_A sees the alias as `name`, with canonicalName preserved.
      const detailA = await callerFor(USER_A).venues.detail({ venueId: VENUE_OVERRIDE });
      assert.equal(detailA.name, 'My Private Spot');
      assert.equal(detailA.canonicalName, `${PREFIX} Canonical Override Venue`);
      assert.equal(detailA.hasCustomName, true);

      // USER_B sees the untouched canonical name (no alias of their own).
      const detailB = await callerFor(USER_B).venues.detail({ venueId: VENUE_OVERRIDE });
      assert.equal(detailB.name, `${PREFIX} Canonical Override Venue`);
      assert.equal(detailB.hasCustomName, false);

      // The shared `venues.name` row is unchanged.
      const [row] = await db.execute(
        sql`SELECT name FROM venues WHERE id = ${VENUE_OVERRIDE}`,
      ) as unknown as Array<{ name: string }>;
      assert.equal(row!.name, `${PREFIX} Canonical Override Venue`);
    });

    it('the alias is reflected in the cross-surface shows.list venue', async () => {
      const shows = await callerFor(USER_A).shows.list({});
      const showAtOverride = shows.find((s) => s.venue?.id === VENUE_OVERRIDE);
      assert.ok(showAtOverride);
      assert.equal(showAtOverride!.venue!.name, 'My Private Spot');
    });

    it('renaming again upserts a single row (no duplicates)', async () => {
      await callerFor(USER_A).venues.rename({
        venueId: VENUE_OVERRIDE,
        name: 'My Private Spot v2',
      });
      const rows = await db
        .select()
        .from(userVenueNames)
        .where(
          and(
            eq(userVenueNames.userId, USER_A),
            eq(userVenueNames.venueId, VENUE_OVERRIDE),
          ),
        );
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.customName, 'My Private Spot v2');
    });

    it('resetName clears the alias and falls back to the canonical name', async () => {
      const res = await callerFor(USER_A).venues.resetName({ venueId: VENUE_OVERRIDE });
      assert.equal(res.name, `${PREFIX} Canonical Override Venue`);
      assert.equal(res.customName, null);

      const detail = await callerFor(USER_A).venues.detail({ venueId: VENUE_OVERRIDE });
      assert.equal(detail.name, `${PREFIX} Canonical Override Venue`);
      assert.equal(detail.hasCustomName, false);

      const rows = await db
        .select()
        .from(userVenueNames)
        .where(
          and(
            eq(userVenueNames.userId, USER_A),
            eq(userVenueNames.venueId, VENUE_OVERRIDE),
          ),
        );
      assert.equal(rows.length, 0);
    });

    it('deleting the user cascades the override row away', async () => {
      await createTestUser(USER_CASCADE);
      await createTestVenue({ id: VENUE_CASCADE, name: `${PREFIX} Cascade Venue`, city: 'Reno' });
      await db.insert(userVenueNames).values({
        userId: USER_CASCADE,
        venueId: VENUE_CASCADE,
        customName: 'Doomed Alias',
      });

      await db.execute(sql`DELETE FROM users WHERE id = ${USER_CASCADE}`);

      const rows = await db
        .select()
        .from(userVenueNames)
        .where(eq(userVenueNames.venueId, VENUE_CASCADE));
      assert.equal(rows.length, 0);
    });
  });
});
