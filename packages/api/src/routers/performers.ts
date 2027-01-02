import { lastShowDaySql } from '../last-show-day';
import { isPutOff, withoutOldDates } from '../schedule/put-off';
import { z } from 'zod';
import { eq, and, or, ne, sql, asc, gte, desc, max, inArray, arrayOverlaps } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { requestToday, router, protectedProcedure } from '../trpc';
import { performers, userPerformerFollows, userPerformerNames, shows, showPerformers, showAnnouncementLinks, announcements, venues, userVenueFollows, userRegions, type Database } from '@showbook/db';
import { enqueueIngestPerformer, releaseIngestDedupe } from '../job-queue';
import { computePerformerAnnouncementsToDelete } from './preferences';
import { searchAttractions, searchEvents, selectBestImage, extractMusicbrainzId, type TMEvent } from '../ticketmaster';
import { searchWikidataPeople } from '../wikidata';
import {
  normalizeLiveAttractionEvents,
  shapeStoredUpcoming,
  dedupeUpcomingAgainstUserShows,
} from '../performer-upcoming';
import { matchOrCreatePerformer } from '../performer-matcher';
import { artistPhotoCredit } from '../photo-credit';
import { applyPerformerNameOverrides, loadPerformerNameOverrides } from '../performer-names';
import { enforceRateLimit } from '../rate-limit';
import { follow } from '../active-follows';
import { assertUnderFollowCap } from '../follow-caps';
import { FOLLOW_RATE_LIMIT, UNFOLLOW_RATE_LIMIT } from '../follow-rate-limits';
import { InputMaxLength } from '@showbook/shared';
import { child } from '@showbook/observability';
import { placesOf } from '../show-clock';
import { showsCounted, wasThere } from '../was-there';

const log = child({ component: 'api.performers' });

/**
 * Upper bound on stored future announcements scanned for the upcoming rail.
 * The dedup against the user's own shows runs in memory, so this bounds the
 * cost for a pathologically prolific artist. Mirrors the venue router's cap.
 */
const UPCOMING_SCAN_CAP = 200;

/** How far ahead the live TM lookup reaches when there's no stored data. */
const UPCOMING_HORIZON_MONTHS = 12;

// TM's Discovery API rejects datetimes carrying milliseconds; strip them.
function tmISO(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * A user may only alias a performer they have a stake in: a follow, or a show
 * of theirs featuring the performer. Throws FORBIDDEN otherwise. This keeps the
 * alias table from filling with rows for arbitrary catalog ids, and matches the
 * affordance (rename is only offered on an artist the user already tracks).
 */
async function assertPerformerStake(
  db: Database,
  userId: string,
  performerId: string,
): Promise<void> {
  const [follow] = await db
    .select({ performerId: userPerformerFollows.performerId })
    .from(userPerformerFollows)
    .where(
      and(
        eq(userPerformerFollows.userId, userId),
        eq(userPerformerFollows.performerId, performerId),
      ),
    )
    .limit(1);
  if (follow) return;

  const [show] = await db
    .select({ id: shows.id })
    .from(showPerformers)
    .innerJoin(shows, eq(showPerformers.showId, shows.id))
    .where(
      and(
        eq(shows.userId, userId),
        eq(showPerformers.performerId, performerId),
      ),
    )
    .limit(1);
  if (!show) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Not authorized to rename this performer',
    });
  }
}

/**
 * The first and last time the user saw an artist, the next time they will,
 * and how many of each. Seen means marked Attended, or tickets for a day that is
 * over. A show that was only saved was never seen.
 */
function seenStats(today: string) {
  const seen = sql`case when ${wasThere()} and (${shows.state} = 'past' or (${shows.state} = 'ticketed' and ${lastShowDaySql()} < ${today} and not ${isPutOff()})) then ${shows.date} end`;
  const next = sql`case when ${shows.state} <> 'past' and ${lastShowDaySql()} >= ${today} and not ${isPutOff()} then ${shows.date} end`;
  // One waiting for its new date is still to come, like at its venue.
  const waiting = sql`case when ${shows.state} <> 'past' and ${isPutOff()} then 1 end`;
  return {
    pastShowsCount: sql<number>`count(${seen})::int`,
    futureShowsCount: sql<number>`(count(${next}) + count(${waiting}))::int`,
    firstSeen: sql<string | null>`min(${seen})::text`,
    lastSeen: sql<string | null>`max(${seen})::text`,
    nextShow: sql<string | null>`min(${next})::text`,
  };
}

export const performersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;

    // Show-derived performers (with show counts + dates).
    const showRows = await ctx.db
      .select({
        id: performers.id,
        name: performers.name,
        imageUrl: performers.imageUrl,
        musicbrainzId: performers.musicbrainzId,
        ticketmasterAttractionId: performers.ticketmasterAttractionId,
        showCount: showsCounted(),
        ...seenStats(requestToday(ctx)),
      })
      .from(showPerformers)
      .innerJoin(performers, eq(showPerformers.performerId, performers.id))
      .innerJoin(shows, eq(showPerformers.showId, shows.id))
      .where(and(eq(shows.userId, userId), ne(shows.kind, 'theatre')))
      .groupBy(performers.id, performers.name, performers.imageUrl, performers.musicbrainzId, performers.ticketmasterAttractionId)
      .orderBy(desc(max(shows.date)));

    // Followed performers, including those with zero shows. Joined to
    // performers so we can render a row for a Spotify-imported artist
    // before the user has logged any of their shows. Without this join
    // the Get Started hub's "Import artists from Spotify" door has no
    // visible destination on /artists.
    const followedRows = await ctx.db
      .select({
        id: performers.id,
        name: performers.name,
        imageUrl: performers.imageUrl,
        musicbrainzId: performers.musicbrainzId,
        ticketmasterAttractionId: performers.ticketmasterAttractionId,
      })
      .from(userPerformerFollows)
      .innerJoin(performers, eq(userPerformerFollows.performerId, performers.id))
      .where(eq(userPerformerFollows.userId, userId));

    const followedIds = new Set(followedRows.map((r) => r.id));
    const showRowsById = new Map(showRows.map((r) => [r.id, r]));

    const merged = showRows.map((r) => ({ ...r, isFollowed: followedIds.has(r.id) }));
    for (const f of followedRows) {
      if (showRowsById.has(f.id)) continue;
      merged.push({
        ...f,
        showCount: 0,
        pastShowsCount: 0,
        futureShowsCount: 0,
        lastSeen: null,
        firstSeen: null,
        nextShow: null,
        isFollowed: true,
      });
    }
    // Apply this user's per-artist name aliases over the shared catalog name.
    return applyPerformerNameOverrides(ctx.db, userId, merged);
  }),

  /**
   * Count of distinct performers across the user's non-theatre shows —
   * matches the row count returned by `list` so sidebar badges stay
   * consistent. Avoids hydrating the full performer list just for `.length`.
   */
  count: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [row] = await ctx.db
      .select({
        count: sql<number>`count(distinct ${showPerformers.performerId})::int`,
      })
      .from(showPerformers)
      .innerJoin(shows, eq(showPerformers.showId, shows.id))
      .where(and(eq(shows.userId, userId), ne(shows.kind, 'theatre')));
    return row?.count ?? 0;
  }),

  /**
   * Followed performers, mirroring venues.followed: returns the bare
   * performer rows the user follows so the Discover artist rail can show
   * a freshly-followed artist (with count=0) before its first ingest lands.
   */
  followed: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const follows = await ctx.db.query.userPerformerFollows.findMany({
      where: eq(userPerformerFollows.userId, userId),
      with: { performer: true },
    });
    return follows.map((f) => f.performer);
  }),

  search: protectedProcedure
    .input(z.object({ query: z.string().min(1).max(200) }))
    .query(async ({ ctx, input }) => {
      enforceRateLimit(`performers.search:${ctx.session.user.id}`, {
        max: 60,
        windowMs: 60_000,
      });
      return ctx.db
        .select()
        .from(performers)
        .where(sql`${performers.name} ILIKE ${'%' + input.query + '%'}`)
        .limit(20);
    }),

  /**
   * Search for external performers not yet in our local DB so users can add
   * them to a show / follow them. Returns lightweight cards; followAttraction
   * below does the actual match-or-create + follow.
   *
   * Source depends on `kind`: theatre cast mostly have no Ticketmaster page,
   * so for `kind === 'theatre'` we query Wikidata people (QID + headshot +
   * disambiguating description, plus a MusicBrainz id when the actor is also
   * a recording artist). Every other kind keeps the Ticketmaster attraction
   * search unchanged. The output shape is unified — `tmAttractionId`,
   * `wikidataQid`, and `subtitle` are all optional — so both the web and
   * mobile lineup typeaheads consume one result type.
   */
  searchExternal: protectedProcedure
    .input(
      z.object({
        query: z.string().min(1).max(200),
        kind: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      enforceRateLimit(`performers.searchExternal:${ctx.session.user.id}`, {
        max: 30,
        windowMs: 60_000,
      });
      if (input.kind === 'theatre') {
        try {
          const people = await searchWikidataPeople(input.query);
          return people.map((p) => ({
            tmAttractionId: null as string | null,
            wikidataQid: p.wikidataQid,
            name: p.name,
            imageUrl: p.imageUrl,
            musicbrainzId: p.musicbrainzId,
            subtitle: p.description,
          }));
        } catch (err) {
          log.error(
            { err, event: 'performers.search_external.failed', query: input.query, source: 'wikidata' },
            'searchExternal (wikidata) failed',
          );
          return [];
        }
      }
      try {
        const attractions = await searchAttractions(input.query);
        return attractions.slice(0, 10).map((a) => ({
          tmAttractionId: a.id as string | null,
          wikidataQid: null as string | null,
          name: a.name,
          imageUrl: selectBestImage(a.images),
          musicbrainzId: extractMusicbrainzId(a) ?? null,
          subtitle: null as string | null,
        }));
      } catch (err) {
        log.error({ err, event: 'performers.search_external.failed', query: input.query }, 'searchExternal failed');
        return [];
      }
    }),

  /**
   * Resolve a TM attraction into a local performer (creating the row if
   * needed) and follow it. Triggers on-follow ingestion as a side effect.
   */
  followAttraction: protectedProcedure
    .input(
      z.object({
        tmAttractionId: z.string().min(1),
        name: z.string().min(1),
        imageUrl: z.string().url().optional(),
        musicbrainzId: z.string().optional(),
        replacing: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      // One bucket with `follow`: both end in a follow row and an ingest job.
      enforceRateLimit(`performers.follow:${userId}`, FOLLOW_RATE_LIMIT);
      const { performer } = await matchOrCreatePerformer({
        name: input.name,
        tmAttractionId: input.tmAttractionId,
        imageUrl: input.imageUrl,
        musicbrainzId: input.musicbrainzId,
      });
      const followed = await ctx.db
        .select({ performerId: userPerformerFollows.performerId })
        .from(userPerformerFollows)
        .where(eq(userPerformerFollows.userId, userId));
      assertUnderFollowCap('artists', followed.map((f) => f.performerId), performer.id);
      await follow(ctx.db, userId, 'artists', performer.id, input.replacing);
      // Await so the ingest job is visible to discover.ingestStatus by the
      // time this mutation resolves; the client invalidates that query on
      // success to light up the "ingesting…" indicator instantly.
      await enqueueIngestPerformer(performer.id, { userId });
      return { performerId: performer.id };
    }),

  follow: protectedProcedure
    .input(z.object({ performerId: z.string().uuid(), replacing: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`performers.follow:${userId}`, FOLLOW_RATE_LIMIT);

      const followed = await ctx.db
        .select({ performerId: userPerformerFollows.performerId })
        .from(userPerformerFollows)
        .where(eq(userPerformerFollows.userId, userId));
      assertUnderFollowCap('artists', followed.map((f) => f.performerId), input.performerId);

      await follow(ctx.db, userId, 'artists', input.performerId, input.replacing);

      log.info({ event: 'performer.follow', userId, performerId: input.performerId }, 'Performer followed');

      await enqueueIngestPerformer(input.performerId, { userId });

      return { success: true, performerId: input.performerId };
    }),

  unfollow: protectedProcedure
    .input(z.object({ performerId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`performers.unfollow:${userId}`, UNFOLLOW_RATE_LIMIT);

      await ctx.db
        .delete(userPerformerFollows)
        .where(
          and(
            eq(userPerformerFollows.userId, userId),
            eq(userPerformerFollows.performerId, input.performerId),
          ),
        );

      log.info({ event: 'performer.unfollow', userId, performerId: input.performerId }, 'Performer unfollowed');

      const [stillFollowed] = await ctx.db
        .select({ userId: userPerformerFollows.userId })
        .from(userPerformerFollows)
        .where(eq(userPerformerFollows.performerId, input.performerId))
        .limit(1);

      if (!stillFollowed) {
        // The announcements go below, so a re-follow today must ingest again.
        await releaseIngestDedupe('performer', input.performerId);
        // Match the unfollowed performer as either headliner or support
        // act so we consider all announcements that referenced them.
        const candidateRows = await ctx.db
          .select({
            id: announcements.id,
            venueId: announcements.venueId,
            headlinerPerformerId: announcements.headlinerPerformerId,
            supportPerformerIds: announcements.supportPerformerIds,
            venueLat: venues.latitude,
            venueLng: venues.longitude,
          })
          .from(announcements)
          .innerJoin(venues, eq(announcements.venueId, venues.id))
          .where(
            or(
              eq(announcements.headlinerPerformerId, input.performerId),
              sql`${announcements.supportPerformerIds} @> ARRAY[${input.performerId}]::uuid[]`,
            ),
          );

        if (candidateRows.length > 0) {
          const followedVenueRows = await ctx.db
            .select({ venueId: userVenueFollows.venueId })
            .from(userVenueFollows);
          const allFollowedVenueIds = followedVenueRows.map((r) => r.venueId);

          const activeRegionRows = await ctx.db
            .select()
            .from(userRegions)
            .where(eq(userRegions.active, true));
          const allActiveRegions = activeRegionRows.map((r) => ({
            latitude: r.latitude,
            longitude: r.longitude,
            radiusMiles: r.radiusMiles,
          }));

          // Set of performers any user still follows. The compute fn
          // excludes the just-unfollowed performer and uses the rest to
          // preserve announcements where another followed artist
          // appears (headliner or support).
          const otherFollowedPerformerRows = await ctx.db
            .selectDistinct({ performerId: userPerformerFollows.performerId })
            .from(userPerformerFollows);
          const allFollowedPerformerIds = otherFollowedPerformerRows.map(
            (r) => r.performerId,
          );

          const toDelete = computePerformerAnnouncementsToDelete(
            candidateRows.map((r) => ({
              id: r.id,
              venueId: r.venueId,
              headlinerPerformerId: r.headlinerPerformerId,
              supportPerformerIds: r.supportPerformerIds,
              venueLat: r.venueLat,
              venueLng: r.venueLng,
            })),
            allActiveRegions,
            allFollowedVenueIds,
            input.performerId,
            allFollowedPerformerIds,
          );

          if (toDelete.length > 0) {
            await ctx.db
              .delete(announcements)
              .where(inArray(announcements.id, toDelete));
          }
        }
      }

      return { success: true };
    }),

  detail: protectedProcedure
    .input(z.object({ performerId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const [performer] = await ctx.db
        .select()
        .from(performers)
        .where(eq(performers.id, input.performerId))
        .limit(1);

      if (!performer) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Performer not found' });
      }

      const [followRow] = await ctx.db
        .select({ performerId: userPerformerFollows.performerId })
        .from(userPerformerFollows)
        .where(
          and(
            eq(userPerformerFollows.userId, userId),
            eq(userPerformerFollows.performerId, input.performerId),
          ),
        )
        .limit(1);

      const [stats] = await ctx.db
        .select({
          showCount: showsCounted(),
          ...seenStats(requestToday(ctx)),
        })
        .from(showPerformers)
        .innerJoin(shows, eq(showPerformers.showId, shows.id))
        .where(
          and(
            eq(showPerformers.performerId, input.performerId),
            eq(shows.userId, userId),
          ),
        );

      // Resolve this user's alias over the canonical name for the header.
      const alias = (
        await loadPerformerNameOverrides(ctx.db, userId, [performer.id])
      ).get(performer.id);

      return {
        ...performer,
        photoCredit: await artistPhotoCredit(performer.imageUrl),
        // `name` is the resolved name the UI renders; `canonicalName` is the
        // shared baseline so the UI can offer "reset to original" (mirrors
        // venues.detail).
        name: alias ?? performer.name,
        canonicalName: performer.name,
        hasCustomName: alias != null,
        customName: alias ?? null,
        isFollowed: Boolean(followRow),
        showCount: stats?.showCount ?? 0,
        firstSeen: stats?.firstSeen ?? null,
        lastSeen: stats?.lastSeen ?? null,
        nextShow: stats?.nextShow ?? null,
      };
    }),

  userShows: protectedProcedure
    .input(z.object({ performerId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const showIds = await ctx.db
        .select({ showId: showPerformers.showId })
        .from(showPerformers)
        .innerJoin(shows, eq(showPerformers.showId, shows.id))
        .where(
          and(
            eq(showPerformers.performerId, input.performerId),
            eq(shows.userId, userId),
          ),
        );

      const ids = showIds.map((r) => r.showId);
      if (ids.length === 0) return [];

      const rows = await ctx.db.query.shows.findMany({
        where: (s, { inArray }) => inArray(s.id, ids),
        orderBy: [desc(shows.date)],
        with: {
          venue: { columns: { photoCredit: false } },
          showPerformers: {
            with: { performer: true },
          },
        },
      });
      const [listed, places] = await Promise.all([withoutOldDates(ctx.db, userId, rows), placesOf(ctx.db, ids)]);
      return listed.map((s) => ({ ...s, place: places.get(s.id) ?? null }));
    }),

  /**
   * Upcoming shows for an artist, mirroring `venues.upcomingAnnouncements`.
   *
   * Sourcing (per the parity requirement):
   *   - If we already hold stored discover data for this performer — because
   *     they're followed, play a followed venue, or fall inside an active
   *     region — return those `announcements` rows. They carry real ids so
   *     the client can watch / mark-ticketed them.
   *   - Otherwise, fetch the artist's upcoming events from Ticketmaster at
   *     read time and return them WITHOUT persisting (flagged `ephemeral`).
   *     The section then renders "as if followed" for any artist.
   *
   * Both paths drop announcements that map to a show the user already owns.
   */
  upcomingAnnouncements: protectedProcedure
    .input(
      z.object({
        performerId: z.string().uuid(),
        limit: z.number().int().min(1).max(100).optional().default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const today = requestToday(ctx);

      const [performer] = await ctx.db
        .select({
          id: performers.id,
          name: performers.name,
          ticketmasterAttractionId: performers.ticketmasterAttractionId,
        })
        .from(performers)
        .where(eq(performers.id, input.performerId))
        .limit(1);

      if (!performer) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Performer not found' });
      }

      // User's shows featuring this performer + the announcements they've
      // already linked — the two dedup signals shared by both source paths.
      const userShowRows = await ctx.db
        .select({
          date: shows.date,
          endDate: shows.endDate,
          productionName: shows.productionName,
        })
        .from(shows)
        .innerJoin(showPerformers, eq(showPerformers.showId, shows.id))
        .where(
          and(
            eq(shows.userId, userId),
            eq(showPerformers.performerId, input.performerId),
          ),
        );
      const userShowsForDedup = userShowRows.map((s) => ({
        ...s,
        headlinerName: performer.name,
      }));

      const linkedRows = await ctx.db
        .select({ announcementId: showAnnouncementLinks.announcementId })
        .from(showAnnouncementLinks)
        .innerJoin(shows, eq(shows.id, showAnnouncementLinks.showId))
        .where(eq(shows.userId, userId));
      const linkedSet = new Set(linkedRows.map((r) => r.announcementId));

      // Stored discover data: this performer headlining OR supporting, future.
      const storedRows = await ctx.db
        .select({ announcement: announcements, venue: venues })
        .from(announcements)
        .innerJoin(venues, eq(announcements.venueId, venues.id))
        .where(
          and(
            or(
              eq(announcements.headlinerPerformerId, input.performerId),
              arrayOverlaps(announcements.supportPerformerIds, [
                input.performerId,
              ]),
            ),
            // A run that has opened stays until its last night.
            gte(sql`coalesce(${announcements.runEndDate}, ${announcements.showDate})`, today),
          ),
        )
        .orderBy(asc(announcements.showDate), asc(announcements.id))
        .limit(UPCOMING_SCAN_CAP);

      if (storedRows.length > 0) {
        const shaped = storedRows.map((r) =>
          shapeStoredUpcoming(r.announcement, r.venue),
        );
        const deduped = dedupeUpcomingAgainstUserShows(
          shaped,
          userShowsForDedup,
          linkedSet,
        );
        return deduped.slice(0, input.limit);
      }

      // No stored data — fall back to a live, un-persisted TM lookup so the
      // rail still populates for artists the user hasn't followed.
      if (!performer.ticketmasterAttractionId) return [];

      enforceRateLimit(`performers.upcomingExternal:${userId}`, {
        max: 30,
        windowMs: 60_000,
      });

      const horizon = new Date();
      horizon.setMonth(horizon.getMonth() + UPCOMING_HORIZON_MONTHS);

      let events: TMEvent[] = [];
      try {
        const res = await searchEvents({
          attractionId: performer.ticketmasterAttractionId,
          startDateTime: tmISO(new Date()),
          endDateTime: tmISO(horizon),
          size: 100,
        });
        events = res.events;
      } catch (err) {
        log.error(
          {
            err,
            event: 'performers.upcoming_external.failed',
            performerId: input.performerId,
          },
          'Live TM upcoming lookup failed',
        );
        return [];
      }

      const liveRows = normalizeLiveAttractionEvents(events, {
        performerId: performer.id,
        tmAttractionId: performer.ticketmasterAttractionId,
        today,
      });
      const deduped = dedupeUpcomingAgainstUserShows(
        liveRows,
        userShowsForDedup,
        linkedSet,
      );
      return deduped.slice(0, input.limit);
    }),

  rename: protectedProcedure
    .input(
      z.object({
        performerId: z.string().uuid(),
        name: z.string().min(1).max(InputMaxLength.performerName),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Renaming an artist is a per-user alias, not a global edit. A row in
      // `user_performer_names` overrides the shared `performers.name` for this
      // user only; every read path COALESCEs it (see performer-names.ts).
      // Previously this mutated the shared `performers.name`, so any user with
      // a stake (a follow or a show — trivially acquired) could rename an
      // artist for everyone else who had that performer. Mirrors venues.rename.
      await assertPerformerStake(ctx.db, userId, input.performerId);

      const trimmed = input.name.trim();
      const [row] = await ctx.db
        .insert(userPerformerNames)
        .values({ userId, performerId: input.performerId, customName: trimmed })
        .onConflictDoUpdate({
          target: [userPerformerNames.userId, userPerformerNames.performerId],
          set: { customName: trimmed, updatedAt: new Date() },
        })
        .returning();
      log.info(
        { event: 'performer.rename', userId, performerId: input.performerId },
        'Performer alias set',
      );
      // Return the performer id as `id` plus the alias so optimistic caches
      // that write `{ ...prev, name }` keep working.
      return { id: input.performerId, name: row.customName, customName: row.customName };
    }),

  /**
   * Clear a per-user performer-name override, falling back to the canonical
   * `performers.name`. Returns the canonical name so the client can repaint.
   */
  resetName: protectedProcedure
    .input(z.object({ performerId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await assertPerformerStake(ctx.db, userId, input.performerId);

      await ctx.db
        .delete(userPerformerNames)
        .where(
          and(
            eq(userPerformerNames.userId, userId),
            eq(userPerformerNames.performerId, input.performerId),
          ),
        );

      const [performer] = await ctx.db
        .select({ name: performers.name })
        .from(performers)
        .where(eq(performers.id, input.performerId))
        .limit(1);
      if (!performer) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Performer not found' });
      }
      log.info(
        { event: 'performer.rename.reset', userId, performerId: input.performerId },
        'Performer alias cleared',
      );
      return { id: input.performerId, name: performer.name, customName: null };
    }),

  delete: protectedProcedure
    .input(z.object({ performerId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Atomic: detach performer from all of the user's shows AND drop the
      // follow in one go. A partial failure would leave the user thinking
      // they unfollowed but the performer still tagged on past shows.
      await ctx.db.transaction(async (tx) => {
        const userShowIds = await tx
          .select({ id: shows.id })
          .from(shows)
          .where(eq(shows.userId, userId));

        if (userShowIds.length > 0) {
          const ids = userShowIds.map((s) => s.id);
          await tx
            .delete(showPerformers)
            .where(
              and(
                eq(showPerformers.performerId, input.performerId),
                inArray(showPerformers.showId, ids),
              ),
            );
        }

        await tx
          .delete(userPerformerFollows)
          .where(
            and(
              eq(userPerformerFollows.userId, userId),
              eq(userPerformerFollows.performerId, input.performerId),
            ),
          );
      });

      return { deleted: 1 };
    }),
});
