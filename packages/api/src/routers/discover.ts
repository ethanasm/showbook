import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { eq, gt, ne, and, inArray, asc, sql, or, arrayOverlaps, getTableColumns } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { requestToday, router, protectedProcedure } from '../trpc';
import { enforceRateLimit } from '../rate-limit';
import { assertUnderShowCap } from '../show-cap';
import {
  db,
  announcements,
  showAnnouncementLinks,
  shows,
  mediaAssets,
  showPerformers,
  userVenueFollows,
  userPerformerFollows,
  userRegions,
  venues,
  performers,
  userDigestEntries,
  showNotices,
  listedProductions,
} from '@showbook/db';
import { DISCOVER_FEED_LIMIT, isNonWatchableKind, KIND_LABELS, regionBbox } from '@showbook/shared';
import { matchOrCreatePerformer } from '../performer-matcher';
import { showAlertsOn } from '../show-alerts';
import { offPresenterPin } from '../show-clock';
import { activeFollowIds } from '../active-follows';
import { leavePerformance } from '../schedule/leave';
import { applyNestedVenueNameOverrides } from '../venue-names';
import { LISTING_PREFIX, listedChoices, withFeedFacts, withListings } from '../venue-listings';
import {
  enqueueIngestVenue,
  enqueueIngestPerformer,
  isRegionIngestPending,
  getPendingIngests,
} from '../job-queue';
import { searchAttractions, selectBestImage } from '../ticketmaster';

/**
 * The two region feeds are the heaviest reads in the app: about 200-400 ms
 * and up to 5 MB each for a dense metro. Bounded on their own, well under the
 * blanket per-user request ceiling in trpc.ts.
 */
const REGION_FEED_RATE_LIMIT = { max: 30, windowMs: 60_000 };

/**
 * What a feed row carries. Whole rows made this the slowest response in
 * the app: server-only columns, and three Dates per row that superjson then
 * has to annotate one by one, across up to 2,500 rows a region.
 *
 * The Region filter needs the venue's latitude and longitude. The web casts
 * this feed to a type where they are optional, so typecheck won't notice if
 * they go.
 */
function feedColumns() {
  const {
    sourceEventId: _sourceEventId,
    extraSourceEventIds: _extraSourceEventIds,
    discoveredAt: _discoveredAt,
    source: _source,
    ...announcement
  } = getTableColumns(announcements);
  return {
    announcement,
    venue: {
      id: venues.id,
      name: venues.name,
      city: venues.city,
      stateRegion: venues.stateRegion,
      country: venues.country,
      latitude: venues.latitude,
      longitude: venues.longitude,
      timeZone: venues.timeZone,
    },
  };
}

// ---------------------------------------------------------------------------
// Cursor-based pagination, composite (showDate, id) to match ORDER BY.
// Cursor format: "YYYY-MM-DD|<uuid>".
// ---------------------------------------------------------------------------

const paginationInput = z.object({
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(DISCOVER_FEED_LIMIT).optional().default(20),
});

export function decodeCursor(cursor?: string): { showDate: string; id: string } | null {
  if (!cursor) return null;
  const parts = cursor.split('|');
  if (parts.length !== 2) return null;
  const [showDate, id] = parts;
  if (!showDate || !id) return null;
  return { showDate, id };
}

export function encodeCursor(showDate: string, id: string): string {
  return `${showDate}|${id}`;
}

/**
 * The date a row sorts (and paginates) by in the feeds.
 *
 * A multi-night run's `showDate` is its FIRST night, which
 * `stillUpcoming()` deliberately allows into the past while the run is
 * in progress. Ordering by raw `showDate` therefore pins every ongoing
 * run above today's events, dated weeks or months back, for the length
 * of its engagement — which reads as "past shows never pruned" at the
 * top of Discover. Clamping to today makes an in-progress run
 * sort with today's events; future rows are unaffected
 * (GREATEST(future, today) = future).
 *
 * Cursors are emitted from this same expression *selected as a column*,
 * never recomputed in JS. `today` is the visitor's own day (see
 * `requestToday`), not CURRENT_DATE, which is already tomorrow on a US
 * evening. Known, accepted limits (feeds are consumed as
 * a single `limit: DISCOVER_FEED_LIMIT` page by both clients today, so cursors are
 * emitted but effectively never followed):
 *  - a pagination session that straddles midnight can re-serve rows
 *    from the clamped block (duplicates, never skips), because
 *    today advances between pages;
 *  - GREATEST(..., today) is unindexable, so the ORDER BY sorts without an index — fine at this
 *    table's scale (~2.5k rows); revisit as a UNION ALL of the
 *    in-progress and future halves if it ever shows up in EXPLAIN.
 *
 * A function (not a module-level constant) for the same reason as
 * `stillUpcoming()`: unit suites that `mock.module('@showbook/db')`
 * import this file with `announcements` undefined, so column access
 * must stay lazy.
 */
function effectiveShowDateSql(today: string): SQL<string> {
  return sql<string>`GREATEST(${announcements.showDate}, ${today}::date)`;
}

// In-memory per-user rate limit for refreshNow. Resets on server restart,
// which is fine — the worst case is a few extra TM API calls.
const REFRESH_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour
const refreshTimestamps = new Map<string, number>();

function cursorCondition(cursor: { showDate: string; id: string }, today: string) {
  // (effectiveShowDate, id) > (cursor.showDate, cursor.id) under
  // ORDER BY ASC, ASC. Cursors are emitted in the same clamped space
  // (`effectiveShowDate`), so the comparison is consistent.
  return or(
    sql`${effectiveShowDateSql(today)} > ${cursor.showDate}`,
    and(
      sql`${effectiveShowDateSql(today)} = ${cursor.showDate}`,
      sql`${announcements.id} > ${cursor.id}`,
    ),
  )!;
}

/**
 * An announcement is still worth showing while *any* of its performances is
 * yet to happen.
 *
 * `showDate` is the run's FIRST night, so filtering on it alone drops an
 * in-progress multi-night run the day after it opens: a 90-night Hamilton run
 * appeared on night 1 and vanished on night 2 with 88 performances still to
 * come. `runEndDate` is the last night (equal to `showDate` for single-night
 * announcements), so OR-ing the two keeps in-progress runs visible while still
 * hiding genuinely finished ones.
 *
 * `runEndDate` is nullable. For those rows the second clause evaluates to NULL,
 * and `FALSE OR NULL` is NULL — filtered out — so single-night behaviour is
 * unchanged.
 *
 * The digest feed already did this (with the same rationale in a comment); the
 * followed-venues / artists / regions / near-you feeds did not. Sharing one
 * predicate keeps them from drifting apart again.
 */
function stillUpcoming(today: string): SQL {
  return or(
    sql`${announcements.showDate} >= ${today}::date`,
    sql`${announcements.runEndDate} >= ${today}::date`,
  )!;
}

// ---------------------------------------------------------------------------
// Discover Router
// ---------------------------------------------------------------------------

/**
 * The user's show linked to an announcement, if any (the row `watchlist`
 * would otherwise create). Takes the db or an open transaction.
 */
async function findLinkedShow(
  q: Pick<typeof db, 'select'>,
  userId: string,
  announcementId: string,
): Promise<typeof shows.$inferSelect | null> {
  const [row] = await q
    .select({ show: shows })
    .from(showAnnouncementLinks)
    .innerJoin(shows, eq(showAnnouncementLinks.showId, shows.id))
    .where(
      and(
        eq(showAnnouncementLinks.announcementId, announcementId),
        eq(shows.userId, userId),
      ),
    )
    .limit(1);
  return row?.show ?? null;
}

/** Moves a show the user is still only watching to a performance, or leaves its date open. */
async function choosePerformance(
  q: Pick<typeof db, 'update'>,
  show: typeof shows.$inferSelect,
  chosen: { id: string; localDate: string } | null,
): Promise<typeof shows.$inferSelect> {
  if (show.date === (chosen?.localDate ?? null) && show.performanceId === (chosen?.id ?? null)) return show;
  const [moved] = await q
    .update(shows)
    .set({ date: chosen?.localDate ?? null, performanceId: chosen?.id ?? null, updatedAt: new Date() })
    .where(and(eq(shows.id, show.id), eq(shows.state, 'watching')))
    .returning();
  // They got tickets in the meantime, so it is no longer ours to move.
  if (!moved) return show;
  await leavePerformance(q, show.id);
  return { ...moved, ticketStatus: moved.ticketStatus === 'cancelled' ? null : moved.ticketStatus };
}

export const discoverRouter = router({
  /**
   * Feed of announcements at venues the user follows.
   * Ordered by showDate ascending, cursor-paginated by announcement ID.
   */
  followedFeed: protectedProcedure
    .input(paginationInput)
    .query(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      const today = requestToday(ctx);
      const { cursor, limit } = input;

      // Get all venue IDs the user follows
      const venueIds = await activeFollowIds(db, userId, 'venues');

      if (venueIds.length === 0) {
        return { items: [], nextCursor: undefined };
      }

      // Build conditions
      const conditions: SQL[] = [
        inArray(announcements.venueId, venueIds),
        stillUpcoming(today),
      ];
      const decoded = decodeCursor(cursor);
      if (decoded) {
        conditions.push(cursorCondition(decoded, today));
      }

      const rows = await db
        .select({
          ...feedColumns(),
          headlinerImageUrl: performers.imageUrl,
          effectiveShowDate: effectiveShowDateSql(today),
        })
        .from(announcements)
        .innerJoin(venues, eq(announcements.venueId, venues.id))
        .leftJoin(performers, eq(announcements.headlinerPerformerId, performers.id))
        .where(and(...conditions))
        .orderBy(asc(effectiveShowDateSql(today)), asc(announcements.id))
        .limit(limit + 1);

      let nextCursor: string | undefined;
      if (rows.length > limit) {
        // The (limit+1)-th row only proves a next page exists. The cursor
        // must point at the last row we actually emit — the condition is
        // strictly-greater, so a cursor at the peeked row would skip it.
        rows.pop();
        const last = rows[rows.length - 1]!;
        nextCursor = encodeCursor(last.effectiveShowDate, last.announcement.id);
      }

      const items = rows.map((r) => ({
        ...r.announcement,
        ticketUrl: r.announcement.ticketUrl,
        headlinerImageUrl: r.headlinerImageUrl ?? null,
        venue: r.venue,
      }));

      return {
        // Resolve the user's per-venue name aliases so a renamed venue
        // reads consistently across the feed rows and the Discover pills.
        items: await withFeedFacts(db, await applyNestedVenueNameOverrides(db, userId, items, (it) => it.venue)),
        nextCursor,
      };
    }),

  /** One listing as a feed row, for the page an alert leads to. Null when it is gone or over. */
  one: protectedProcedure.input(z.object({ announcementId: z.string().uuid() })).query(async ({ input, ctx }) => {
    const rows = await db
      .select({ ...feedColumns(), headlinerImageUrl: performers.imageUrl })
      .from(announcements)
      .innerJoin(venues, eq(announcements.venueId, venues.id))
      .leftJoin(performers, eq(announcements.headlinerPerformerId, performers.id))
      .where(and(eq(announcements.id, input.announcementId), stillUpcoming(requestToday(ctx))));
    const items = rows.map((r) => ({ ...r.announcement, headlinerImageUrl: r.headlinerImageUrl, venue: r.venue }));
    const [item] = await withFeedFacts(db, await applyNestedVenueNameOverrides(db, ctx.session.user.id, items, (it) => it.venue));
    return item ?? null;
  }),

  /**
   * The user's daily-digest snapshot, behind Discover's "New" filter.
   *
   * Reads the per-user `user_digest_entries` rows (written by the daily digest
   * job, replace-on-write) joined to the live announcement / venue / performer
   * rows, ordered by the stored bucket `position` (venue > artist > region,
   * then date). The inner join on announcements means a pruned announcement
   * silently drops out. Shape is a superset of `followedFeed` items (so the UI
   * reuses the same `AnnouncementRow`) plus `reason` + `onSaleSoon` for the
   * section headers / on-sale badge. No pagination — the snapshot is already
   * capped at 50 rows by the job.
   */
  digestFeed: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const today = requestToday(ctx);
    // The photo credit is only for the venue page (`venues.detail`).
    const { photoCredit: _, ...venue } = getTableColumns(venues);

    // What they were told about since yesterday: an added night isn't a new
    // listing, so the morning's list may not have it.
    const told = showAlertsOn()
      ? await db
          .select({ id: showNotices.announcementId, reasons: showNotices.reasons })
          .from(showNotices)
          .where(and(eq(showNotices.userId, userId), gt(showNotices.createdAt, new Date(Date.now() - 36 * 3_600_000))))
      : [];
    const listed = await db
      .select({
        announcement: announcements,
        venue,
        headlinerImageUrl: performers.imageUrl,
        reason: userDigestEntries.reason,
        onSaleSoon: userDigestEntries.onSaleSoon,
      })
      .from(userDigestEntries)
      .innerJoin(
        announcements,
        eq(userDigestEntries.announcementId, announcements.id),
      )
      .innerJoin(venues, eq(announcements.venueId, venues.id))
      .leftJoin(
        performers,
        eq(announcements.headlinerPerformerId, performers.id),
      )
      .where(
        and(
          eq(userDigestEntries.userId, userId),
          // Keep active multi-night runs whose first night has passed but
          // whose run is still ongoing; otherwise hide shows that turned past
          // between digest runs.
          stillUpcoming(today),
        ),
      )
      .orderBy(asc(userDigestEntries.position));
    const missing = told.flatMap(({ id }) => (id && !listed.some((row) => row.announcement.id === id) ? [id] : []));
    const added = missing.length === 0 ? [] : await db
      .select({ announcement: announcements, venue, headlinerImageUrl: performers.imageUrl })
      .from(announcements)
      .innerJoin(venues, eq(announcements.venueId, venues.id))
      .leftJoin(performers, eq(announcements.headlinerPerformerId, performers.id))
      .where(and(inArray(announcements.id, missing), stillUpcoming(today)))
      .orderBy(asc(announcements.showDate));
    const rows = [
      ...added.map((row) => ({
        ...row,
        reason: told.some(({ id, reasons }) => id === row.announcement.id && reasons.includes('venue')) ? 'venue' as const : 'artist' as const,
        onSaleSoon: false,
      })),
      ...listed,
    ];

    const items = rows.map((r) => ({
      ...r.announcement,
      ticketUrl: r.announcement.ticketUrl,
      headlinerImageUrl: r.headlinerImageUrl ?? null,
      venue: r.venue,
      reason: r.reason,
      onSaleSoon: r.onSaleSoon,
    }));

    return {
      items: await withFeedFacts(
        db,
        await applyNestedVenueNameOverrides(db, userId, items, (it) => it.venue),
      ),
      // Structural parity with the cursor-paginated feeds so the mobile
      // `FollowedFeed`-derived types accept this shape.
      nextCursor: undefined as string | undefined,
    };
  }),

  /**
   * Feed of announcements headlined by performers the user follows.
   * Mirrors followedFeed shape so the UI can render it the same way.
   */
  followedArtistsFeed: protectedProcedure
    .input(paginationInput)
    .query(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      const today = requestToday(ctx);
      const { cursor, limit } = input;

      const performerIds = await activeFollowIds(db, userId, 'artists');
      if (performerIds.length === 0) {
        return { items: [], nextCursor: undefined };
      }

      // Match the followed performer as either headliner OR support.
      // The `&&` (array overlap) operator hits the GIN index on
      // support_performer_ids; the headliner branch hits the btree
      // index on headliner_performer_id. PG can OR-combine bitmaps
      // from both, so this stays cheap.
      //
      // Use drizzle's arrayOverlaps helper rather than a raw sql template:
      // interpolating a JS array into ${performerIds}::uuid[] expands as a
      // parameter tuple ($1, $2, ...) which Postgres cannot cast to uuid[]
      // (SQLSTATE 42846 "cannot cast type record to uuid[]").
      const followedMatch = or(
        inArray(announcements.headlinerPerformerId, performerIds),
        arrayOverlaps(announcements.supportPerformerIds, performerIds),
      )!;
      const conditions: SQL[] = [
        followedMatch,
        stillUpcoming(today),
      ];
      const decoded = decodeCursor(cursor);
      if (decoded) {
        conditions.push(cursorCondition(decoded, today));
      }

      const rows = await db
        .select({
          ...feedColumns(),
          headlinerImageUrl: performers.imageUrl,
          effectiveShowDate: effectiveShowDateSql(today),
        })
        .from(announcements)
        .innerJoin(venues, eq(announcements.venueId, venues.id))
        .leftJoin(performers, eq(announcements.headlinerPerformerId, performers.id))
        .where(and(...conditions))
        .orderBy(asc(effectiveShowDateSql(today)), asc(announcements.id))
        .limit(limit + 1);

      let nextCursor: string | undefined;
      if (rows.length > limit) {
        // Same peeked-row rule as followedFeed: cursor at the last
        // emitted row, not the (limit+1)-th, or that row gets skipped.
        rows.pop();
        const last = rows[rows.length - 1]!;
        nextCursor = encodeCursor(last.effectiveShowDate, last.announcement.id);
      }

      const items = rows.map((r) => ({
        ...r.announcement,
        ticketUrl: r.announcement.ticketUrl,
        headlinerImageUrl: r.headlinerImageUrl ?? null,
        venue: r.venue,
      }));

      return {
        items: await withFeedFacts(db, await applyNestedVenueNameOverrides(db, userId, items, (it) => it.venue)),
        nextCursor,
      };
    }),

  /**
   * Feed of upcoming announcements at every venue in the user's active
   * regions. Venues they follow are included: a region means every show in
   * it, and the clients dedupe against the followed-venue feed.
   *
   * Single OR'd bbox query against announcements ⨝ venues, then per-region
   * assignment in JS (smallest matching radius wins). Replaces the earlier
   * one-query-per-region implementation, which could drop announcements at
   * an overlapping bbox edge: rows fetched by a larger region's per-region
   * cap but later reassigned to a smaller region used up the larger region's
   * window without contributing to it.
   *
   * Cursors are still per-region so the client can scroll regions
   * independently. Each region gets up to perRegionLimit items in this
   * page; the (perRegionLimit+1)th row that lands in a region becomes its
   * nextCursor.
   */
  nearbyFeed: protectedProcedure
    .input(
      z.object({
        cursors: z.record(z.string(), z.string()).optional(),
        perRegionLimit: z
          .number()
          .int()
          .min(1)
          .max(2500)
          .optional()
          .default(2500),
      }),
    )
    .query(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      const today = requestToday(ctx);
      enforceRateLimit(`discover.nearbyFeed:${userId}`, REGION_FEED_RATE_LIMIT);
      const { cursors = {}, perRegionLimit } = input;

      const regions = await db
        .select()
        .from(userRegions)
        .where(
          and(eq(userRegions.userId, userId), eq(userRegions.active, true)),
        );

      if (regions.length === 0) {
        return { items: [], nextCursors: {}, hasRegions: false };
      }

      const regionBboxes = regions.map((region) => ({
        region,
        ...regionBbox(region),
      }));

      // OR every region's (bbox AND its own cursor). A row qualifies if it
      // lies in at least one region whose cursor it is past.
      const regionClauses: SQL[] = regionBboxes.map(
        ({ region, minLat, maxLat, minLng, maxLng }) => {
          const clauses: SQL[] = [
            sql`${venues.latitude} BETWEEN ${minLat} AND ${maxLat}`,
            sql`${venues.longitude} BETWEEN ${minLng} AND ${maxLng}`,
          ];
          const decoded = decodeCursor(cursors[region.id]);
          if (decoded) clauses.push(cursorCondition(decoded, today));
          return and(...clauses)!;
        },
      );

      const conditions: SQL[] = [
        stillUpcoming(today),
        or(...regionClauses)!,
      ];

      // Generous global cap (regions × perRegionLimit + 1) capped at 10000 so
      // a dense region can't starve others while still not blowing memory.
      const globalLimit = Math.min(
        regions.length * (perRegionLimit + 1),
        10000,
      );

      const rows = await db
        .select({
          ...feedColumns(),
          headlinerImageUrl: performers.imageUrl,
          effectiveShowDate: effectiveShowDateSql(today),
        })
        .from(announcements)
        .innerJoin(venues, eq(announcements.venueId, venues.id))
        .leftJoin(performers, eq(announcements.headlinerPerformerId, performers.id))
        .where(and(...conditions))
        .orderBy(asc(effectiveShowDateSql(today)), asc(announcements.id))
        .limit(globalLimit);

      function findRegionForVenue(lat: number | null, lng: number | null) {
        if (lat == null || lng == null) return null;
        let best: (typeof regionBboxes)[0] | null = null;
        for (const bbox of regionBboxes) {
          if (
            lat >= bbox.minLat &&
            lat <= bbox.maxLat &&
            lng >= bbox.minLng &&
            lng <= bbox.maxLng
          ) {
            if (!best || bbox.region.radiusMiles < best.region.radiusMiles) {
              best = bbox;
            }
          }
        }
        return best;
      }

      // Walk rows in (date, id) order, assigning each to its smallest
      // matching region. We track the last emitted row per region; if a
      // region has more rows past its cap we emit a cursor that advances
      // strictly past the last emitted row, so page N+1 picks up exactly
      // where page N stopped.
      //
      // Cursor filtering also runs in JS: a row that satisfies the OR'd
      // SQL because it falls in another region's bbox could still be
      // assigned to a region whose cursor it precedes (because it shares
      // both bboxes). We skip those here so cursor pagination is correct
      // when regions overlap.
      const perRegionCounts = new Map<string, number>();
      const lastEmitted = new Map<
        string,
        { showDate: string; id: string }
      >();
      const overflowed = new Set<string>();
      const items: Array<
        (typeof rows)[number]['announcement'] & {
          headlinerImageUrl: string | null;
          venue: (typeof rows)[number]['venue'];
          regionId: string | null;
          regionCityName: string | null;
          regionRadiusMiles: number | null;
        }
      > = [];

      // JS-side cursor comparisons run in the same clamped space as the
      // SQL ordering: each row's `effectiveShowDate` is selected from
      // the database (never recomputed here), so an in-progress run
      // (past first night) compares as "today" on both sides.
      function pastCursor(
        regionId: string,
        showDate: string,
        id: string,
      ): boolean {
        const c = decodeCursor(cursors[regionId]);
        if (!c) return true;
        if (showDate > c.showDate) return true;
        if (showDate < c.showDate) return false;
        return id > c.id;
      }

      for (const r of rows) {
        const match = findRegionForVenue(r.venue.latitude, r.venue.longitude);
        if (!match) continue;
        const effectiveDate = r.effectiveShowDate;
        if (!pastCursor(match.region.id, effectiveDate, r.announcement.id)) {
          continue;
        }
        const count = perRegionCounts.get(match.region.id) ?? 0;
        if (count >= perRegionLimit) {
          overflowed.add(match.region.id);
          continue;
        }
        perRegionCounts.set(match.region.id, count + 1);
        lastEmitted.set(match.region.id, {
          showDate: effectiveDate,
          id: r.announcement.id,
        });
        items.push({
          ...r.announcement,
          headlinerImageUrl: r.headlinerImageUrl ?? null,
          venue: r.venue,
          regionId: match.region.id,
          regionCityName: match.region.cityName,
          regionRadiusMiles: match.region.radiusMiles,
        });
      }

      const nextCursors: Record<string, string> = {};
      for (const regionId of overflowed) {
        const last = lastEmitted.get(regionId);
        if (last) nextCursors[regionId] = encodeCursor(last.showDate, last.id);
      }

      return {
        items: await withFeedFacts(db, await applyNestedVenueNameOverrides(db, userId, items, (it) => it.venue)),
        nextCursors,
        hasRegions: true,
      };
    }),

  /**
   * Every future announcement relevant to the user's Discover tabs —
   * followed venues, followed artists, and active regions — unioned into a
   * single venue-joined projection shaped exactly like `shows.listForMap`.
   *
   * Powers the "Discoverable" layer on the map so the same pin / cluster
   * rendering the personal logbook uses can plot announcements without a
   * second client code path. One OR'd query against announcements ⨝ venues:
   * each announcement row is returned at most once even when it satisfies
   * several branches (e.g. a followed venue that also sits inside a region).
   */
  mapFeed: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const today = requestToday(ctx);
    enforceRateLimit(`discover.mapFeed:${userId}`, REGION_FEED_RATE_LIMIT);

    const [venueIds, performerIds, regions] = await Promise.all([
      activeFollowIds(db, userId, 'venues'),
      activeFollowIds(db, userId, 'artists'),
      db
        .select()
        .from(userRegions)
        .where(
          and(eq(userRegions.userId, userId), eq(userRegions.active, true)),
        ),
    ]);

    // Each branch mirrors one Discover tab: followed venues, followed
    // artists (headliner OR support), and active regions (bbox match).
    const sourceClauses: SQL[] = [];
    if (venueIds.length > 0) {
      sourceClauses.push(inArray(announcements.venueId, venueIds));
    }
    if (performerIds.length > 0) {
      sourceClauses.push(
        or(
          inArray(announcements.headlinerPerformerId, performerIds),
          arrayOverlaps(announcements.supportPerformerIds, performerIds),
        )!,
      );
    }
    for (const region of regions) {
      const { minLat, maxLat, minLng, maxLng } = regionBbox(region);
      sourceClauses.push(
        and(
          sql`${venues.latitude} BETWEEN ${minLat} AND ${maxLat}`,
          sql`${venues.longitude} BETWEEN ${minLng} AND ${maxLng}`,
        )!,
      );
    }

    // No follows and no regions ⇒ the Discover tabs are empty, so is this.
    if (sourceClauses.length === 0) return [];

    const rows = await db
      // Only what the map reads: thousands of rows, and every extra column is
      // decoded and mapped one value at a time.
      .select({
        announcement: {
          id: announcements.id,
          kind: announcements.kind,
          showDate: announcements.showDate,
          productionName: announcements.productionName,
          headliner: announcements.headliner,
          headlinerPerformerId: announcements.headlinerPerformerId,
          ticketUrl: announcements.ticketUrl,
          runStartDate: announcements.runStartDate,
          runEndDate: announcements.runEndDate,
          performanceDates: announcements.performanceDates,
        },
        venue: {
          id: venues.id,
          name: venues.name,
          city: venues.city,
          stateRegion: venues.stateRegion,
          latitude: venues.latitude,
          longitude: venues.longitude,
          photoUrl: venues.photoUrl,
          googlePlaceId: venues.googlePlaceId,
        },
        room: listedProductions.room,
        roomAddress: listedProductions.roomAddress,
      })
      .from(announcements)
      .innerJoin(venues, eq(announcements.venueId, venues.id))
      // A listing's announcement has its production's id.
      .leftJoin(listedProductions, eq(listedProductions.id, announcements.id))
      .where(
        and(
          stillUpcoming(today),
          or(...sourceClauses)!,
        ),
      )
      .orderBy(asc(announcements.showDate), asc(announcements.id));

    const pins = rows.map((r) => {
      const a = r.announcement;
      // Theatre / festival announcements render the production as the
      // headliner — mirrors the `shows.listForMap` headliner resolution.
      const isProduction =
        (a.kind === 'theatre' || a.kind === 'festival') && a.productionName;
      const place = showAlertsOn() && r.room && r.roomAddress ? { name: r.room, address: r.roomAddress } : null;
      return offPresenterPin({
        id: a.id,
        kind: a.kind,
        state: 'discoverable' as const,
        date: a.showDate,
        seat: null as string | null,
        pricePaid: null as string | null,
        ticketCount: 1,
        venue: {
          id: r.venue.id,
          name: r.venue.name,
          city: r.venue.city,
          stateRegion: r.venue.stateRegion,
          latitude: r.venue.latitude,
          longitude: r.venue.longitude,
          photoUrl: r.venue.photoUrl,
          googlePlaceId: r.venue.googlePlaceId,
        },
        headlinerName: isProduction ? a.productionName : a.headliner,
        headlinerId: a.headlinerPerformerId,
        headlinerImageUrl: null as string | null,
        // Announcement-action fields beyond the listForMap shape: the
        // mobile map opens the Discover action sheet (watch / mark as
        // ticketed / buy tickets) for these rows, which needs the ticket
        // link and the multi-night-run window for the date picker.
        ticketUrl: a.ticketUrl,
        runStartDate: a.runStartDate,
        runEndDate: a.runEndDate,
        performanceDates: a.performanceDates,
      }, place);
    });
    return withListings(db, pins);
  }),

  /**
   * Returns whether a region's discover ingest job is still queued/running.
   * Used by the Near You tab to show a "Discovering shows…" indicator while
   * a just-added region is still being populated.
   */
  regionIngestStatus: protectedProcedure
    .input(z.object({ regionId: z.string().uuid() }))
    .query(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      // Only allow checking status for the user's own regions.
      const [region] = await db
        .select({ id: userRegions.id })
        .from(userRegions)
        .where(
          and(
            eq(userRegions.id, input.regionId),
            eq(userRegions.userId, userId),
          ),
        )
        .limit(1);
      if (!region) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Region not found' });
      }
      const pending = await isRegionIngestPending(input.regionId);
      return { pending };
    }),

  /**
   * Snapshot of which followed venues / performers / regions have a queued
   * or in-flight ingest job. The Discover view polls this every 2s while
   * any ingest is running to drive the loading indicators and to refresh
   * feeds the moment a job completes.
   *
   * Pending = created | retry | active (matches isRegionIngestPending).
   */
  ingestStatus: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [followedVenues, followedPerformers, regionRows] = await Promise.all([
      db
        .select({ id: userVenueFollows.venueId })
        .from(userVenueFollows)
        .where(eq(userVenueFollows.userId, userId)),
      db
        .select({ id: userPerformerFollows.performerId })
        .from(userPerformerFollows)
        .where(eq(userPerformerFollows.userId, userId)),
      db
        .select({ id: userRegions.id })
        .from(userRegions)
        .where(
          and(eq(userRegions.userId, userId), eq(userRegions.active, true)),
        ),
    ]);

    return getPendingIngests({
      venueIds: followedVenues.map((r) => r.id),
      performerIds: followedPerformers.map((r) => r.id),
      regionIds: regionRows.map((r) => r.id),
    });
  }),

  /**
   * Announcement IDs the current user is already watching. Used by the
   * Discover view to seed its local watched-state set on mount so the
   * yellow row + "Watching" button persist across navigation.
   */
  watchedAnnouncementIds: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const rows = await db
      .select({ announcementId: showAnnouncementLinks.announcementId })
      .from(showAnnouncementLinks)
      .innerJoin(shows, eq(showAnnouncementLinks.showId, shows.id))
      .where(eq(shows.userId, userId));
    return rows.map((r) => r.announcementId);
  }),

  /**
   * Announcements the user already has more than a watch on: a show with
   * tickets, or one they went to. Discover shows that status in place of
   * the Watch toggle and links to the show, because `unwatchlist` won't
   * remove it.
   */
  savedShows: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const rows = await db
      .select({
        announcementId: showAnnouncementLinks.announcementId,
        showId: shows.id,
        state: shows.state,
      })
      .from(showAnnouncementLinks)
      .innerJoin(shows, eq(showAnnouncementLinks.showId, shows.id))
      .where(and(eq(shows.userId, userId), ne(shows.state, 'watching')));
    return rows.map((r) => ({ ...r, state: r.state as 'ticketed' | 'past' }));
  }),

  /**
   * The performances of a production read from the venue's own website, to
   * choose one to save, and the one the user has chosen. Empty for any other
   * announcement. `savedDate` without `chosenId` is a show saved for a day
   * that is none of these: a performance that moved since, or only a day.
   */
  performances: protectedProcedure
    .input(z.object({ announcementId: z.string().uuid() }))
    .query(async ({ input, ctx }) => {
      const [choices, saved] = await Promise.all([
        listedChoices(db, input.announcementId),
        findLinkedShow(db, ctx.session.user.id, input.announcementId),
      ]);
      const chosen = choices.find((c) => c.id === saved?.performanceId && c.localDate === saved.date);
      return { performances: choices, chosenId: chosen?.id ?? null, savedDate: saved?.date ?? null };
    }),

  /**
   * Search Ticketmaster for attractions to follow as artists.
   */
  searchArtists: protectedProcedure
    .input(z.object({ keyword: z.string().min(1) }))
    .query(async ({ input }) => {
      try {
        const attractions = await searchAttractions(input.keyword);
        return attractions
          .filter((a) => a.id || a.externalLinks?.musicbrainz?.[0]?.id)
          .slice(0, 10)
          .map((a) => ({
            id: a.id,
            name: a.name,
            imageUrl: selectBestImage(a.images) ?? null,
            mbid: a.externalLinks?.musicbrainz?.[0]?.id ?? null,
          }));
      } catch {
        return [];
      }
    }),

  /**
   * Add an announcement to the user's watchlist by creating a show
   * with state='watching' and linking it to the announcement.
   *
   * Idempotent per user and announcement: if the user already has a show
   * linked to it, that show is returned and nothing is inserted. A double
   * tap on a slow network, or an offline outbox that queued two watches,
   * would otherwise create two watching shows (`show_announcement_links`
   * is keyed on show and announcement, so nothing else dedupes per user).
   *
   * For a multi-night non-festival run (runEndDate > runStartDate), the show
   * is created with date=NULL — the user picks a specific performance later
   * from the Shows list. Festivals are a single experience, so they keep
   * date=endpoints: date=start, endDate=end.
   *
   * With `performanceId` the show is that exact performance, and a show the
   * user is already watching moves to it. Null is "not sure yet": the date
   * stays open. Leaving it out keeps whatever was chosen before.
   */
  watchlist: protectedProcedure
    .input(
      z.object({
        announcementId: z.string().uuid(),
        // Optional: if the user explicitly picked a date when watching a
        // run, set it now instead of going through the dateless flow.
        performanceDate: z.string().optional(),
        performanceId: z.string().uuid().nullable().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;

      const [announcement] = await db
        .select()
        .from(announcements)
        .where(eq(announcements.id, input.announcementId))
        .limit(1);

      if (!announcement) {
        throw new Error('Announcement not found');
      }

      if (isNonWatchableKind(announcement.kind)) {
        // Film / unknown are surfaced on Discover but Showbook
        // doesn't (yet) model them as watchable shows.
        const label = KIND_LABELS[announcement.kind as keyof typeof KIND_LABELS] ?? announcement.kind;
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `${label} events cannot be added to your watchlist`,
        });
      }

      // Fast path for a repeat: no performer lookup, no transaction.
      const existing = await findLinkedShow(db, userId, input.announcementId);
      if (existing && (input.performanceId === undefined || existing.state !== 'watching')) return existing;

      let chosen: { id: string; localDate: string } | null = null;
      if (input.performanceId) {
        const choices = await listedChoices(db, input.announcementId);
        chosen = choices.find((c) => c.id === input.performanceId) ?? null;
        // Sent twice, and the performance has started or gone in between.
        if (!chosen && existing?.performanceId === input.performanceId) return existing;
        if (!chosen) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'That performance is no longer listed. Choose another one.',
          });
        }
      }
      if (existing) return db.transaction((tx) => choosePerformance(tx, existing, chosen));
      await assertUnderShowCap(db, userId);

      const isRun =
        announcement.runStartDate !== null &&
        announcement.runEndDate !== null &&
        announcement.runStartDate !== announcement.runEndDate;
      // One night that we know the performance of: there is nothing to ask.
      if (input.performanceId === undefined && !isRun && announcement.sourceEventId?.startsWith(LISTING_PREFIX)) {
        const choices = await listedChoices(db, input.announcementId);
        if (choices.length === 1) chosen = choices[0]!;
      }
      const isDatePickingRun = isRun && announcement.kind !== 'festival';

      const showDate: string | null = chosen
        ? chosen.localDate
        : input.performanceDate
        ? input.performanceDate
        : isDatePickingRun || input.performanceId === null
          ? null
          : announcement.runStartDate ?? announcement.showDate;

      const showEndDate =
        announcement.kind === 'festival'
          ? announcement.runEndDate ?? announcement.runStartDate ?? announcement.showDate
          : null;

      // A play or musical from a venue's own page is a production, not an
      // artist, so it gets no performer.
      const isProduction =
        announcement.kind === 'theatre' && !!announcement.sourceEventId?.startsWith(LISTING_PREFIX);
      let performerId = announcement.headlinerPerformerId;
      if (!performerId && !isProduction) {
        // matchOrCreatePerformer can hit external APIs and may take its own
        // db connection. Run it before opening the transaction to avoid
        // holding a tx open while waiting on Ticketmaster.
        const { performer } = await matchOrCreatePerformer({
          name: announcement.headliner,
        });
        performerId = performer.id;
      }

      // Atomic: show + headliner row + announcement link all-or-nothing.
      // Without this, a failure mid-flight leaves a show with no performer.
      const show = await db.transaction(async (tx) => {
        // Serialise concurrent watches of the same announcement by the same
        // user, then look again: two requests that both passed the fast path
        // must not both insert.
        const lockKey = `discover.watchlist:${userId}:${input.announcementId}`;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
        const linked = await findLinkedShow(tx, userId, input.announcementId);
        if (linked) {
          return input.performanceId === undefined ? linked : choosePerformance(tx, linked, chosen);
        }

        const [created] = await tx
          .insert(shows)
          .values({
            userId,
            kind: announcement.kind,
            state: 'watching',
            venueId: announcement.venueId,
            date: showDate,
            performanceId: chosen?.id ?? null,
            // A venue's own listing has the id of its production.
            listedProductionId: announcement.sourceEventId?.startsWith(LISTING_PREFIX) ? announcement.id : null,
            endDate: showEndDate,
            productionName:
              isRun || isProduction || announcement.kind === 'festival'
                ? announcement.productionName ?? announcement.headliner
                : null,
            ticketUrl: announcement.ticketUrl,
          })
          .returning();

        if (performerId) {
          await tx.insert(showPerformers).values({
            showId: created.id,
            performerId,
            role: 'headliner',
            sortOrder: 0,
          });
        }

        await tx.insert(showAnnouncementLinks).values({
          showId: created.id,
          announcementId: input.announcementId,
        });

        return created;
      });

      return show;
    }),

  /**
   * Set or clear the performance date on a watching show that came from a
   * multi-night run announcement.
   */
  pickDate: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        performanceDate: z.string().nullable(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      const [show] = await db
        .select({ id: shows.id, userId: shows.userId })
        .from(shows)
        .where(eq(shows.id, input.showId))
        .limit(1);
      if (!show || show.userId !== userId) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      await db
        .update(shows)
        .set({
          date: input.performanceDate,
          // A day alone doesn't say which performance, so one chosen for
          // another day no longer applies.
          performanceId: sql`case when ${shows.date} is not distinct from ${input.performanceDate}::date then ${shows.performanceId} end`,
        })
        .where(eq(shows.id, input.showId));
      return { success: true };
    }),

  /**
   * Manually refresh discover ingestion for the current user. Rate-limited
   * to once per hour per user via an in-memory map; survives a single
   * server lifetime, which is enough for v1 (a restart resets the map and
   * the worst case is a few extra TM API calls).
   */
  refreshNow: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const now = Date.now();
    const last = refreshTimestamps.get(userId) ?? 0;
    const elapsed = now - last;
    if (elapsed < REFRESH_COOLDOWN_MS) {
      const minutes = Math.ceil((REFRESH_COOLDOWN_MS - elapsed) / 60000);
      throw new TRPCError({
        code: 'TOO_MANY_REQUESTS',
        message: `You just refreshed — try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      });
    }
    refreshTimestamps.set(userId, now);

    // Enqueue a targeted ingest for every venue and performer the user
    // follows. The weekly cron is the same logic at the cluster level;
    // this just runs it for one user on demand. Await all sends so the
    // jobs are visible to ingestStatus before this mutation resolves —
    // the client invalidates ingestStatus on success and needs the jobs
    // to be queryable for the loading indicator to light up immediately.
    //
    // The jobs run as this user, so their Ticketmaster calls come out of the
    // user's daily share. A target that already had an ingest today is
    // skipped (job-queue.ts dedupes per target per UTC day), so only the
    // jobs actually queued are reported back: the client seeds its progress
    // bar from these counts and polls these ids.
    const venueRows = (await activeFollowIds(db, userId, 'venues')).map((venueId) => ({ venueId }));
    const performerRows = (await activeFollowIds(db, userId, 'artists')).map((performerId) => ({ performerId }));

    const [venueJobs, performerJobs] = await Promise.all([
      Promise.all(
        venueRows.map((row) => enqueueIngestVenue(row.venueId, { userId })),
      ),
      Promise.all(
        performerRows.map((row) =>
          enqueueIngestPerformer(row.performerId, { userId }),
        ),
      ),
    ]);
    const venueIds = venueRows
      .filter((_, i) => venueJobs[i] !== null)
      .map((r) => r.venueId);
    const performerIds = performerRows
      .filter((_, i) => performerJobs[i] !== null)
      .map((r) => r.performerId);

    return {
      enqueuedVenues: venueIds.length,
      enqueuedPerformers: performerIds.length,
      venueIds,
      performerIds,
    };
  }),

  /**
   * Remove an announcement from the user's watchlist by deleting
   * the linked show and the link itself.
   *
   * Only a show that is still `watching` is deleted. One the user has since
   * bought tickets for, or been to, holds their seat, notes and photos, so
   * it stays and the answer says so (`success: false` with its state). It
   * is an answer rather than an error because an installed phone app would
   * queue an error for retry; it refetches its watched list after this.
   * `restorable` says whether Undo may be offered: false when the show held
   * a note, a date or anything else watching it again wouldn't bring back.
   */
  unwatchlist: protectedProcedure
    .input(z.object({ announcementId: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;

      const links = await db
        .select({
          showId: showAnnouncementLinks.showId,
          state: shows.state,
          // Something of theirs that watching it again wouldn't bring back.
          // A chosen performance isn't: the client sends it with the watch.
          edited: sql<boolean>`(
            coalesce(${shows.notes}, '') <> ''
            or coalesce(${shows.seat}, '') <> ''
            or ${shows.pricePaid} is not null
            or ${shows.ticketStatus} is not null
            or ${shows.tourName} is not null
            or (${shows.performanceId} is null and ${shows.date} is not null and (
              ${shows.date} <> coalesce(${announcements.runStartDate}, ${announcements.showDate})
              or (${announcements.kind} <> 'festival' and ${announcements.runEndDate} <> ${announcements.runStartDate})
            ))
            or (select count(*) from ${showPerformers} where ${showPerformers.showId} = ${shows.id}) > 1
            or exists (select 1 from ${mediaAssets} where ${mediaAssets.showId} = ${shows.id})
          )`,
        })
        .from(showAnnouncementLinks)
        .innerJoin(shows, eq(showAnnouncementLinks.showId, shows.id))
        .innerJoin(announcements, eq(showAnnouncementLinks.announcementId, announcements.id))
        .where(
          and(
            eq(showAnnouncementLinks.announcementId, input.announcementId),
            eq(shows.userId, userId),
          ),
        );

      if (links.length === 0) {
        throw new Error('No watchlist entry found for this announcement');
      }

      // show_announcement_links and show_performers cascade on shows.id.
      // The state is checked again in the delete, so a show marked as
      // ticketed since the read above is kept.
      const deleted = await db
        .delete(shows)
        .where(
          and(
            inArray(
              shows.id,
              links.map((l) => l.showId),
            ),
            eq(shows.state, 'watching'),
          ),
        )
        .returning({ id: shows.id });
      if (deleted.length > 0) {
        return { success: true, restorable: !links.some((l) => l.state === 'watching' && l.edited) };
      }

      const kept = links.find((l) => l.state !== 'watching');
      return { success: false, restorable: false, state: kept?.state ?? 'ticketed' };
    }),
});
