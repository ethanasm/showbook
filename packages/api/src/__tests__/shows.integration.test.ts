/**
 * Integration coverage for routers/shows.ts. Hits create / update / delete /
 * list (+filters) / listSlim / listForMap / count / detail /
 * setTicketUrl / updateState / deleteAll plus the announcement-link path.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/shows.integration.test.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { markSaved } from '../saved-show-tickets';
import {
  db,
  shows,
  showPerformers,
  showSchedules,
  showPlans,
  showAnnouncementLinks,
  announcements,
  enrichmentQueue,
  performers,
  venues,
} from '@showbook/db';
import { eq, inArray, like } from 'drizzle-orm';
import {
  callerFor,
  cleanupByPrefix,
  createTestShow,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'dd111111';

const USER = `${PREFIX}-user`;
const OTHER_USER = `${PREFIX}-other`;
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NO_GEO = fakeUuid(PREFIX, 'vng');

// Pre-seeded shows used by list/filter tests.
const SHOW_PAST = fakeUuid(PREFIX, 'past');
const SHOW_TICKETED = fakeUuid(PREFIX, 'tkt');
const SHOW_THEATRE = fakeUuid(PREFIX, 'thr');
const SHOW_FESTIVAL = fakeUuid(PREFIX, 'fst');
const SHOW_TO_DELETE = fakeUuid(PREFIX, 'del');

// Linked-announcement seeds for announcementLink coverage.
const ANN_ID = fakeUuid(PREFIX, 'ann');
const SHOW_LINKED = fakeUuid(PREFIX, 'linked');
const PERF_FOR_LIST_FOR_MAP = fakeUuid(PREFIX, 'perfmap');

describe('shows router', () => {
  before(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(USER);
    await createTestUser(OTHER_USER);
    await createTestVenue({
      id: VENUE,
      name: `${PREFIX} Venue`,
      city: 'NYC',
      latitude: 40.7,
      longitude: -74,
      stateRegion: 'NY',
    });
    await createTestVenue({
      id: VENUE_NO_GEO,
      name: `${PREFIX} No Geo Venue`,
      city: 'Nowhere',
    });
    // Seeded shows of varying state/kind to exercise list filters.
    await createTestShow({
      id: SHOW_PAST,
      userId: USER,
      venueId: VENUE,
      state: 'past',
      kind: 'concert',
      date: '2023-05-10',
    });
    await createTestShow({
      id: SHOW_TICKETED,
      userId: USER,
      venueId: VENUE,
      state: 'ticketed',
      kind: 'comedy',
      date: '2099-06-15',
    });
    // Theatre row with productionName to exercise listForMap's
    // production-headliner branch.
    await db.insert(shows).values({
      id: SHOW_THEATRE,
      userId: USER,
      venueId: VENUE,
      kind: 'theatre',
      state: 'past',
      date: '2024-04-01',
      productionName: 'Wicked',
    }).onConflictDoNothing();
    // Festival row WITHOUT productionName to exercise the non-production
    // (showPerformer fallback) branch with a performer.
    await db.insert(shows).values({
      id: SHOW_FESTIVAL,
      userId: USER,
      venueId: VENUE_NO_GEO,
      kind: 'festival',
      state: 'past',
      date: '2024-07-20',
    }).onConflictDoNothing();

    // Add a headliner performer to the festival row, so
    // listForMap's "best" picker fires.
    await db.insert(performers).values({
      id: PERF_FOR_LIST_FOR_MAP,
      name: `${PREFIX} Festival Headliner`,
      imageUrl: 'https://example.com/img.jpg',
    }).onConflictDoNothing();
    await db.execute(
      // raw insert into showPerformers — couldn't import here without
      // pulling more fixtures; use db schema directly via the helper.
      // Drizzle's insert is preferred when types resolved; here we use SQL.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await import('drizzle-orm')).sql`INSERT INTO show_performers (show_id, performer_id, role, sort_order) VALUES (${SHOW_FESTIVAL}::uuid, ${PERF_FOR_LIST_FOR_MAP}::uuid, 'headliner'::performer_role, 0) ON CONFLICT DO NOTHING`,
    );
    // Also a non-headliner performer on PAST show to exercise tier=2.
    await db.execute(
      (await import('drizzle-orm')).sql`INSERT INTO show_performers (show_id, performer_id, role, sort_order) VALUES (${SHOW_PAST}::uuid, ${PERF_FOR_LIST_FOR_MAP}::uuid, 'support'::performer_role, 1) ON CONFLICT DO NOTHING`,
    );

    // Linked announcement (multi-night run) for announcementLink coverage.
    await db.insert(announcements).values({
      id: ANN_ID,
      venueId: VENUE,
      kind: 'theatre',
      headliner: 'Run Headliner',
      productionName: 'Hamilton',
      showDate: '2099-08-01',
      runStartDate: '2099-08-01',
      runEndDate: '2099-08-10',
      performanceDates: ['2099-08-01', '2099-08-02', '2099-08-03'],
      onSaleStatus: 'on_sale',
      source: 'ticketmaster',
    }).onConflictDoNothing();
    await createTestShow({
      id: SHOW_LINKED,
      userId: USER,
      venueId: VENUE,
      kind: 'theatre',
      state: 'watching',
      date: '2099-08-01',
    });
    await db.insert(showAnnouncementLinks).values({
      showId: SHOW_LINKED,
      announcementId: ANN_ID,
    }).onConflictDoNothing();

    await createTestShow({
      id: SHOW_TO_DELETE,
      userId: USER,
      venueId: VENUE,
      state: 'past',
      kind: 'concert',
      date: '2022-01-01',
    });
  });

  after(async () => {
    // matchOrCreateVenue / matchOrCreatePerformer create rows with random
    // UUIDs that don't match our prefix. Clean those up by userId / name
    // pattern. Order: shows -> announcements (FK to venue) -> performers
    // -> venues. cleanupByPrefix runs after to mop up the prefixed rows.
    await db.delete(shows).where(inArray(shows.userId, [USER, OTHER_USER, `${PREFIX}-iso`]));
    await db.delete(announcements).where(eq(announcements.id, ANN_ID));
    await db.delete(performers).where(like(performers.name, `${PREFIX}%`));
    await db.delete(venues).where(like(venues.name, `${PREFIX}%`));
    await cleanupByPrefix(PREFIX);
  });

  it('list returns user shows ordered by date desc', async () => {
    const result = await callerFor(USER).shows.list({});
    const ours = result.filter((r) => r.id.startsWith(PREFIX));
    assert.ok(ours.length >= 5);
    // Date desc ordering
    for (let i = 1; i < ours.length; i++) {
      const prev = ours[i - 1].date ?? '0000-00-00';
      const cur = ours[i].date ?? '0000-00-00';
      assert.ok(prev >= cur, `expected ${prev} >= ${cur}`);
    }
  });

  it('list filters by state, kind, year', async () => {
    const stateFiltered = await callerFor(USER).shows.list({ state: 'ticketed' });
    assert.ok(stateFiltered.every((s) => s.state === 'ticketed'));
    const kindFiltered = await callerFor(USER).shows.list({ kind: 'theatre' });
    assert.ok(kindFiltered.every((s) => s.kind === 'theatre'));
    const yearFiltered = await callerFor(USER).shows.list({ year: 2023 });
    assert.ok(yearFiltered.every((s) => (s.date ?? '').startsWith('2023')));
  });

  it('listSlim returns shape { id, date, kind, state, performerIds }', async () => {
    const slim = await callerFor(USER).shows.listSlim();
    const oursPast = slim.find((s) => s.id === SHOW_PAST);
    assert.ok(oursPast);
    assert.ok(Array.isArray(oursPast!.performerIds));
    assert.ok(oursPast!.performerIds.includes(PERF_FOR_LIST_FOR_MAP));
  });

  it('listSlim returns [] for a user with no shows', async () => {
    const slim = await callerFor(OTHER_USER).shows.listSlim();
    assert.deepEqual(slim, []);
  });

  it('listForMap denormalizes headliner correctly', async () => {
    const map = await callerFor(USER).shows.listForMap();
    const theatre = map.find((s) => s.id === SHOW_THEATRE);
    assert.equal(theatre!.headlinerName, 'Wicked');
    assert.equal(theatre!.headlinerId, null);
    assert.equal(theatre!.headlinerImageUrl, null);

    const festival = map.find((s) => s.id === SHOW_FESTIVAL);
    // No productionName on the festival row -> falls into best-performer branch.
    assert.equal(festival!.headlinerName, `${PREFIX} Festival Headliner`);
    assert.equal(festival!.headlinerId, PERF_FOR_LIST_FOR_MAP);
    assert.equal(festival!.headlinerImageUrl, 'https://example.com/img.jpg');
  });

  it('listForMap returns [] when user has no shows', async () => {
    const map = await callerFor(OTHER_USER).shows.listForMap();
    assert.deepEqual(map, []);
  });

  it('count returns the number of user shows', async () => {
    const c = await callerFor(USER).shows.count();
    assert.ok(c >= 5);
  });

  it('count returns 0 for a user with no shows', async () => {
    const c = await callerFor(OTHER_USER).shows.count();
    assert.equal(c, 0);
  });

  it('detail returns a show with relations', async () => {
    const d = await callerFor(USER).shows.detail({ showId: SHOW_PAST });
    assert.equal(d.id, SHOW_PAST);
    assert.ok(d.venue);
  });

  it('detail rejects unknown showId', async () => {
    await assert.rejects(
      () => callerFor(USER).shows.detail({ showId: '00000000-0000-0000-0000-000000000000' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('announcementLink returns null for show with no link', async () => {
    const result = await callerFor(USER).shows.announcementLink({ showId: SHOW_PAST });
    assert.equal(result, null);
  });

  it('announcementLink returns link details for a show with one', async () => {
    const result = await callerFor(USER).shows.announcementLink({ showId: SHOW_LINKED });
    assert.ok(result);
    assert.equal(result!.announcementId, ANN_ID);
    assert.equal(result!.productionName, 'Hamilton');
    assert.deepEqual(result!.performanceDates, ['2099-08-01', '2099-08-02', '2099-08-03']);
  });

  it('announcementLink returns null when caller is not the owner', async () => {
    const result = await callerFor(OTHER_USER).shows.announcementLink({ showId: SHOW_LINKED });
    assert.equal(result, null);
  });

  it('create makes a new show via the venue/performer matchers', async () => {
    const created = await callerFor(USER).shows.create({
      kind: 'concert',
      headliner: { name: `${PREFIX} New Headliner` },
      venue: {
        name: `${PREFIX} Venue`,
        city: 'NYC',
        country: 'US',
      },
      // Past date so we don't trigger TM ticket-url enrichment.
      date: '2022-09-09',
      ticketCount: 1,
    });
    assert.ok(created);
    assert.equal(created!.kind, 'concert');
    assert.equal(created!.state, 'past');
    assert.ok(created!.showPerformers.length >= 1);
  });

  it('create watches a show before its date is known', async () => {
    const base = {
      kind: 'theatre' as const,
      productionName: `${PREFIX} Undated Play`,
      headliner: { name: `${PREFIX} Undated Play` },
      venue: { name: `${PREFIX} Undated Hall`, city: 'NYC' },
    };
    const created = await callerFor(USER).shows.create({ ...base, date: null });
    assert.equal(created?.date, null);
    assert.equal(created?.state, 'watching');
    // A ticket is for one night, so there is no undated ticket.
    await assert.rejects(callerFor(USER).shows.create({ ...base, date: null, hasTickets: true }));
    await assert.rejects(callerFor(USER).shows.create({ ...base, date: null, seat: 'A1' }));
    await db.delete(shows).where(inArray(shows.id, [created!.id]));
  });

  it('create with a client-made id adds one show however often it is sent', async () => {
    const id = crypto.randomUUID();
    const input = {
      id,
      kind: 'comedy' as const,
      headliner: { name: `${PREFIX} Resend Comic` },
      venue: { name: `${PREFIX} Resend Room`, city: 'NYC' },
      date: '2023-08-02',
    };
    const first = await callerFor(USER).shows.create(input);
    assert.equal(first?.id, id);
    const again = await callerFor(USER).shows.create({ ...input, seat: 'B2' });
    assert.equal(again?.id, id);
    assert.equal(again?.seat, null, 'the first show is returned as it is');

    // Two at the same moment.
    const parallelId = crypto.randomUUID();
    const both = await Promise.all([
      callerFor(USER).shows.create({ ...input, id: parallelId }),
      callerFor(USER).shows.create({ ...input, id: parallelId }),
    ]);
    assert.deepEqual(both.map((s) => s?.id), [parallelId, parallelId]);

    const rows = await db
      .select({ id: shows.id })
      .from(shows)
      .where(inArray(shows.id, [id, parallelId]));
    assert.equal(rows.length, 2);

    // Someone else's id is refused, and tells them nothing about the show.
    await assert.rejects(
      callerFor(OTHER_USER).shows.create(input),
      (err: unknown) => err instanceof TRPCError && err.code === 'CONFLICT',
    );
    await db.delete(shows).where(inArray(shows.id, [id, parallelId]));
  });

  it('updateState to the state the show already has succeeds', async () => {
    const updated = await callerFor(USER).shows.updateState({
      showId: SHOW_PAST,
      newState: 'past',
    });
    assert.equal(updated?.state, 'past');
  });

  it('create can include support performers and a setlist', async () => {
    const created = await callerFor(USER).shows.create({
      kind: 'concert',
      headliner: {
        name: `${PREFIX} Setlist Headliner`,
        setlist: {
          sections: [
            {
              kind: 'set',
              songs: [{ title: 'Song 1' }, { title: 'Song 2' }],
            },
          ],
        },
      },
      venue: {
        name: `${PREFIX} Venue`,
        city: 'NYC',
      },
      date: '2022-10-10',
      ticketCount: 2,
      seat: 'GA',
      pricePaid: '50.00',
      tourName: 'Tour 2022',
      notes: 'A great show',
      sourceRefs: { foo: 'bar' },
      performers: [
        {
          name: `${PREFIX} Support Act`,
          role: 'support',
          sortOrder: 1,
          setlist: {
            sections: [
              {
                kind: 'set',
                songs: [{ title: 'Opener' }],
              },
            ],
          },
        },
      ],
    });
    assert.ok(created);
    assert.equal(created!.kind, 'concert');
    assert.equal(created!.state, 'past');
    assert.ok(created!.showPerformers.length >= 2);
    assert.ok(created!.setlists);
    // Past concert created WITH an inline setlist should NOT be queued for
    // enrichment — the create-time queue is for setlistless past concerts.
    const inlineQueueRows = await db
      .select()
      .from(enrichmentQueue)
      .where(eq(enrichmentQueue.showId, created!.id));
    assert.equal(inlineQueueRows.length, 0, 'inline-setlist past concerts should not be queued');
  });

  it('inline setlist on shows.create gets indexed into setlist_song_appearances so songBadges reads MIN(date) immediately, and adding an EARLIER show flips firstTime off on the later show', async () => {
    // Regression: the prod bug was "added Bon Iver 2018 → songs marked 🆕
    // 'Your first'; added Bon Iver 2016 (same songs) → 2018 still showed
    // 🆕." Root cause: shows.create wrote shows.setlists but never
    // populated setlist_song_appearances, so the read-time MIN query
    // never saw the earlier date. This test pins the fix in place: both
    // shows.create calls run the inline song-index rebuild, and the
    // song-badges resolver naturally picks up the earlier date.
    //
    // Pre-set a googlePlaceId + photoUrl on the venue so shows.create's
    // lazy geocode backfill (Google Places → Nominatim) doesn't fire on
    // each call — those hop external services that hang in CI without
    // network/keys and would blow the 60s per-test budget.
    await db
      .update(venues)
      .set({ googlePlaceId: `${PREFIX}-fake-place`, photoUrl: 'https://example.com/p.jpg' })
      .where(eq(venues.id, VENUE));
    const performerName = `${PREFIX} Bon Iver Regression`;
    const caller = callerFor(USER);

    // Step 1 — add the LATER show first. Songs A + B + C all played.
    const laterShow = await caller.shows.create({
      kind: 'concert',
      headliner: {
        name: performerName,
        setlist: {
          sections: [
            {
              kind: 'set',
              songs: [
                { title: 'Skinny Love' },
                { title: 'Holocene' },
                { title: '666 ʇ' }, // 2018-only song
              ],
            },
          ],
        },
      },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2018-09-10',
      ticketCount: 1,
    });
    assert.ok(laterShow);

    // The 2018 show, in isolation, should show 🆕 "Your first" for every
    // song — they're all first-time-heard at this point in the user's
    // history. This is the baseline that the prod bug also showed.
    const laterBadgesBefore = await caller.shows.songBadges({
      showId: laterShow!.id,
    });
    const skinnyId = laterBadgesBefore.titleToSongId['skinny love'];
    const holoceneId = laterBadgesBefore.titleToSongId['holocene'];
    const sixId = laterBadgesBefore.titleToSongId['666 ʇ'];
    assert.ok(skinnyId, 'song-index rebuild should have created the song row');
    assert.ok(holoceneId);
    assert.ok(sixId);
    assert.equal(
      laterBadgesBefore.badges[skinnyId]?.firstTime,
      true,
      'skinny love is first-time before the 2016 show is added',
    );
    assert.equal(laterBadgesBefore.badges[holoceneId]?.firstTime, true);
    assert.equal(laterBadgesBefore.badges[sixId]?.firstTime, true);

    // Step 2 — add the EARLIER show. Shared songs A + B, plus a 2016-
    // only song D. The performer is resolved by name match so this
    // attaches to the same performer row.
    const earlierShow = await caller.shows.create({
      kind: 'concert',
      headliner: {
        name: performerName,
        setlist: {
          sections: [
            {
              kind: 'set',
              songs: [
                { title: 'Skinny Love' },
                { title: 'Holocene' },
                { title: 'Flume' }, // 2016-only song
              ],
            },
          ],
        },
      },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2016-06-04',
      ticketCount: 1,
    });
    assert.ok(earlierShow);

    // Step 3 — re-read badges for the LATER show. The songs shared with
    // 2016 should NO LONGER be marked firstTime; the 2018-only song
    // still is.
    const laterBadgesAfter = await caller.shows.songBadges({
      showId: laterShow!.id,
    });
    assert.equal(
      laterBadgesAfter.badges[skinnyId]?.firstTime ?? false,
      false,
      'BUG REGRESSION: adding the 2016 show must flip 2018 firstTime OFF for shared songs',
    );
    assert.equal(
      laterBadgesAfter.badges[holoceneId]?.firstTime ?? false,
      false,
      'BUG REGRESSION: shared song should not stay flagged on the later show',
    );
    // The 2018-only song retains its first-time flag because nothing
    // earlier in the user's history has it.
    assert.equal(
      laterBadgesAfter.badges[sixId]?.firstTime,
      true,
      'the song that only appears in 2018 should still be firstTime',
    );

    // Step 4 — the EARLIER show should itself report firstTime for all
    // three songs (it's the earliest occurrence the user has of each).
    const earlierBadges = await caller.shows.songBadges({
      showId: earlierShow!.id,
    });
    const flumeId = earlierBadges.titleToSongId['flume'];
    assert.ok(flumeId);
    assert.equal(earlierBadges.badges[skinnyId]?.firstTime, true);
    assert.equal(earlierBadges.badges[holoceneId]?.firstTime, true);
    assert.equal(earlierBadges.badges[flumeId]?.firstTime, true);
  });

  it('shows.update writing a new setlist re-indexes immediately so songBadges reflects the change without waiting for the nightly corpus refresh', async () => {
    // The update path used to leak the same bug as create: it overwrote
    // shows.setlists but didn't touch setlist_song_appearances, so the
    // newly-edited setlist's songs would render plain until the next
    // corpus-fill cron. This test exercises the bare update path.
    await db
      .update(venues)
      .set({ googlePlaceId: `${PREFIX}-fake-place`, photoUrl: 'https://example.com/p.jpg' })
      .where(eq(venues.id, VENUE));
    const performerName = `${PREFIX} Update Index Performer`;
    const caller = callerFor(USER);
    const initial = await caller.shows.create({
      kind: 'concert',
      headliner: { name: performerName, setlist: { sections: [
        { kind: 'set', songs: [{ title: 'Old Song A' }] },
      ] } },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2024-02-02',
      ticketCount: 1,
    });
    assert.ok(initial);

    // Look up the headliner id so we can write a setlist via update.
    const headlinerSp = initial!.showPerformers.find(
      (sp) => sp.role === 'headliner',
    );
    assert.ok(headlinerSp, 'expected a headliner row');
    const performerId = headlinerSp!.performerId;

    // Replace the setlist via setSetlist (the dedicated mutation that
    // the Setlist tab's edit flow uses).
    await caller.shows.setSetlist({
      showId: initial!.id,
      performerId,
      setlist: {
        sections: [
          {
            kind: 'set',
            songs: [{ title: 'Brand New Song X' }],
          },
        ],
      },
    });

    // The fresh setlist should be indexed; songBadges resolves the song
    // and flags it as firstTime (this user has never heard Song X
    // anywhere else). Without the inline indexer, the badge query
    // would return empty.
    const badges = await caller.shows.songBadges({ showId: initial!.id });
    const songXId = badges.titleToSongId['brand new song x'];
    assert.ok(
      songXId,
      'setSetlist must trigger the indexer so the new song is discoverable',
    );
    assert.equal(badges.badges[songXId]?.firstTime, true);
    // The old song should NOT appear (it was replaced; its appearance
    // row was deleted by the rebuild's idempotent DELETE-then-INSERT).
    const oldId = badges.titleToSongId['old song a'];
    if (oldId !== undefined) {
      // The songs row stays around (it's an upsert), but the appearance
      // row for this show should be gone — so the title→songId map for
      // the show must not contain it.
      assert.fail(
        'replaced song still indexed for this show; rebuild did not clean up',
      );
    }
  });

  it('clearing a setlist via setSetlist({ sections: [] }) wipes the appearance index so old songs disappear from songBadges (edge case: shows.setlists becomes null)', async () => {
    // Edge case: when the only performer's setlist is cleared, the
    // show's `setlists` JSONB becomes null. The indexer's
    // `loadAttendedSources` filters by `isNotNull(shows.setlists)`, so
    // the wipe wouldn't reach the DELETE step without the
    // showIds-scoped union (see song-index-rebuild.ts:347). This test
    // pins that union in place.
    await db
      .update(venues)
      .set({ googlePlaceId: `${PREFIX}-fake-place`, photoUrl: 'https://example.com/p.jpg' })
      .where(eq(venues.id, VENUE));
    const performerName = `${PREFIX} Wipe Index Performer`;
    const caller = callerFor(USER);
    const created = await caller.shows.create({
      kind: 'concert',
      headliner: {
        name: performerName,
        setlist: { sections: [
          { kind: 'set', songs: [{ title: 'Will Be Cleared' }] },
        ] },
      },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2024-03-03',
      ticketCount: 1,
    });
    assert.ok(created);

    // Sanity: the song is indexed and discoverable.
    const before = await caller.shows.songBadges({ showId: created!.id });
    const willBeClearedId = before.titleToSongId['will be cleared'];
    assert.ok(willBeClearedId, 'precondition: song should be indexed first');

    // Wipe the setlist (no sections). cleanSetlist returns null →
    // setSetlist removes the performer key → setlists becomes null
    // (single-headliner show).
    const headlinerSp = created!.showPerformers.find(
      (sp) => sp.role === 'headliner',
    );
    assert.ok(headlinerSp);
    await caller.shows.setSetlist({
      showId: created!.id,
      performerId: headlinerSp!.performerId,
      setlist: { sections: [] },
    });

    // The badges resolver should return an empty map — there are no
    // appearance rows for this show after the wipe.
    const after = await caller.shows.songBadges({ showId: created!.id });
    assert.deepEqual(after.badges, {});
    assert.deepEqual(after.titleToSongId, {});
  });

  it('create falls back to setlist enrichment queue when inline setlist.fm lookup misses', async () => {
    // The inline lookup runs against setlist.fm with a fake performer name —
    // setlist.fm returns no matching artist (or the call throws when
    // SETLISTFM_API_KEY is unset in CI) and the create handler falls back to
    // enqueuing the show for retry. Either way the queue row is the assertion
    // that the Gmail-import gap is closed.
    const created = await callerFor(USER).shows.create({
      kind: 'concert',
      headliner: { name: `${PREFIX} Setlistless Headliner` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2022-12-01',
      ticketCount: 1,
    });
    assert.ok(created);
    assert.equal(created!.state, 'past');
    const queueRows = await db
      .select()
      .from(enrichmentQueue)
      .where(eq(enrichmentQueue.showId, created!.id));
    assert.equal(queueRows.length, 1, 'past concert should be queued for setlist enrichment');
    assert.equal(queueRows[0].type, 'setlist');
    assert.equal(queueRows[0].attempts, 0);
  });

  it('create theatre uses production name as title', async () => {
    const created = await callerFor(USER).shows.create({
      kind: 'theatre',
      headliner: { name: 'Some Show' },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2022-11-11',
      ticketCount: 1,
    });
    assert.ok(created);
    assert.equal(created!.kind, 'theatre');
    assert.equal(created!.productionName, 'Some Show');
    // Theatre shows should NOT enqueue setlist enrichment — theatre
    // productions don't have setlists.
    const theatreQueueRows = await db
      .select()
      .from(enrichmentQueue)
      .where(eq(enrichmentQueue.showId, created!.id));
    assert.equal(theatreQueueRows.length, 0, 'theatre shows should not be queued');
  });


  it('a festival under way stays upcoming through create and update, and only a festival keeps an end date', async () => {
    const caller = callerFor(USER);
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const common = {
      headliner: { name: `${PREFIX} Runner` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: day(-1),
      endDate: day(2),
      ticketCount: 1,
      clientToday: day(0),
    };
    const festival = { ...common, kind: 'festival' as const, productionName: `${PREFIX} Fest` };
    const created = await caller.shows.create({ ...festival, hasTickets: true });
    assert.ok(created);
    assert.equal(created.state, 'ticketed');
    const showId = created.id;
    assert.equal((await caller.shows.update({ showId, ...festival, notes: 'hi' }))!.state, 'ticketed');

    const asConcert = await caller.shows.update({ showId, ...common, kind: 'concert' });
    assert.equal(asConcert!.state, 'past');
    assert.equal(asConcert!.endDate, null);
    await db.delete(shows).where(eq(shows.id, showId));
  });

  it('a save repeated after a lost answer writes only what was changed here', async () => {
    const caller = callerFor(USER);
    const first = {
      kind: 'comedy' as const,
      headliner: { name: `${PREFIX} Retry Comic` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-09-17',
      seat: 'GA',
      pricePaid: '40',
      ticketCount: 1,
      hasTickets: true,
      notes: 'Meet at the lobby',
      sourceRefs: { startTime: '19:30' },
    };
    const { id: showId } = (await caller.shows.create(first))!;
    const read = async () => (await caller.shows.detail({ showId }))!;
    // The other device: a newer note, and another act.
    await caller.shows.update({ showId, ...first, sourceRefs: undefined, notes: 'Meet at the side door', performers: [
      { name: `${PREFIX} Opener`, role: 'support', sortOrder: 1 },
    ] });
    const elsewhere = await read();

    // Only the seat was changed here.
    const seat = await caller.shows.update({ showId, ...first, seat: 'FLOOR', sent: [first] });
    assert.deepEqual(seat!.keptNewer, []);
    let stored = await read();
    assert.equal(stored.seat, 'FLOOR');
    assert.equal(stored.notes, 'Meet at the side door');
    assert.equal(stored.showPerformers.length, 2);
    assert.equal(stored.state, 'ticketed');
    assert.deepEqual(stored.sourceRefs, elsewhere.sourceRefs);

    // Both changed the note and the lineup: the other device's stay, and we say so.
    const clash = await caller.shows.update({
      showId, ...first, seat: 'FLOOR', notes: 'Meet outside', headliner: { name: `${PREFIX} Someone Else` },
      pricePaid: undefined, sent: [first, { ...first, seat: 'FLOOR' }],
    });
    assert.deepEqual(clash!.keptNewer, ['lineup', 'notes']);
    stored = await read();
    assert.equal(stored.notes, 'Meet at the side door');
    assert.equal(stored.showPerformers.length, 2);
    assert.equal(stored.pricePaid, null, 'a field cleared here is cleared');

    // Moving the night keeps the newer note, and its own start goes with it.
    await caller.shows.update({
      showId, ...first, seat: 'FLOOR', pricePaid: undefined, date: '2099-09-18', sourceRefs: { startTime: '21:00' },
      venue: { name: `${PREFIX} Other Room`, city: 'NYC' }, sent: [first, { ...first, seat: 'FLOOR', pricePaid: undefined }],
    });
    stored = await read();
    assert.equal(stored.date, '2099-09-18');
    assert.deepEqual(stored.sourceRefs, { startTime: '21:00' });
    assert.equal(stored.venue.name, `${PREFIX} Other Room`);
    assert.equal(stored.notes, 'Meet at the side door');

    // No night and no tickets here, but a newer seat there: a show without a
    // date can't have one, so the date stays too.
    const moved = {
      ...first, seat: 'FLOOR', pricePaid: undefined, date: '2099-09-18', sourceRefs: { startTime: '21:00' },
      venue: { name: `${PREFIX} Other Room`, city: 'NYC' },
    };
    await caller.shows.update({ showId, ...moved, sourceRefs: undefined, seat: 'BOX 2' });
    const undated = await caller.shows.update({
      showId, ...moved, date: null, seat: undefined, hasTickets: false, sourceRefs: {}, sent: [moved],
    });
    assert.deepEqual(undated!.keptNewer, ['seat', 'date']);
    stored = await read();
    assert.deepEqual([stored.date, stored.seat, stored.state], ['2099-09-18', 'BOX 2', 'ticketed']);
    await db.delete(shows).where(eq(shows.id, showId));
  });

  it('a repeated save fixes a mistyped past date without inventing tickets', async () => {
    const caller = callerFor(USER);
    for (const date of ['2099-09-17', null]) {
      const first = {
        kind: 'comedy' as const,
        headliner: { name: `${PREFIX} Wrong Year` },
        venue: { name: `${PREFIX} Venue`, city: 'NYC' },
        date: '2020-09-17',
        ticketCount: 1,
      };
      const { id: showId, state } = (await caller.shows.create(first))!;
      assert.equal(state, 'past');
      const now = { ...first, date, hasTickets: false };
      const saved = await caller.shows.update({ showId, ...now, sent: [first, now] });
      assert.deepEqual([saved!.date, saved!.state, saved!.keptNewer], [date, 'watching', []]);
      await db.delete(shows).where(eq(shows.id, showId));
    }
  });

  it('a repeated save keeps Missed, said on another device, unless the night changes', async () => {
    const caller = callerFor(USER);
    const today = '2099-09-17';
    const first = {
      kind: 'comedy' as const,
      headliner: { name: `${PREFIX} Tonight` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: today,
      hasTickets: true,
      ticketCount: 1,
      clientToday: today,
    };
    const { id: showId, state } = (await caller.shows.create(first))!;
    assert.equal(state, 'ticketed');
    await db.update(shows).set({ state: 'past', attendance: 'missed', updatedAt: new Date() }).where(eq(shows.id, showId));
    const now = { ...first, seat: 'Row B' };
    await caller.shows.update({ showId, ...now, sent: [first, now] });
    const stored = () => db.query.shows.findFirst({ where: eq(shows.id, showId) });
    let show = (await stored())!;
    assert.deepEqual([show.state, show.attendance, show.seat], ['past', 'missed', 'Row B']);
    const moved = { ...now, date: '2099-09-20' };
    await caller.shows.update({ showId, ...moved, sent: [now, moved] });
    show = (await stored())!;
    assert.deepEqual([show.date, show.state, show.attendance], ['2099-09-20', 'ticketed', null]);
    await db.delete(shows).where(eq(shows.id, showId));
  });

  it('a repeated save blames nobody when the first one never arrived', async () => {
    const caller = callerFor(USER);
    const first = {
      kind: 'comedy' as const,
      headliner: { name: `${PREFIX} Offline Comic` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-09-17',
      ticketCount: 1,
      notes: 'typed offline',
    };
    const now = { ...first, notes: 'then changed', headliner: { name: `${PREFIX} Offline Comic Jr` } };
    const { id: showId } = (await caller.shows.create(now))!;
    const saved = await caller.shows.update({ showId, ...now, sent: [first, now] });
    assert.deepEqual([saved!.notes, saved!.keptNewer], ['then changed', []]);
    await db.delete(shows).where(eq(shows.id, showId));
  });

  it('a repeated save with another act keeps a setlist and a cast edited since', async () => {
    const caller = callerFor(USER);
    const list = (title: string) => ({ sections: [{ kind: 'set' as const, songs: [{ title }] }] });
    const first = {
      kind: 'concert' as const,
      headliner: { name: `${PREFIX} Setlist Band`, setlist: list('As typed') },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2020-09-17',
      ticketCount: 1,
      tourName: 'First tour',
    };
    const created = (await caller.shows.create(first))!;
    const showId = created.id;
    const bandId = created.showPerformers![0]!.performer.id;
    await caller.shows.setSetlist({ showId, performerId: bandId, setlist: list('Corrected') });
    const opener = { name: `${PREFIX} Setlist Opener`, role: 'support' as const, sortOrder: 1, setlist: list('Opener song') };
    const now = { ...first, performers: [opener] };
    const saved = await caller.shows.update({ showId, ...now, sent: [first, now] });
    assert.deepEqual(saved!.keptNewer, []);
    assert.equal(saved!.showPerformers.length, 2);
    const songs = Object.values(saved!.setlists ?? {}).map((l) => l.sections[0]!.songs[0]!.title).sort();
    assert.deepEqual(songs, ['Corrected', 'Opener song']);

    // The same act's setlist changed in both places.
    const clash = { ...now, headliner: { ...first.headliner, setlist: list('Typed again') } };
    const kept = await caller.shows.update({ showId, ...clash, sent: [now, clash] });
    assert.deepEqual(kept!.keptNewer, ['setlists']);
    assert.equal(kept!.setlists![bandId]!.sections[0]!.songs[0]!.title, 'Corrected');

    // Another device gave the opener another place in the order.
    await caller.shows.update({ showId, ...now, performers: [{ ...opener, sortOrder: 4 }] });
    const renamed = { ...now, performers: [{ ...opener, name: `${PREFIX} Other Opener` }] };
    const order = await caller.shows.update({ showId, ...renamed, sent: [now, renamed] });
    assert.deepEqual(order!.keptNewer, ['lineup']);
    await db.delete(shows).where(eq(shows.id, showId));
  });

  it('files a ticket from an older app’s Gmail import as ticketed', async () => {
    const created = await callerFor(USER).shows.create({
      kind: 'concert',
      headliner: { name: `${PREFIX} Old App` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-03-01',
      ticketCount: 1,
      sourceRefs: { gmail: true, gmailMessageId: 'm1' },
    });
    assert.ok(created);
    assert.equal(created.state, 'ticketed');
    await db.delete(shows).where(eq(shows.id, created.id));
  });

  it('puts a Gmail ticket on the show they watch, and only when that is certain', async () => {
    const caller = callerFor(USER);
    const show = {
      kind: 'concert' as const,
      headliner: { name: `${PREFIX} Watched` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-04-02',
      ticketCount: 1,
    };
    const watched = (await caller.shows.create({ ...show, hasTickets: false, notes: 'with Sam' }))!;
    assert.equal(watched.state, 'watching');
    const ticket = {
      ...show,
      headliner: { name: `${PREFIX} WATCHED` },
      seat: 'Row C',
      pricePaid: '80.00',
      ticketCount: 2,
      hasTickets: true,
      sourceRefs: { gmail: true, gmailMessageId: 'm2', startTime: '20:00' },
    };
    const first = (await caller.shows.create(ticket))!;
    assert.equal(first.id, watched.id);
    assert.deepEqual(
      [first.state, first.seat, first.pricePaid, first.ticketCount, first.notes],
      ['ticketed', 'Row C', '80.00', 2, 'with Sam'],
    );
    assert.equal((first.sourceRefs as { gmailMessageId?: string }).gmailMessageId, 'm2');

    // The second email about it changes nothing. The matinee is another show,
    // and so is one typed by hand.
    const again = (await caller.shows.create({ ...ticket, sourceRefs: { ...ticket.sourceRefs, gmailMessageId: 'm3' } }))!;
    assert.equal(again.id, watched.id);
    const matinee = (await caller.shows.create({
      ...ticket,
      sourceRefs: { ...ticket.sourceRefs, gmailMessageId: 'm4', startTime: '14:00' },
    }))!;
    const byHand = (await caller.shows.create({ ...ticket, sourceRefs: undefined }))!;
    assert.equal(new Set([watched.id, matinee.id, byHand.id]).size, 3);
    const other = (await callerFor(OTHER_USER).shows.create(ticket))!;
    assert.notEqual(other.id, watched.id);
    for (const id of [watched.id, matinee.id, byHand.id, other.id]) await db.delete(shows).where(eq(shows.id, id));
  });

  it('puts a Wallet pass on the show they have, with what they typed next to it', async () => {
    const caller = callerFor(USER);
    const play = {
      kind: 'theatre' as const,
      headliner: { name: `${PREFIX} Wallet Play` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-04-03',
      ticketCount: 1,
    };
    const watched = (await caller.shows.create({ ...play, hasTickets: false, notes: 'with Sam' }))!;
    // A pass doesn't say the city or that it is a play.
    const pass = {
      ...play,
      kind: 'concert' as const,
      venue: { name: `${PREFIX} Venue`, city: 'Unknown' },
      seat: 'SEC 1 · ROW A · SEAT 5',
      notes: 'Meet at 7',
      hasTickets: true,
      sourceRefs: { wallet: { serialNumber: `${PREFIX}-w1`, passTypeIdentifier: 'pass.x' }, startTime: '20:00' },
    };
    for (let sent = 0; sent < 2; sent++) {
      const show = (await caller.shows.create(pass))!;
      assert.deepEqual(
        [show.id, show.state, show.kind, show.seat, show.notes],
        [watched.id, 'ticketed', 'theatre', pass.seat, 'with Sam\n\nMeet at 7'],
      );
    }
    assert.deepEqual(await caller.shows.findByWalletSerial({ serialNumber: `${PREFIX}-w1` }), { id: watched.id });

    // The order's other seat is the same show. A note inside another is still new.
    const secondSeat = (await caller.shows.create({
      ...pass,
      seat: 'SEC 1 · ROW A · SEAT 6',
      notes: 'Sam',
      sourceRefs: { wallet: { serialNumber: `${PREFIX}-w3` }, startTime: '20:00' },
    }))!;
    assert.deepEqual(
      [secondSeat.id, secondSeat.seat, secondSeat.notes],
      [watched.id, pass.seat, 'with Sam\n\nMeet at 7\n\nSam'],
    );

    // A start typed by hand gives way to the ticket's, and nothing else does.
    const startOf = async (sourceRefs: object) => {
      await db.update(shows).set({ sourceRefs }).where(eq(shows.id, watched.id));
      await caller.shows.create(pass);
      const [row] = await db.select({ refs: shows.sourceRefs }).from(shows).where(eq(shows.id, watched.id));
      return row!.refs;
    };
    assert.deepEqual(await startOf({ kept: 1, startTime: '20:00', startTimeTyped: true }), { ...pass.sourceRefs, kept: 1 });
    assert.deepEqual(await startOf({ startTime: '20:00:00' }), { ...pass.sourceRefs, startTime: '20:00:00' });

    // Too long for the edit form to take back, so it keeps its own show.
    const long = (await caller.shows.create({ ...pass, notes: 'x'.repeat(4990) }))!;
    assert.notEqual(long.id, watched.id);
    await db.delete(shows).where(eq(shows.id, long.id));

    const matinee = (await caller.shows.create({
      ...pass,
      sourceRefs: { wallet: { serialNumber: `${PREFIX}-w2` }, startTime: '14:00' },
    }))!;
    assert.notEqual(matinee.id, watched.id);
    for (const id of [watched.id, matinee.id]) await db.delete(shows).where(eq(shows.id, id));

    // A note as long as they get still fits where there is none.
    const bare = (await caller.shows.create({ ...play, hasTickets: false }))!;
    const full = (await caller.shows.create({ ...pass, notes: 'x'.repeat(5000) }))!;
    assert.deepEqual([full.id, full.notes?.length], [bare.id, 5000]);
    await db.delete(shows).where(eq(shows.id, bare.id));
  });

  it('puts the lineup, tour and last day typed next to a Wallet pass on the saved show', async () => {
    const caller = callerFor(USER);
    const act = (name: string, role: 'headliner' | 'support' | 'cast', sortOrder: number) => ({
      name: `${PREFIX} ${name}`, role, sortOrder,
    });
    const base = { venue: { name: `${PREFIX} Venue`, city: 'NYC' }, date: '2099-04-04', ticketCount: 1, hasTickets: false };
    // A pass is one ticket to one show.
    const passFor = (show: string) => ({ wallet: { serialNumber: `${PREFIX}-${show}` } });
    const lineup = (show: { showPerformers: Array<{ role: string; performer: { name: string } }> }) =>
      show.showPerformers.map((p) => `${p.performer.name.replace(`${PREFIX} `, '')} ${p.role}`).sort();

    const gig = { ...base, kind: 'concert' as const, headliner: { name: `${PREFIX} Gig` }, performers: [act('Opener', 'support', 1)] };
    const watched = (await caller.shows.create(gig))!;
    // "Not yet" with no seat or price stays watching, as it would on a new show.
    const gigPass = {
      ...gig, tourName: 'The Tour', sourceRefs: passFor('gig'), performers: [act('Opener', 'support', 1), act('Second', 'support', 2)],
    };
    for (let sent = 0; sent < 2; sent++) {
      const show = (await caller.shows.create(gigPass))!;
      assert.deepEqual([show.id, show.state, show.tourName], [watched.id, 'watching', 'The Tour']);
      assert.deepEqual(lineup(show), ['Gig headliner', 'Opener support', 'Second support']);
    }

    const fest = { ...base, kind: 'festival' as const, headliner: { name: `${PREFIX} Fest` }, date: '2099-04-10' };
    const festival = (await caller.shows.create(fest))!;
    const festPass = (await caller.shows.create({
      ...fest, endDate: '2099-04-12', sourceRefs: passFor('fest'), hasTickets: true,
      performers: [act('Top', 'headliner', 0), act('Low', 'support', 1)],
    }))!;
    assert.deepEqual([festPass.id, festPass.state, festPass.endDate], [festival.id, 'ticketed', '2099-04-12']);
    assert.deepEqual(lineup(festPass), ['Low support', 'Top headliner']);

    // Its last day shows that a festival filed as past after one day is still on.
    // It never goes back to watching, where it would be deleted after its last day.
    for (const hasTickets of [true, false]) {
      await db.update(shows).set({ state: 'past', endDate: null, attendance: 'missed' }).where(eq(shows.id, festival.id));
      const stillOn = (await caller.shows.create({ ...fest, endDate: '2099-04-12', sourceRefs: passFor('fest'), hasTickets }))!;
      assert.deepEqual([stillOn.id, stillOn.state, stillOn.attendance], [festival.id, 'ticketed', null]);
    }

    // The form opens as a concert; a play's people are its cast.
    const play = (await caller.shows.create({ ...base, kind: 'theatre', headliner: { name: `${PREFIX} Drama` }, date: '2099-04-20' }))!;
    const playPass = (await caller.shows.create({
      ...base, kind: 'concert', headliner: { name: `${PREFIX} Drama` }, date: '2099-04-20', sourceRefs: passFor('drama'),
      performers: [act('Lead', 'support', 1)],
    }))!;
    assert.equal(playPass.id, play.id);
    assert.deepEqual(lineup(playPass), ['Lead cast']);
    for (const id of [watched.id, festival.id, play.id]) await db.delete(shows).where(eq(shows.id, id));
  });

  it('keeps a Gmail ticket for another night off a show with a leftover end date', async () => {
    const caller = callerFor(USER);
    const play = {
      kind: 'theatre' as const,
      headliner: { name: `${PREFIX} Play` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-02-20',
      ticketCount: 1,
    };
    const first = (await caller.shows.create({ ...play, hasTickets: true, seat: 'A 1' }))!;
    await db.update(shows).set({ endDate: '2099-03-30' }).where(eq(shows.id, first.id));
    const later = { ...play, date: '2099-03-05', seat: 'B 2', sourceRefs: { gmail: true, gmailMessageId: 'm5' } };
    const second = (await caller.shows.create(later))!;
    assert.notEqual(second.id, first.id);
    for (const id of [first.id, second.id]) await db.delete(shows).where(eq(shows.id, id));
  });

  it('files a ticket for a night that is over as past, and forgets its start when the day is changed', async () => {
    const caller = callerFor(USER);
    const show = {
      kind: 'concert' as const,
      headliner: { name: `${PREFIX} Over` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-05-01',
      ticketCount: 1,
    };
    const { id } = (await caller.shows.create({ ...show, hasTickets: false }))!;
    await db.update(shows).set({ date: '2020-05-01' }).where(eq(shows.id, id));
    const sourceRefs = { gmail: true, gmailMessageId: 'm6', startTime: '20:00' };
    const over = (await caller.shows.create({ ...show, date: '2020-05-01', seat: 'C 3', sourceRefs }))!;
    assert.deepEqual([over.id, over.state, over.seat], [id, 'past', 'C 3']);
    const edit = { ...show, showId: id, seat: 'C 3' };
    await caller.shows.update({ ...edit, date: '2020-05-01' });
    const refs = async () => (await db.select().from(shows).where(eq(shows.id, id)))[0]!.sourceRefs;
    assert.deepEqual(await refs(), sourceRefs);
    await caller.shows.update({ ...edit, date: '2020-05-02' });
    assert.deepEqual(await refs(), { gmail: true, gmailMessageId: 'm6' });
    await db.delete(shows).where(eq(shows.id, id));
  });

  it('an edit can leave a show undated, and a repeated save replaces the whole show', async () => {
    const caller = callerFor(USER);
    const show = {
      kind: 'theatre' as const,
      productionName: `${PREFIX} Open Run`,
      headliner: { name: `${PREFIX} Open Run` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
    };
    const { id } = (await caller.shows.create({ ...show, date: null }))!;
    const renamed = { ...show, showId: id, productionName: `${PREFIX} Open Run II` };
    const undated = await caller.shows.update({ ...renamed, date: null });
    assert.deepEqual([undated?.date, undated?.state, undated?.productionName], [null, 'watching', renamed.productionName]);
    for (const ticket of [{ seat: 'A 1' }, { pricePaid: '10' }, { hasTickets: true }, { endDate: '2099-01-02' }]) {
      await assert.rejects(caller.shows.update({ ...renamed, date: null, ...ticket }), /Pick a date/);
    }

    // The start sent with a new day is for that day.
    const night = { ...renamed, date: '2099-05-01', hasTickets: true, seat: 'A 1', sourceRefs: { startTime: '19:30' } };
    const ticketed = await caller.shows.update(night);
    assert.deepEqual([ticketed?.state, ticketed?.sourceRefs], ['ticketed', { startTime: '19:30' }]);
    // Nor does a form that was opened before the night came. It had no seat to send.
    for (const date of [null, night.date]) {
      const late = await caller.shows.update({
        ...renamed, notes: `Saved with ${date}`, date, opened: { date: null, venueId: ticketed!.venueId },
      });
      assert.deepEqual([late?.date, late?.state, late?.seat, late?.notes], [night.date, 'ticketed', 'A 1', `Saved with ${date}`]);
    }
    // An ordinary edit never takes the date or the tickets away.
    await assert.rejects(caller.shows.update({ ...renamed, date: null }), /Pick a date/);
    assert.equal((await caller.shows.update({ ...renamed, date: night.date }))?.state, 'ticketed');
    // The Add form's own answer does.
    assert.equal((await caller.shows.update({ ...renamed, date: night.date, hasTickets: false }))?.state, 'watching');
    const again = await caller.shows.update({ ...renamed, date: null, hasTickets: false, sourceRefs: {} });
    assert.deepEqual([again?.date, again?.state, again?.sourceRefs], [null, 'watching', {}]);
    await db.delete(shows).where(eq(shows.id, id));
  });

  it('tells a mailbox scan which tickets are for saved shows', async () => {
    const caller = callerFor(USER);
    const { id } = (await caller.shows.create({
      kind: 'concert',
      headliner: { name: `${PREFIX} Scanned` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-06-01',
      ticketCount: 1,
      hasTickets: false,
    }))!;
    const ticket = {
      headliner: `${PREFIX} Scanned`, production_name: null, venue_name: `${PREFIX} Venue`, venue_city: 'New York',
      venue_state: null, date: '2099-06-01', seat: null, price: null, ticket_count: 1, kind_hint: null, confidence: 'high' as const,
    };
    const marked = async (userId: string, t: object) => {
      const [row] = await markSaved(db, userId, [{ ...ticket, ...t }]);
      return [row!.duplicate, row!.unsure];
    };
    assert.deepEqual(await marked(USER, {}), [false, false]);
    assert.deepEqual(await marked(USER, { venue_name: `${PREFIX} Hall` }), [true, true]);
    assert.deepEqual(await marked(USER, { date: null }), [undefined, undefined]);
    assert.deepEqual(await marked(OTHER_USER, {}), [false, false]);
    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, id));
    assert.deepEqual(await marked(USER, {}), [true, false]);
    await db.delete(shows).where(eq(shows.id, id));
  });

  it('update mutates an existing show', async () => {
    const updated = await callerFor(USER).shows.update({
      showId: SHOW_TICKETED,
      kind: 'comedy',
      headliner: { name: `${PREFIX} Renamed Headliner` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-06-15',
      ticketCount: 1,
      seat: 'A1',
      pricePaid: '20.00',
      notes: 'updated notes',
    });
    assert.ok(updated);
    assert.equal(updated!.notes, 'updated notes');
    assert.equal(updated!.seat, 'A1');
  });

  it('update reorders festival lineup and promotes a support artist to headliner', async () => {
    // Regression: editing a festival to reorder the lineup AND change a
    // performer's tier simultaneously used to fail with an FK violation
    // on show_performers.performer_id. shows.update DELETE-then-INSERTs
    // the lineup inside a single transaction; the orphan-cleanup AFTER
    // DELETE trigger fired between the two statements and removed any
    // performers that had no other references (typical for festival
    // support acts that nobody follows), so the subsequent INSERT
    // referenced rows that had just been deleted. The 0049 migration
    // defers that trigger to COMMIT to fix the race.
    const festivalId = fakeUuid(PREFIX, 'fest-edit');
    await createTestShow({
      id: festivalId,
      userId: USER,
      venueId: VENUE,
      kind: 'festival',
      state: 'past',
      date: '2024-09-20',
    });
    // Seed an initial lineup with several support performers that
    // nothing else references (no follows, no announcements, no media
    // tags). This is the exact shape that previously triggered the
    // orphan cleanup mid-transaction.
    const initial = await callerFor(USER).shows.update({
      showId: festivalId,
      kind: 'festival',
      headliner: { name: `${PREFIX} Edit Festival` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2024-09-20',
      ticketCount: 1,
      productionName: `${PREFIX} Edit Festival`,
      performers: [
        { name: `${PREFIX} Edit Artist A`, role: 'support', sortOrder: 1 },
        { name: `${PREFIX} Edit Artist B`, role: 'support', sortOrder: 2 },
        { name: `${PREFIX} Edit Artist C`, role: 'support', sortOrder: 3 },
        { name: `${PREFIX} Edit Artist D`, role: 'support', sortOrder: 4 },
      ],
    });
    assert.ok(initial);

    // Now do what the mobile edit screen does on save: promote one
    // support artist to headliner AND reorder the rest. Every row's
    // role/sortOrder shifts, so every show_performers row is rewritten.
    const reordered = await callerFor(USER).shows.update({
      showId: festivalId,
      kind: 'festival',
      headliner: { name: `${PREFIX} Edit Festival` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2024-09-20',
      ticketCount: 1,
      productionName: `${PREFIX} Edit Festival`,
      performers: [
        { name: `${PREFIX} Edit Artist A`, role: 'headliner', sortOrder: 1 },
        { name: `${PREFIX} Edit Artist C`, role: 'support', sortOrder: 2 },
        { name: `${PREFIX} Edit Artist B`, role: 'support', sortOrder: 3 },
        { name: `${PREFIX} Edit Artist D`, role: 'support', sortOrder: 4 },
      ],
    });
    assert.ok(reordered);
    // Festivals carry their name on shows.production_name only; the
    // four lineup rows are the only show_performers we expect.
    assert.equal(reordered!.showPerformers.length, 4);
    assert.ok(
      !reordered!.showPerformers.some(
        (sp) => sp.performer.name === `${PREFIX} Edit Festival`,
      ),
      'editing a festival should not spawn a performer named after the festival',
    );
    const promoted = reordered!.showPerformers.find(
      (sp) => sp.performer.name === `${PREFIX} Edit Artist A`,
    );
    assert.ok(promoted);
    assert.equal(promoted!.role, 'headliner');
  });

  it('update does not create a synthetic festival-name headliner when editing only the venue', async () => {
    // Regression for the Bottlerock bug: a user edits just the venue
    // of a festival and the round-trip used to insert a phantom
    // headliner performer whose name was the festival name, which
    // then showed up at the top of the lineup card on the show
    // detail screen. The fix skips the headliner-performer insert
    // for festivals entirely (the festival name lives on
    // shows.production_name).
    const festivalId = fakeUuid(PREFIX, 'fest-venue-only');
    await createTestShow({
      id: festivalId,
      userId: USER,
      venueId: VENUE,
      kind: 'festival',
      state: 'watching',
      date: '2099-05-22',
    });
    // Seed a clean lineup (no synthetic headliner) via shows.update.
    await callerFor(USER).shows.update({
      showId: festivalId,
      kind: 'festival',
      headliner: { name: `${PREFIX} Bottlerock` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-05-22',
      ticketCount: 1,
      productionName: `${PREFIX} Bottlerock`,
      performers: [
        { name: `${PREFIX} Lorde`, role: 'headliner', sortOrder: 1 },
        { name: `${PREFIX} Teddy Swims`, role: 'support', sortOrder: 2 },
      ],
    });
    // Now edit the venue (everything else stays the same — mirrors
    // what the mobile edit screen sends when the user only changed
    // the venue field).
    const updated = await callerFor(USER).shows.update({
      showId: festivalId,
      kind: 'festival',
      headliner: { name: `${PREFIX} Bottlerock` },
      venue: { name: `${PREFIX} Different Venue`, city: 'Napa' },
      date: '2099-05-22',
      ticketCount: 1,
      productionName: `${PREFIX} Bottlerock`,
      performers: [
        { name: `${PREFIX} Lorde`, role: 'headliner', sortOrder: 1 },
        { name: `${PREFIX} Teddy Swims`, role: 'support', sortOrder: 2 },
      ],
    });
    assert.ok(updated);
    assert.equal(updated!.productionName, `${PREFIX} Bottlerock`);
    assert.equal(updated!.showPerformers.length, 2);
    assert.ok(
      !updated!.showPerformers.some(
        (sp) => sp.performer.name === `${PREFIX} Bottlerock`,
      ),
      'venue edit must not spawn a festival-name headliner performer',
    );
    const lorde = updated!.showPerformers.find(
      (sp) => sp.performer.name === `${PREFIX} Lorde`,
    );
    assert.ok(lorde);
    assert.equal(lorde!.role, 'headliner');
  });

  it('create does not create a synthetic festival-name headliner', async () => {
    // Bookend to the update regression above: the bug also fired on
    // the initial create path. shows.create must skip the headliner
    // performer insert for kind='festival' so production_name is the
    // sole carrier of the festival name.
    const created = await callerFor(USER).shows.create({
      kind: 'festival',
      headliner: { name: `${PREFIX} Bottlerock Create` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-05-23',
      ticketCount: 1,
      productionName: `${PREFIX} Bottlerock Create`,
      performers: [
        { name: `${PREFIX} Lorde Create`, role: 'headliner', sortOrder: 1 },
        { name: `${PREFIX} Teddy Create`, role: 'support', sortOrder: 2 },
      ],
    });
    assert.ok(created);
    assert.equal(created!.productionName, `${PREFIX} Bottlerock Create`);
    assert.equal(created!.showPerformers.length, 2);
    assert.ok(
      !created!.showPerformers.some(
        (sp) => sp.performer.name === `${PREFIX} Bottlerock Create`,
      ),
      'shows.create must not spawn a festival-name headliner performer',
    );
  });

  it('update preserves existing per-performer setlists when the lineup is edited without echoing them back', async () => {
    // Regression for the Bottlerock bug: background `setlist-retry`
    // enriches `shows.setlists` keyed by performerId asynchronously.
    // When the user later edits the lineup (e.g. swaps a support
    // artist) the mobile client doesn't echo the existing setlists in
    // its update payload — and the route used to write `setlists =
    // null` on every edit, blowing away the enriched data. Lineup
    // members who survive the edit must keep their setlists; performers
    // removed from the lineup lose theirs; freshly-added performers
    // start without one and let setlist-retry enrich them.
    const festivalId = fakeUuid(PREFIX, 'fest-preserve-setlists');
    await createTestShow({
      id: festivalId,
      userId: USER,
      venueId: VENUE,
      kind: 'festival',
      state: 'past',
      date: '2099-05-22',
    });
    // Seed the initial lineup: Lorde (headliner) + Natasha (support).
    const HEADLINER = `${PREFIX} Preserve Lorde`;
    const REMOVED = `${PREFIX} Preserve Natasha`;
    const ADDED = `${PREFIX} Preserve Chaka`;
    await callerFor(USER).shows.update({
      showId: festivalId,
      kind: 'festival',
      headliner: { name: `${PREFIX} Preserve Fest` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-05-22',
      ticketCount: 1,
      productionName: `${PREFIX} Preserve Fest`,
      performers: [
        { name: HEADLINER, role: 'headliner', sortOrder: 1 },
        { name: REMOVED, role: 'support', sortOrder: 2 },
      ],
    });

    // Look up the performer IDs so we can simulate setlist-retry
    // landing per-performer entries.
    const lordeRow = await db
      .select({ id: performers.id })
      .from(performers)
      .where(eq(performers.name, HEADLINER))
      .limit(1);
    const natashaRow = await db
      .select({ id: performers.id })
      .from(performers)
      .where(eq(performers.name, REMOVED))
      .limit(1);
    assert.ok(lordeRow[0] && natashaRow[0]);
    const lordeId = lordeRow[0].id;
    const natashaId = natashaRow[0].id;

    const lordeSetlist = {
      sections: [
        { kind: 'set' as const, songs: [{ title: 'Royals' }, { title: 'Green Light' }] },
      ],
    };
    const natashaSetlist = {
      sections: [
        { kind: 'set' as const, songs: [{ title: 'Unwritten' }] },
      ],
    };
    await db
      .update(shows)
      .set({
        setlists: { [lordeId]: lordeSetlist, [natashaId]: natashaSetlist },
      })
      .where(eq(shows.id, festivalId));

    // Now do the lineup swap: keep Lorde, drop Natasha, add Chaka Khan.
    // The mobile client does not echo setlist data in this payload —
    // it just sends the new lineup.
    await callerFor(USER).shows.update({
      showId: festivalId,
      kind: 'festival',
      headliner: { name: `${PREFIX} Preserve Fest` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2099-05-22',
      ticketCount: 1,
      productionName: `${PREFIX} Preserve Fest`,
      performers: [
        { name: HEADLINER, role: 'headliner', sortOrder: 1 },
        { name: ADDED, role: 'support', sortOrder: 2 },
      ],
    });

    const [after] = await db
      .select({ setlists: shows.setlists })
      .from(shows)
      .where(eq(shows.id, festivalId))
      .limit(1);
    assert.ok(after.setlists, 'setlists JSONB must survive the lineup swap');
    assert.deepEqual(
      after.setlists[lordeId],
      lordeSetlist,
      "Lorde's setlist must be preserved across the edit",
    );
    assert.ok(
      !(natashaId in after.setlists),
      "Natasha was removed from the lineup — her setlist key should be dropped",
    );
    const chakaRow = await db
      .select({ id: performers.id })
      .from(performers)
      .where(eq(performers.name, ADDED))
      .limit(1);
    assert.ok(chakaRow[0]);
    assert.ok(
      !(chakaRow[0].id in after.setlists),
      'newly-added performer must not have a setlist key — that gets filled by setlist-retry',
    );
  });

  it('update rejects unknown showId', async () => {
    await assert.rejects(
      () => callerFor(USER).shows.update({
        showId: '00000000-0000-0000-0000-000000000000',
        kind: 'concert',
        headliner: { name: 'Whatever' },
        venue: { name: `${PREFIX} Venue`, city: 'NYC' },
        date: '2022-01-01',
        ticketCount: 1,
      }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('setTicketUrl updates a show', async () => {
    const updated = await callerFor(USER).shows.setTicketUrl({
      showId: SHOW_TICKETED,
      ticketUrl: 'https://example.com/tickets',
    });
    assert.equal(updated.ticketUrl, 'https://example.com/tickets');
  });

  it('setTicketUrl rejects unknown showId', async () => {
    await assert.rejects(
      () => callerFor(USER).shows.setTicketUrl({
        showId: '00000000-0000-0000-0000-000000000000',
        ticketUrl: 'https://example.com/x',
      }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('updateState requires a valid transition', async () => {
    // A past show only goes back to ticketed (the Undo of "I went").
    await assert.rejects(
      () => callerFor(USER).shows.updateState({
        showId: SHOW_PAST,
        newState: 'watching',
      }),
      (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );
  });

  it('updateState undoes "I went": ticketed → past → ticketed', async () => {
    const wentShow = fakeUuid(PREFIX, 'went-undo');
    await createTestShow({ id: wentShow, userId: USER, venueId: VENUE, state: 'ticketed', date: '2024-09-09' });
    const caller = callerFor(USER);
    assert.equal((await caller.shows.updateState({ showId: wentShow, newState: 'past' })).state, 'past');
    assert.equal((await caller.shows.updateState({ showId: wentShow, newState: 'ticketed' })).state, 'ticketed');
  });

  it('a plan saves, replaces and clears, and the page and the list both see it', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'plan');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'ticketed', kind: 'concert', date: '2099-07-01' });
    const empty = { doors: null, ends: null, entrance: null, entryNotes: null };

    const saved = await caller.shows.setPlan({ showId, ...empty, start: '20:00', doors: '19:00', entrance: ' North gate ' });
    assert.equal(saved.clock?.doors, '19:00');
    assert.equal(saved.plan?.entrance, 'North gate');
    const detail = await caller.shows.detail({ showId });
    assert.equal(detail.showTime, '20:00');
    assert.equal(detail.clock?.doors, '19:00');
    const listed = (await caller.shows.list({})).find((s) => s.id === showId);
    assert.equal(listed?.clock?.start, '20:00');

    // Leaving the start out keeps it; an empty field clears the rest.
    await caller.shows.setPlan({ showId, ...empty, entryNotes: 'Clear bags only', was: { doors: '19:00', entrance: 'North gate', entryNotes: null } });
    const replaced = await caller.shows.detail({ showId });
    assert.equal(replaced.showTime, '20:00');
    assert.equal(replaced.clock?.doors ?? null, null);
    assert.equal(replaced.plan?.entrance ?? null, null);
    assert.equal(replaced.plan?.entryNotes, 'Clear bags only');

    await assert.rejects(
      () => caller.shows.setPlan({ showId, ...empty, start: '18:00', doors: '19:00', was: {} }),
      (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );
    await assert.rejects(
      () => callerFor(OTHER_USER).shows.setPlan({ showId, ...empty, doors: '19:00' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
    assert.equal((await caller.shows.detail({ showId })).plan?.entryNotes, 'Clear bags only');
  });

  it('times saved for one date are not shown after the show moves', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'planmove');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'ticketed', kind: 'concert', date: '2099-07-02' });
    await caller.shows.setPlan({ showId, start: '20:00', doors: '19:00', ends: null, entrance: 'North gate', entryNotes: null });
    await db.update(shows).set({ date: '2099-08-02' }).where(eq(shows.id, showId));
    const moved = await caller.shows.detail({ showId });
    assert.equal(moved.clock?.doors ?? null, null);
    assert.equal(moved.plan?.entrance, 'North gate');

    // A phone that was offline sends a gate it took down for the old date.
    const old = { start: '20:00', doors: '19:00', ends: null, entrance: 'North gate', entryNotes: null };
    await caller.shows.setPlan({ showId, forDate: '2099-07-02', ...old, entrance: 'South gate', was: old });
    const late = await caller.shows.detail({ showId });
    assert.deepEqual([late.showTime, late.clock?.doors ?? null, late.plan?.entrance], ['20:00', null, 'South gate']);

    // Nor does it clear times already saved for the new one.
    const forNew = { ...old, doors: null, entrance: 'South gate' };
    await caller.shows.setPlan({ showId, ...forNew, doors: '18:30', was: forNew });
    await caller.shows.setPlan({ showId, forDate: '2099-07-02', ...old, entrance: 'South gate', was: old });
    const kept = await caller.shows.detail({ showId });
    assert.deepEqual([kept.showTime, kept.clock?.doors, kept.plan?.entrance], ['20:00', '18:30', 'South gate']);
  });

  it('saving a plan changes only what was edited, and refuses to undo a newer change', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'planmerge');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'ticketed', kind: 'concert', date: '2099-07-05' });
    const was = { start: '20:00', doors: '19:00', ends: '22:30', entrance: 'North gate', entryNotes: 'Clear bags only' };
    const newer = { ...was, doors: '18:30', entrance: 'South gate' };
    const stored = async () => {
      const { clock, plan } = await caller.shows.detail({ showId });
      return { start: clock?.start, doors: plan?.doors, ends: plan?.ends, entrance: plan?.entrance, entryNotes: plan?.entryNotes };
    };
    const conflict = (err: unknown) => err instanceof TRPCError && err.code === 'CONFLICT';
    // An older app doesn't say what was edited. It can fill in a plan, and
    // send it twice, but not replace one.
    await caller.shows.setPlan({ showId, ...was });
    await caller.shows.setPlan({ showId, ...was });
    await caller.shows.setPlan({ showId, ...newer, was });
    for (const late of [{ ...was, entryNotes: 'Bring photo ID' }, { ...newer, entrance: null }]) {
      await assert.rejects(() => caller.shows.setPlan({ showId, forDate: '2099-07-05', ...late }), conflict);
      assert.deepEqual(await stored(), newer);
    }

    // The whole old form with one field edited, and one cleared on purpose.
    const note = { showId, forDate: '2099-07-05', ...was, entryNotes: 'Bring photo ID', ends: null, was };
    await caller.shows.setPlan(note);
    const merged = { ...newer, entryNotes: 'Bring photo ID', ends: null };
    assert.deepEqual(await stored(), merged);
    // Sent again because its answer got lost.
    await caller.shows.setPlan(note);
    assert.deepEqual(await stored(), merged);

    // The same field on both sides: nothing of it is stored, the note included.
    await assert.rejects(() => caller.shows.setPlan({ showId, ...was, entrance: 'East gate', entryNotes: 'x', was }), conflict);
    assert.deepEqual(await stored(), merged);
    await caller.shows.setPlan({ showId, ...merged, entrance: 'East gate', was: merged });
    assert.equal((await stored()).entrance, 'East gate');

    // Fine on its own, but not with the start somebody else saved.
    await caller.shows.setPlan({ showId, ...merged, start: '19:00', was: merged });
    await assert.rejects(
      () => caller.shows.setPlan({ showId, ...merged, doors: '19:30', was: merged }),
      (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );

    // Moved: the old times count as none, and a late note for the old date changes only that.
    await db.update(shows).set({ date: '2099-08-05' }).where(eq(shows.id, showId));
    await caller.shows.setPlan({ showId, forDate: '2099-08-05', start: '19:00', doors: '18:00', ends: null, entrance: 'East gate', entryNotes: null, was: { start: '19:00', doors: null, ends: null, entrance: 'East gate', entryNotes: 'Bring photo ID' } });
    await caller.shows.setPlan({ showId, forDate: '2099-07-05', ...was, entryNotes: 'Late', was: { ...was, entryNotes: null } });
    // Times typed for the day it has left are turned down, not dropped.
    await assert.rejects(() => caller.shows.setPlan({ showId, forDate: '2099-07-05', ...was, doors: '17:00', was }), conflict);
    assert.deepEqual(await stored(), { start: '19:00', doors: '18:00', ends: null, entrance: 'East gate', entryNotes: 'Late' });
  });

  it('a start typed in a plan counts as typed, and saving it unchanged leaves a ticket\'s own alone', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'plantyped');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'ticketed', kind: 'concert', date: '2099-07-04' });
    const refs = async () => (await db.query.shows.findFirst({ where: eq(shows.id, showId) }))?.sourceRefs as Record<string, unknown> | null;
    const empty = { doors: null, ends: null, entrance: null, entryNotes: null };
    await caller.shows.setPlan({ showId, ...empty, start: '20:00' });
    assert.equal((await refs())?.startTimeTyped, true);
    await caller.shows.setPlan({ showId, ...empty, start: null, was: { start: '20:00' } });
    assert.deepEqual(await refs(), {});

    await db.update(shows).set({ sourceRefs: { startTime: '19:30' } }).where(eq(shows.id, showId));
    // No plan yet, but an older app's old start still doesn't replace this one.
    await db.delete(showPlans).where(eq(showPlans.showId, showId));
    await assert.rejects(
      () => caller.shows.setPlan({ showId, ...empty, doors: '18:30', start: '19:00' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'CONFLICT',
    );
    assert.deepEqual(await refs(), { startTime: '19:30' });
    await caller.shows.setPlan({ showId, ...empty, doors: '18:30', start: '19:30', was: { start: '19:30', doors: null } });
    assert.deepEqual(await refs(), { startTime: '19:30' });
  });

  it('setAttendance: a missed or sold show is kept and left out of what was seen', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'attend');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'past', kind: 'concert', date: '2024-05-02' });
    const seenHere = async () => (await caller.venues.list()).find((v) => v.id === VENUE)!.pastShowsCount;
    const before = await seenHere();
    const savedHere = (await caller.venues.detail({ venueId: VENUE })).userShowCount;
    const missed = await caller.shows.setAttendance({ showId, attendance: 'missed' });
    assert.deepEqual([missed.state, missed.attendance], ['past', 'missed']);
    assert.equal(await seenHere(), before - 1);
    const venue = await caller.venues.detail({ venueId: VENUE });
    assert.deepEqual([venue.userShowCount, venue.hasShows], [savedHere - 1, true]);
    assert.equal((await caller.shows.listSlim()).find((s) => s.id === showId)?.attendance, 'missed');

    await assert.rejects(
      () => callerFor(OTHER_USER).shows.setAttendance({ showId, attendance: 'sold' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
    await caller.shows.setAttendance({ showId, attendance: 'attended' });
    assert.equal((await caller.shows.detail({ showId })).attendance, null);
    assert.equal(await seenHere(), before);

    // Undoing "I went" starts again.
    await caller.shows.setAttendance({ showId, attendance: 'sold' });
    await caller.shows.updateState({ showId, newState: 'ticketed' });
    assert.equal((await caller.shows.detail({ showId })).attendance, null);
  });

  it('setAttendance waits until a show has begun, and never takes one only watched', async () => {
    const caller = callerFor(USER);
    for (const [slug, state, date] of [['attahead', 'ticketed', '2099-07-09'], ['attwatch', 'watching', '2024-05-03']] as const) {
      const showId = fakeUuid(PREFIX, slug);
      await createTestShow({ id: showId, userId: USER, venueId: VENUE, state, kind: 'concert', date });
      await assert.rejects(
        () => caller.shows.setAttendance({ showId, attendance: 'missed' }),
        (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
      );
      assert.equal((await caller.shows.detail({ showId })).state, state);
    }
  });

  it('a postponed show waits for its new date, and its old one is no show they saw', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'attpostponed');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'ticketed', kind: 'concert', date: '2024-05-05' });
    await db.insert(showSchedules).values({ showId, forDate: '2024-05-05', status: 'postponed' });
    const counts = async () => {
      const venue = (await caller.venues.list()).find((v) => v.id === VENUE)!;
      return [venue.pastShowsCount, venue.futureShowsCount];
    };
    const [past, future] = await counts();
    const artist = fakeUuid(PREFIX, 'attpostponedact');
    await db.insert(performers).values({ id: artist, name: `${PREFIX} Waiting` });
    await db.insert(showPerformers).values({ showId, performerId: artist, role: 'headliner', sortOrder: 0 });
    process.env.SCHEDULE_CHANGES = 'on';
    try {
      for (const mark of [
        () => caller.shows.setAttendance({ showId, attendance: 'missed' }),
        () => caller.shows.updateState({ showId, newState: 'past' }),
      ]) {
        await assert.rejects(mark, (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST');
      }
      const detail = await caller.shows.detail({ showId });
      assert.deepEqual([detail.state, detail.date], ['ticketed', '2024-05-05']);
      assert.deepEqual(await counts(), [past! - 1, future! + 1]);
      const seen = (await caller.performers.list()).find((p) => p.id === artist)!;
      assert.deepEqual([seen.pastShowsCount, seen.futureShowsCount, seen.nextShow], [0, 1, null]);
      for (const rows of [
        await caller.shows.list({}),
        await caller.shows.listSlim(),
        await caller.shows.listForMap(),
        await caller.venues.userShows({ venueId: VENUE }),
      ]) {
        assert.equal(rows.find((s) => s.id === showId)!.date, null);
        assert.ok(rows.some((s) => s.date !== null));
      }
    } finally {
      delete process.env.SCHEDULE_CHANGES;
    }
  });

  it('addMemory adds below the note, once, and two at the same time both stay', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'memory');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'past', kind: 'concert', date: '2024-05-04' });
    await caller.shows.setNotes({ showId, notes: 'Meet Maya by the fountain.' });
    const first = { showId, id: crypto.randomUUID(), text: ' Best encore. ' };
    await caller.shows.addMemory(first);
    const then = await caller.shows.addMemory({ showId, id: crypto.randomUUID(), text: 'Rained after.' });
    assert.equal(then.notes, 'Meet Maya by the fountain.\n\nBest encore.\n\nRained after.');
    assert.deepEqual(await caller.shows.addMemory(first), then);

    await Promise.all(['From the phone', 'From the laptop'].map((text) => caller.shows.addMemory({ showId, id: crypto.randomUUID(), text })));
    const notes = (await caller.shows.detail({ showId })).notes ?? '';
    assert.match(notes, /^Meet Maya[^]*Best encore\.[^]*/);
    assert.ok(notes.includes('From the phone') && notes.includes('From the laptop'));

    await assert.rejects(
      () => caller.shows.addMemory({ showId, id: crypto.randomUUID(), text: 'x'.repeat(4990) }),
      (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );
    await assert.rejects(
      () => callerFor(OTHER_USER).shows.addMemory({ showId, id: crypto.randomUUID(), text: 'Not yours' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
    assert.equal((await caller.shows.detail({ showId })).notes, notes);
  });

  it('updateState clears a seat or price sent as null, and keeps one left out', async () => {
    const caller = callerFor(USER);
    const showId = fakeUuid(PREFIX, 'clearseat');
    await createTestShow({ id: showId, userId: USER, venueId: VENUE, state: 'ticketed', kind: 'concert', date: '2099-07-03' });
    await caller.shows.updateState({ showId, newState: 'ticketed', seat: 'C4', pricePaid: '80' });
    const kept = await caller.shows.updateState({ showId, newState: 'ticketed', seat: null });
    assert.equal(kept.seat, null);
    assert.equal(Number(kept.pricePaid), 80);
  });

  it('updateState rejects unknown showId', async () => {
    await assert.rejects(
      () => callerFor(USER).shows.updateState({
        showId: '00000000-0000-0000-0000-000000000000',
        newState: 'past',
      }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('updateState allows watching → ticketed without a seat', async () => {
    const noSeatShow = fakeUuid(PREFIX, 'watching-noseat');
    await createTestShow({
      id: noSeatShow,
      userId: USER,
      venueId: VENUE,
      state: 'watching',
      date: '2099-09-09',
    });
    // No seat — should still succeed (state-only flip).
    const flipped = await callerFor(USER).shows.updateState({
      showId: noSeatShow,
      newState: 'ticketed',
    });
    assert.equal(flipped.state, 'ticketed');
    assert.equal(flipped.seat, null);

    // Optional seat / price / count are still applied when present.
    const withSeat = fakeUuid(PREFIX, 'watching-withseat');
    await createTestShow({
      id: withSeat,
      userId: USER,
      venueId: VENUE,
      state: 'watching',
      date: '2024-09-09',
    });
    const updated = await callerFor(USER).shows.updateState({
      showId: withSeat,
      newState: 'ticketed',
      seat: 'A1',
      pricePaid: '12.00',
      ticketCount: 2,
    });
    assert.equal(updated.state, 'ticketed');
    assert.equal(updated.seat, 'A1');
    assert.equal(updated.ticketCount, 2);

    // ticketed -> past (legitimate transition).
    const past = await callerFor(USER).shows.updateState({
      showId: withSeat,
      newState: 'past',
    });
    assert.equal(past.state, 'past');

    // past -> ticketed (Undo) keeps the seat and price.
    const undone = await callerFor(USER).shows.updateState({
      showId: withSeat,
      newState: 'ticketed',
    });
    assert.equal(undone.state, 'ticketed');
    assert.equal(undone.seat, 'A1');
    assert.equal(undone.ticketCount, 2);
  });

  it('addPerformer + removePerformer + setSetlist round-trip', async () => {
    const created = await callerFor(USER).shows.create({
      kind: 'concert',
      headliner: { name: `${PREFIX} Lineup Headliner` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2022-12-01',
      ticketCount: 1,
    });
    assert.ok(created);
    const showId = created!.id;
    const headlinerId = created!.showPerformers[0].performerId;

    // Adding a support performer.
    const added = await callerFor(USER).shows.addPerformer({
      showId,
      name: `${PREFIX} Inline Support`,
      role: 'support',
    });
    assert.ok(added.performerId);

    let detail = await callerFor(USER).shows.detail({ showId });
    const supportRow = detail.showPerformers.find(
      (sp) => sp.performerId === added.performerId,
    );
    assert.ok(supportRow);
    assert.equal(supportRow!.role, 'support');

    // Setting a setlist for the headliner — main set + an encore section.
    await callerFor(USER).shows.setSetlist({
      showId,
      performerId: headlinerId,
      setlist: {
        sections: [
          {
            kind: 'set',
            songs: [
              { title: 'Song 1' },
              { title: '  Song 2  ' },
              { title: '   ' },
            ],
          },
          {
            kind: 'encore',
            songs: [{ title: 'Encore A', note: '  crowd singalong  ' }],
          },
        ],
      },
    });
    detail = await callerFor(USER).shows.detail({ showId });
    assert.deepEqual(detail.setlists, {
      [headlinerId]: {
        sections: [
          {
            kind: 'set',
            songs: [{ title: 'Song 1' }, { title: 'Song 2' }],
          },
          {
            kind: 'encore',
            songs: [{ title: 'Encore A', note: 'crowd singalong' }],
          },
        ],
      },
    });

    // setSetlist with empty sections removes only that performer's entry.
    await callerFor(USER).shows.setSetlist({
      showId,
      performerId: added.performerId,
      setlist: {
        sections: [{ kind: 'set', songs: [{ title: 'Opener' }] }],
      },
    });
    await callerFor(USER).shows.setSetlist({
      showId,
      performerId: headlinerId,
      setlist: { sections: [] },
    });
    detail = await callerFor(USER).shows.detail({ showId });
    assert.deepEqual(detail.setlists, {
      [added.performerId]: {
        sections: [{ kind: 'set', songs: [{ title: 'Opener' }] }],
      },
    });

    // Removing a performer also clears their setlist.
    await callerFor(USER).shows.removePerformer({
      showId,
      performerId: added.performerId,
      role: 'support',
    });
    detail = await callerFor(USER).shows.detail({ showId });
    assert.equal(
      detail.showPerformers.find((sp) => sp.performerId === added.performerId),
      undefined,
    );
    assert.equal(detail.setlists, null);
  });

  it('setSetlist rejects performers not on the show', async () => {
    const created = await callerFor(USER).shows.create({
      kind: 'concert',
      headliner: { name: `${PREFIX} Solo Headliner` },
      venue: { name: `${PREFIX} Venue`, city: 'NYC' },
      date: '2022-12-02',
      ticketCount: 1,
    });
    const showId = created!.id;
    const strangerId = fakeUuid(PREFIX, 'stranger');
    await db
      .insert(performers)
      .values({ id: strangerId, name: `${PREFIX} Stranger` })
      .onConflictDoNothing();

    await assert.rejects(
      () =>
        callerFor(USER).shows.setSetlist({
          showId,
          performerId: strangerId,
          setlist: {
            sections: [{ kind: 'set', songs: [{ title: 'oops' }] }],
          },
        }),
      (err: unknown) =>
        err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );
  });

  it('addPerformer / removePerformer / setSetlist reject unknown showId', async () => {
    const fakeShow = '00000000-0000-0000-0000-000000000000';
    await assert.rejects(
      () =>
        callerFor(USER).shows.addPerformer({
          showId: fakeShow,
          name: 'Nobody',
          role: 'support',
        }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
    await assert.rejects(
      () =>
        callerFor(USER).shows.removePerformer({
          showId: fakeShow,
          performerId: fakeShow,
          role: 'support',
        }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
    await assert.rejects(
      () =>
        callerFor(USER).shows.setSetlist({
          showId: fakeShow,
          performerId: fakeShow,
          setlist: { sections: [] },
        }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('delete removes the show', async () => {
    const result = await callerFor(USER).shows.delete({ showId: SHOW_TO_DELETE });
    assert.deepEqual(result, { success: true });
    const [row] = await db.select().from(shows).where(eq(shows.id, SHOW_TO_DELETE));
    assert.equal(row, undefined);
  });

  it('delete rejects unknown showId', async () => {
    await assert.rejects(
      () => callerFor(USER).shows.delete({ showId: '00000000-0000-0000-0000-000000000000' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('deleteAll removes every show for the caller', async () => {
    // Make a separate user with two shows so we don't kill the other tests' fixtures.
    const isolatedUser = `${PREFIX}-iso`;
    const isolatedVenue = fakeUuid(PREFIX, 'isovenue');
    await createTestUser(isolatedUser);
    await createTestVenue({ id: isolatedVenue, name: 'Iso Venue', city: 'X' });
    const s1 = fakeUuid(PREFIX, 'iso1');
    const s2 = fakeUuid(PREFIX, 'iso2');
    await createTestShow({ id: s1, userId: isolatedUser, venueId: isolatedVenue });
    await createTestShow({ id: s2, userId: isolatedUser, venueId: isolatedVenue });
    const result = await callerFor(isolatedUser).shows.deleteAll();
    assert.ok(result.deleted >= 2);
    const remaining = await callerFor(isolatedUser).shows.list({});
    assert.equal(remaining.length, 0);
  });
});
