import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { eq, and, sql, desc, inArray } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from '../trpc';
import {
  shows,
  showPerformers,
  showPlans,
  showSchedules,
  showAnnouncementLinks,
  announcements,
  enrichmentQueue,
  venues,
  performers,
  setlistSongAppearances,
  songs,
  tourSetlists,
  type Database,
} from '@showbook/db';
import { computeSongBadges, type SongBadgesMap } from '../song-badges';
import {
  resolveListForMapHeadliners,
  showsWithRelationsShape,
} from '../queries/show-queries';
import { applyNestedVenueNameOverrides } from '../venue-names';
import { loadPerformerNameOverrides } from '../performer-names';
import { matchOrCreateVenue, type VenueInput } from '../venue-matcher';
import { matchOrCreatePerformer } from '../performer-matcher';
import {
  searchEvents,
  selectBestImage,
  pickPrimaryEventUrl,
} from '../ticketmaster';
import { runForTarget } from '../cost-actor';
import { extendPass } from '../show-pass';
import { backfillVenuePlace } from '../venue-places';
import { addToSavedShow, hasPass, passOf, savedShows, showWithPass, type LineupAct } from '../saved-show-tickets';
import { assertUnderShowCap } from '../show-cap';
import { awaitsDate, scheduleChangesOn } from '../schedule/night';
import { withoutOldDates } from '../schedule/put-off';
import { deriveShowState } from '../show-state';
import { planRetry, startTimeOf, withoutKept, type RetryPlan, type SentShow } from '../retried-save';
import { fetchSetlistForPerformer, resolvePerformerMbid } from '../setlist-lookup';
import { runSongIndexRebuild } from '../song-index-rebuild';
import { matchTicket } from '../ticket-match';
import { clockTime, loadEvenings, offPresenterPin, placesOf } from '../show-clock';
import { newsOfShow } from '../show-news';
import { inboundEmailConfig } from '../inbound-email/config';
import { emailUpdatesOn } from '../inbound-email/update';
import { showForecast } from '../weather';
import { wasThere } from '../was-there';
import { child } from '@showbook/observability';
import {
  addDays,
  ATTENDANCE_CHOICES,
  type PerformerSetlist,
  type PerformerSetlistsMap,
  eventSearchWindow,
  eventsOnDay,
  hasShowDayArrivedAnywhere,
  isRealCalendarDate,
  isSetlistEmpty,
  isShowDateInRange,
  mergePlan,
  editsTimes,
  PLAN_MOVED_ERROR,
  PLAN_OLDER_APP_ERROR,
  planConflict,
  planProblem,
  replacesPlan,
  InputMaxCount,
  InputMaxLength,
  SHOW_DATE_MAX_YEAR,
  SHOW_DATE_MIN_YEAR,
  TICKET_COUNT_MAX,
  TICKET_COUNT_MIN,
  withMemory,
  venueInfo,
} from '@showbook/shared';

const clientTodaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

// A calendar day in YYYY-MM-DD form, validated as a *real* date within a
// sensible year range. The `date` / `end_date` columns are Postgres `date`, so
// an unchecked junk string reached the driver and came back as a 500 that
// echoed the failing SQL; validating here turns it into a 400 at the tRPC
// boundary. The round-trip check rejects impossible days like 2026-13-45 that
// the regex alone would admit, and the year range rejects implausible dates
// like 1800-01-01.
const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD form')
  .refine(isRealCalendarDate, 'Not a real calendar date')
  .refine(
    isShowDateInRange,
    `Date must be between ${SHOW_DATE_MIN_YEAR} and ${SHOW_DATE_MAX_YEAR}`,
  );

// A non-negative money amount matching the numeric(10,2) `price_paid` column
// (≤8 integer digits, ≤2 decimals). Keeps a non-numeric string from reaching
// Postgres as a 500.
const pricePaidSchema = z
  .string()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Price must be a number with up to two decimals');

const log = child({ component: 'api.shows' });

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

// `photoUrl` is deliberately NOT accepted from tRPC callers. It is
// resolved server-side from `googlePlaceId` (Google Places) or from
// the venue's Ticketmaster image during the lazy `/api/venue-photo`
// resolution. Accepting it as user input let an authenticated user
// plant an arbitrary URL into the global `venues.photoUrl` column,
// which the proxy route would then fetch — see the SSRF fix in
// `apps/web/app/api/venue-photo/[venueId]/route.ts`.
const EXTERNAL_ID_MAX_LEN = 300;
const URL_MAX_LEN = 2048;

// A URL the app stores and later renders as a link or fetches. `z.string().url()`
// alone accepts any scheme, so a `javascript:` or `data:` value could be stored
// and then become a clickable href. Restrict to http/https so a stored
// ticket/cover link can't carry an executable scheme.
const httpUrlSchema = z
  .string()
  .url()
  .max(URL_MAX_LEN)
  .refine((s) => {
    try {
      const { protocol } = new URL(s);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must use http or https');
const venueInputSchema = z.object({
  name: z.string().min(1).max(InputMaxLength.venueName),
  city: z.string().min(1).max(InputMaxLength.venueCity),
  stateRegion: z.string().max(InputMaxLength.venueRegion).optional(),
  country: z.string().max(InputMaxLength.venueCountry).optional(),
  tmVenueId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  googlePlaceId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
});

// Per-performer setlist payload. Sections preserve the encore boundary;
// caps prevent absurd payloads. Total-song cap is enforced in code below
// because Zod can't conveniently sum across nested arrays.
const SETLIST_MAX_SONGS = 200;
const SETLIST_MAX_SECTIONS = 50;
const SETLIST_MAX_TITLE_LEN = InputMaxLength.setlistSongTitle;
const SETLIST_MAX_NOTE_LEN = InputMaxLength.setlistSongNote;

const setlistSongSchema = z.object({
  title: z.string().min(1).max(SETLIST_MAX_TITLE_LEN),
  note: z.string().max(SETLIST_MAX_NOTE_LEN).optional(),
});

const setlistSectionSchema = z.object({
  kind: z.enum(['set', 'encore']),
  name: z.string().max(80).optional(),
  songs: z.array(setlistSongSchema).max(SETLIST_MAX_SONGS),
});

const performerSetlistSchema = z
  .object({
    sections: z.array(setlistSectionSchema).max(SETLIST_MAX_SECTIONS),
  })
  .superRefine((value, ctx) => {
    let total = 0;
    let encoreCount = 0;
    for (const section of value.sections) {
      total += section.songs.length;
      if (section.kind === 'encore') encoreCount += 1;
    }
    if (total > SETLIST_MAX_SONGS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Setlist exceeds ${SETLIST_MAX_SONGS} songs total`,
      });
    }
    if (encoreCount > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Only one encore section is supported',
      });
    }
  });

// `imageUrl` flows from the Add-show flow's TM attraction picker
// (`selectBestImage(attraction.images)` → `s1.ticketm.net`) through
// to `matchOrCreatePerformer`, where it's persisted on the global
// `performers.imageUrl` column. `/api/performer-photo` then proxies
// that URL server-side — so a scheme like "javascript:alert(1)" or a
// host like "http://169.254.169.254/..." would steer the SSRF-guarded
// proxy at internal services if the proxy-side host allowlist were
// ever bypassed. `httpUrlSchema` constrains to a real http/https URL
// here for defense in depth; the proxy still enforces the host
// allowlist.
const performerInputSchema = z.object({
  name: z.string().min(1).max(InputMaxLength.performerName),
  role: z.enum(['headliner', 'support', 'cast']),
  characterName: z.string().max(InputMaxLength.characterName).optional(),
  sortOrder: z.number().int(),
  tmAttractionId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  musicbrainzId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  // Theatre cast picked from the Wikidata-backed typeahead carry a QID
  // (e.g. "Q40281836"); matchOrCreatePerformer dedupes on it and the
  // imageUrl here is a Wikimedia Commons headshot.
  wikidataQid: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  imageUrl: httpUrlSchema.optional(),
  setlist: performerSetlistSchema.optional(),
});

/**
 * A lineup, bounded: every entry is a catalog lookup and possibly a new
 * catalog row, and its setlist is stored on the show.
 */
const LINEUP_MAX = InputMaxCount.showPerformers;
const performerListSchema = z.array(performerInputSchema).max(LINEUP_MAX);

/** HH:MM at the venue. */
const planTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:MM');

/** Import provenance, stored as given; small by nature, so keep it small. */
const SOURCE_REFS_MAX_CHARS = 8 * 1024;
const sourceRefsSchema = z
  .any()
  .optional()
  .refine((v) => v == null || JSON.stringify(v).length <= SOURCE_REFS_MAX_CHARS, {
    message: 'sourceRefs is too large',
  });

/**
 * Only a festival spans days, and its end date decides when it is over. One
 * sent with another kind (left in a form, or a play's closing night) would
 * keep a one-night show upcoming until then, so it isn't stored.
 */
function endDateFor(input: { kind: string; endDate?: string }): string | null {
  return input.kind === 'festival' ? input.endDate || null : null;
}

const headlinerInputSchema = z.object({
  name: z.string().min(1).max(InputMaxLength.performerName),
  tmAttractionId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  musicbrainzId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  wikidataQid: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
  imageUrl: httpUrlSchema.optional(),
  setlist: performerSetlistSchema.optional(),
});

/**
 * Trim song titles + notes, drop empty songs, drop sections that end up
 * with no songs. Returns null if the whole setlist is empty after cleanup.
 */
function cleanSetlist(input: PerformerSetlist): PerformerSetlist | null {
  const sections = [];
  for (const section of input.sections) {
    const songs = [];
    for (const song of section.songs) {
      const title = song.title.trim();
      if (title.length === 0) continue;
      const note = song.note?.trim();
      songs.push({
        title,
        ...(note && note.length > 0 ? { note } : {}),
      });
    }
    if (songs.length === 0) continue;
    const name = section.name?.trim();
    sections.push({
      kind: section.kind,
      ...(name && name.length > 0 ? { name } : {}),
      songs,
    });
  }
  if (sections.length === 0) return null;
  return { sections };
}

// ---------------------------------------------------------------------------
// State machine transitions
// ---------------------------------------------------------------------------

const VALID_TRANSITIONS: Record<string, string[]> = {
  watching: ['ticketed'],
  ticketed: ['past'],
  // Undo of "I went".
  past: ['ticketed'],
};

/**
 * Re-index a single attended show into `setlist_song_appearances` after
 * its setlists JSONB has changed. Read-time `MIN(performance_date)` in
 * `songBadges` then naturally resolves to the earliest known date,
 * which is what makes "your first" badges flip off on a later show
 * once an earlier show is added.
 *
 * Best-effort: indexer failures must not propagate to the caller —
 * the show write has already committed; on failure the nightly
 * corpus-fill refresh will catch up.
 *
 * We skip the matview refresh because `user_song_stats` powers the
 * songs aggregation pages, not the per-show badges. The nightly
 * refresh keeps it eventually-consistent and avoids the
 * `REFRESH MATERIALIZED VIEW CONCURRENTLY` latency on every setlist
 * edit.
 */
async function reindexShowAfterWrite(showId: string): Promise<void> {
  try {
    await runSongIndexRebuild({
      showIds: [showId],
      skipMatviewRefresh: true,
    });
  } catch (err) {
    log.warn(
      { event: 'shows.song_index.failed', err, showId },
      'inline song-index rebuild failed; nightly refresh will catch up',
    );
  }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

/** Whether a show saved again has tickets, from the parts that were written. */
function retriedState(
  show: typeof shows.$inferSelect,
  { keep }: RetryPlan,
  input: { hasTickets?: boolean; clientToday?: string; awaitsDate?: boolean },
): (typeof shows.$inferSelect)['state'] {
  if ((['date', 'tickets', 'seat', 'price'] as const).every((part) => keep.has(part))) return show.state;
  if (!show.date) return 'watching';
  // Already said to be over, maybe with Missed or Sold, on the same night.
  if (show.state === 'past' && keep.has('date')) return 'past';
  return deriveShowState({
    date: show.date,
    endDate: show.endDate,
    seat: show.seat,
    pricePaid: show.pricePaid,
    // A show filed as past says nothing about tickets for another night.
    hasTickets: keep.has('tickets') && show.state !== 'past' ? show.state === 'ticketed' : input.hasTickets,
    clientToday: input.clientToday,
    awaitsDate: input.awaitsDate,
  });
}

/** What the edit form sends, and the Add form when it repeats a save. */
const showFormShape = {
  kind: z.enum(['concert', 'theatre', 'comedy', 'festival']),
  headliner: headlinerInputSchema,
  venue: venueInputSchema,
  /** Null keeps a show without a night that way. */
  date: calendarDateSchema.nullable(),
  endDate: calendarDateSchema.optional(),
  seat: z.string().max(InputMaxLength.seat).optional(),
  pricePaid: pricePaidSchema.optional(),
  ticketCount: z.number().int().min(TICKET_COUNT_MIN).max(TICKET_COUNT_MAX).default(1),
  tourName: z.string().max(InputMaxLength.tourName).optional(),
  productionName: z.string().max(InputMaxLength.productionName).optional(),
  notes: z.string().max(InputMaxLength.notes).nullable().optional(),
  performers: performerListSchema.optional(),
  sourceRefs: sourceRefsSchema,
  /**
   * Left out, an edit keeps the tickets a show has. The Add form sends its
   * own answer when it repeats a save it never heard back about.
   */
  hasTickets: z.boolean().optional(),
  clientToday: clientTodaySchema,
};

/**
 * The show an earlier `create` with this client-made id already added, in the
 * shape `create` returns, or null when there is none.
 */
async function loadCreatedShow(db: Database, userId: string, id: string) {
  const show = await db.query.shows.findFirst({
    where: eq(shows.id, id),
    with: showsWithRelationsShape,
  });
  if (!show) return null;
  if (show.userId !== userId) {
    throw new TRPCError({ code: 'CONFLICT', message: 'That show id is already in use' });
  }
  const [resolved] = await applyNestedVenueNameOverrides(db, userId, [show], (s) => s.venue);
  return resolved;
}

export const showsRouter = router({
  /**
   * For a show that came from a multi-night-run announcement, return the
   * available performance dates so the user can pick one. Returns null if
   * the show has no linked announcement.
   */
  announcementLink: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [link] = await ctx.db
        .select({
          announcementId: showAnnouncementLinks.announcementId,
          runStartDate: announcements.runStartDate,
          runEndDate: announcements.runEndDate,
          performanceDates: announcements.performanceDates,
          productionName: announcements.productionName,
          headliner: announcements.headliner,
        })
        .from(showAnnouncementLinks)
        .innerJoin(shows, eq(showAnnouncementLinks.showId, shows.id))
        .innerJoin(
          announcements,
          eq(showAnnouncementLinks.announcementId, announcements.id),
        )
        .where(
          and(
            eq(showAnnouncementLinks.showId, input.showId),
            eq(shows.userId, userId),
          ),
        )
        .limit(1);
      if (!link) return null;
      return {
        announcementId: link.announcementId,
        runStartDate: link.runStartDate,
        runEndDate: link.runEndDate,
        performanceDates: link.performanceDates,
        productionName: link.productionName,
        headliner: link.headliner,
      };
    }),

  list: protectedProcedure
    .input(
      z.object({
        state: z.enum(['past', 'ticketed', 'watching']).optional(),
        kind: z.enum(['concert', 'theatre', 'comedy', 'festival']).optional(),
        year: z.number().int().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const conditions = [eq(shows.userId, userId)];

      if (input.state) {
        conditions.push(eq(shows.state, input.state));
      }
      if (input.kind) {
        conditions.push(eq(shows.kind, input.kind));
      }
      if (input.year) {
        conditions.push(
          sql`extract(year from ${shows.date}::date) = ${input.year}`
        );
      }

      const rows = await ctx.db.query.shows.findMany({
        where: and(...conditions),
        orderBy: [desc(shows.date)],
        with: showsWithRelationsShape,
      });
      // Only for shows still to come, or that may still be going on. A
      // postponed one waits for its new date past the old one.
      const recent = addDays(new Date().toISOString().slice(0, 10), -3);
      const [evenings, places] = await Promise.all([
        loadEvenings(ctx.db, rows.filter((s) => s.date !== null && (s.state !== 'past' || (s.endDate ?? s.date) >= recent))),
        placesOf(ctx.db, rows.map((s) => s.id)),
      ]);
      const named = await applyNestedVenueNameOverrides(ctx.db, userId, rows, (s) => s.venue);
      const listed = await withoutOldDates(ctx.db, userId, named);
      return listed.map((s) => ({
        ...s,
        clock: s.date === null ? null : (evenings.get(s.id)?.clock ?? null),
        schedule: evenings.get(s.id)?.schedule ?? null,
        place: places.get(s.id) ?? null,
      }));
    }),

  /**
   * Slim per-show shape: { id, date, kind, state, performerIds }. Used by
   * callsites that need to filter / index shows by performer or year but
   * don't render the full venue and performer object graph (the artists
   * page right-click menu, for example).
   */
  listSlim: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const baseRows = await ctx.db
      .select({
        id: shows.id,
        date: shows.date,
        kind: shows.kind,
        state: shows.state,
        attendance: shows.attendance,
        ticketStatus: shows.ticketStatus,
      })
      .from(shows)
      .where(eq(shows.userId, userId))
      .orderBy(desc(shows.date));

    if (baseRows.length === 0) return [];

    const performerRows = await ctx.db
      .select({
        showId: showPerformers.showId,
        performerId: showPerformers.performerId,
      })
      .from(showPerformers)
      .innerJoin(shows, eq(showPerformers.showId, shows.id))
      .where(eq(shows.userId, userId));

    const idsByShow = new Map<string, string[]>();
    for (const row of performerRows) {
      const arr = idsByShow.get(row.showId);
      if (arr) arr.push(row.performerId);
      else idsByShow.set(row.showId, [row.performerId]);
    }

    return (await withoutOldDates(ctx.db, userId, baseRows)).map((row) => ({
      ...row,
      performerIds: idsByShow.get(row.id) ?? [],
    }));
  }),

  /**
   * Map-shaped projection: every show with its venue's geo fields plus a
   * single denormalized headliner (name, id, imageUrl). The map view
   * needs all shows to compute "unmapped" counts but never iterates
   * showPerformers — denormalizing lets us drop the array-of-N join.
   */
  listForMap: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const stored = await ctx.db
      .select({
        id: shows.id,
        kind: shows.kind,
        state: shows.state,
        attendance: shows.attendance,
        ticketStatus: shows.ticketStatus,
        date: shows.date,
        seat: shows.seat,
        pricePaid: shows.pricePaid,
        ticketCount: shows.ticketCount,
        productionName: shows.productionName,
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
      })
      .from(shows)
      .innerJoin(venues, eq(shows.venueId, venues.id))
      .where(eq(shows.userId, userId))
      .orderBy(desc(shows.date));
    const rows = await withoutOldDates(ctx.db, userId, stored);

    if (rows.length === 0) return [];

    const headlinerName = new Map<string, string>();
    const headlinerId = new Map<string, string>();
    const headlinerImageUrl = new Map<string, string | null>();
    const nonProductionIds: string[] = [];

    // Theatre/festival rows that have a productionName render the production
    // as the "headliner" — match the legacy getHeadliner behaviour exactly.
    for (const r of rows) {
      if (
        (r.kind === 'theatre' || r.kind === 'festival') &&
        r.productionName
      ) {
        headlinerName.set(r.id, r.productionName);
      } else {
        nonProductionIds.push(r.id);
      }
    }

    if (nonProductionIds.length > 0) {
      // Pull every showPerformer (not just role='headliner') so the
      // resolver can apply the 3-tier fallback from
      // `apps/web/lib/show-accessors.ts`:
      //   1) headliner with sortOrder === 0
      //   2) any headliner
      //   3) first showPerformer regardless of role
      const performerRows = await ctx.db
        .select({
          showId: showPerformers.showId,
          performerId: performers.id,
          name: performers.name,
          imageUrl: performers.imageUrl,
          role: showPerformers.role,
          sortOrder: showPerformers.sortOrder,
        })
        .from(showPerformers)
        .innerJoin(performers, eq(showPerformers.performerId, performers.id))
        .where(inArray(showPerformers.showId, nonProductionIds));

      const resolvedHeadliners = resolveListForMapHeadliners(performerRows);
      // Apply this user's per-artist aliases over the shared headliner name.
      const performerAliases = await loadPerformerNameOverrides(
        ctx.db,
        userId,
        [...resolvedHeadliners.values()].map((h) => h.performerId),
      );
      for (const [showId, h] of resolvedHeadliners) {
        headlinerName.set(showId, performerAliases.get(h.performerId) ?? h.name);
        headlinerId.set(showId, h.performerId);
        headlinerImageUrl.set(showId, h.imageUrl);
      }
    }

    const [resolvedRows, places] = await Promise.all([
      applyNestedVenueNameOverrides(ctx.db, userId, rows, (r) => r.venue),
      placesOf(ctx.db, rows.map((r) => r.id)),
    ]);

    return resolvedRows.map(({ productionName: _pn, ...show }) => ({
      ...offPresenterPin(show, places.get(show.id)),
      headlinerName: headlinerName.get(show.id) ?? null,
      headlinerId: headlinerId.get(show.id) ?? null,
      headlinerImageUrl: headlinerImageUrl.get(show.id) ?? null,
    }));
  }),

  /**
   * Lightweight count for sidebar badges. Avoids shipping the full show
   * list to the client just to read `.length` — every page-shell render
   * subscribes to this.
   */
  count: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [row] = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(shows)
      .where(eq(shows.userId, userId));
    return row?.count ?? 0;
  }),

  /**
   * Dedup lookup for the iOS wallet share-sheet import flow. The mobile
   * client calls this before navigating into the Add Show form so that
   * re-sharing the same `.pkpass` surfaces "Already in your library"
   * instead of opening a duplicate form. Server-side dedup in
   * `shows.create` (same user / venue / date / headliner) still catches
   * any case the client check misses — this is a UX nicety, not a
   * correctness gate.
   */
  findByWalletSerial: protectedProcedure
    .input(z.object({ serialNumber: z.string().min(1).max(256) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [row] = await ctx.db
        .select({ id: shows.id })
        .from(shows)
        .where(
          and(
            eq(shows.userId, userId),
            hasPass(input),
          ),
        )
        .orderBy(shows.createdAt)
        .limit(1);
      return row ?? null;
    }),

  /**
   * Per-mode counts used by the sidebar to badge Upcoming and Logbook
   * independently. Single round-trip aggregate so we don't fan out into
   * three separate count queries from <AppShell>.
   */
  countsByMode: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [row] = await ctx.db
      .select({
        upcoming: sql<number>`count(*) filter (where ${shows.state} in ('watching','ticketed'))::int`,
        logbook: sql<number>`count(*) filter (where ${shows.state} = 'past')::int`,
      })
      .from(shows)
      .where(eq(shows.userId, userId));
    return { upcoming: row?.upcoming ?? 0, logbook: row?.logbook ?? 0 };
  }),

  detail: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const show = await ctx.db.query.shows.findFirst({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: { ...showsWithRelationsShape, venue: { columns: { photoCredit: false, guideTriedAt: false } } },
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const [resolved] = await applyNestedVenueNameOverrides(
        ctx.db,
        userId,
        [show],
        (s) => s.venue,
      );

      // Apply this user's per-artist aliases over each lineup performer name.
      const lineup = resolved.showPerformers ?? [];
      const lineupIds = lineup.map((sp) => sp.performer.id);
      const aliases = await loadPerformerNameOverrides(ctx.db, userId, lineupIds);
      if (aliases.size > 0) {
        resolved.showPerformers = lineup.map((sp) => {
          const custom = aliases.get(sp.performer.id);
          return custom
            ? { ...sp, performer: { ...sp.performer, name: custom } }
            : sp;
        });
      }
      const [evenings, news] = await Promise.all([loadEvenings(ctx.db, [show]), newsOfShow(ctx.db, userId, show.id)]);
      const evening = evenings.get(show.id)!;
      const { entryGuide: _guide, guideCheckedAt: _checked, ...venue } = resolved.venue;
      return { ...resolved, venue, showTime: evening.clock?.start ?? null, ...evening, news, venueInfo: venueInfo(show.venue, news), takesVenueEmail: emailUpdatesOn() && inboundEmailConfig() !== null };
    }),

  /** The weather for an outdoor show on its way, or null where there is nothing to say. */
  forecast: protectedProcedure.input(z.object({ showId: z.string().uuid() })).query(async ({ ctx, input }) => {
    const show = await ctx.db.query.shows.findFirst({
      where: and(eq(shows.id, input.showId), eq(shows.userId, ctx.session.user.id)),
      with: { venue: true },
    });
    if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
    if (!show.venue.outdoorSource || show.ticketStatus === 'cancelled') return null;
    const { clock } = (await loadEvenings(ctx.db, [show])).get(show.id)!;
    return runForTarget({ showId: show.id }, () => showForecast(ctx.db, show.venue, clock));
  }),

  create: protectedProcedure
    .input(
      z.object({
        /**
         * The new show's id, made by the client. Sending the same create
         * again (a resend after a lost reply, a double tap) returns the show
         * the first one made instead of adding a second.
         */
        id: z.string().uuid().optional(),
        kind: z.enum(['concert', 'theatre', 'comedy', 'festival']),
        headliner: headlinerInputSchema,
        venue: venueInputSchema,
        /** YYYY-MM-DD, or null for a show being watched before picking a night. */
        date: calendarDateSchema.nullable(),
        endDate: calendarDateSchema.optional(),
        seat: z.string().max(InputMaxLength.seat).optional(),
        pricePaid: pricePaidSchema.optional(), // decimal as string
        ticketCount: z.number().int().min(TICKET_COUNT_MIN).max(TICKET_COUNT_MAX).default(1),
        tourName: z.string().max(InputMaxLength.tourName).optional(),
        productionName: z.string().max(InputMaxLength.productionName).optional(),
        notes: z.string().max(InputMaxLength.notes).optional(),
        coverImageUrl: httpUrlSchema.optional(),
        performers: performerListSchema.optional(),
        sourceRefs: sourceRefsSchema,
        /** An official page the person gave. Ticketmaster's own link replaces it when there is one. */
        ticketUrl: httpUrlSchema.optional(),
        /** "Got tickets?" from the Add form; only matters for upcoming dates. */
        hasTickets: z.boolean().optional(),
        /** The client's local calendar day, so "today" matches what the form showed. */
        clientToday: clientTodaySchema,
      })
      .refine((v) => v.kind !== 'festival' || !v.endDate || !v.date || v.endDate >= v.date, {
        message: 'End date must be on or after the start date',
        path: ['endDate'],
      })
      .refine((v) => v.date || !(v.endDate || v.hasTickets || v.seat || v.pricePaid || v.sourceRefs), {
        message: 'Pick a date for a show you have tickets to',
        path: ['date'],
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      if (input.id) {
        const already = await loadCreatedShow(ctx.db, userId, input.id);
        if (already) return already;
      }

      // A ticket from Gmail or Apple Wallet goes on the show it is for, when
      // that is certain. Done here so the phone apps already out there do it too.
      // A pass from the review screen was matched there (`wallet.save`), and one
      // that is on a show already stays on it, whatever day that has by now.
      const pass = passOf(input.sourceRefs);
      const known = pass && (await showWithPass(ctx.db, userId, pass));
      const unmatched = input.sourceRefs?.gmail || (input.sourceRefs?.wallet && !input.sourceRefs.wallet.reviewed);
      if (input.date && (known || unmatched)) {
        const ticket = {
          headliner: input.headliner.name,
          production_name: input.productionName ?? null,
          venue_name: input.venue.name,
          venue_city: input.venue.city,
          date: input.date,
          time: typeof input.sourceRefs?.startTime === 'string' ? input.sourceRefs.startTime : null,
          seat: input.seat ?? null,
        };
        const match = known
          ? { kind: 'match' as const, show: known }
          : matchTicket(ticket, await savedShows(ctx.db, userId, [input.date]));
        const lineup: LineupAct[] = [];
        for (const p of (match.kind === 'match' && input.performers) || []) {
          const { performer } = await matchOrCreatePerformer(p);
          lineup.push({ performerId: performer.id, role: p.role, characterName: p.characterName });
        }
        if (match.kind === 'match' && (await addToSavedShow(ctx.db, userId, match.show, { ...input, date: input.date }, lineup, !!known))) {
          const show = await loadCreatedShow(ctx.db, userId, match.show.id);
          if (show) {
            log.info({ event: 'shows.create.ticket_matched', userId, showId: show.id }, 'Ticket put on a saved show');
            return show;
          }
        }
      }

      // Date decides past vs upcoming; for upcoming, an explicit
      // "Got tickets?" answer (or a seat / price) makes it ticketed. So does
      // coming from a ticket email: phone apps from before 2026-12-30 import
      // those without saying so.
      const endDate = endDateFor(input);
      const state = input.date
        ? deriveShowState({
            ...input,
            date: input.date,
            endDate,
            hasTickets: input.hasTickets ?? Boolean(input.sourceRefs?.gmail),
          })
        : 'watching';

      await assertUnderShowCap(ctx.db, userId);

      // Match or create venue
      const venueResult = await matchOrCreateVenue(input.venue as VenueInput);

      // For theatre and festival, the "headliner" name is the production
      // title (play name / festival name) and lives on the show row, not
      // in show_performers. Festivals also accept a real headliner artist
      // through the `performers` list with role='headliner'.
      const isProductionKind = input.kind === 'theatre' || input.kind === 'festival';
      const productionName = isProductionKind
        ? input.productionName ?? input.headliner.name
        : input.productionName ?? null;

      // Resolve performers first so we can build the setlists map by ID.
      const setlistsMap: PerformerSetlistsMap = {};

      let headlinerId: string | null = null;
      if (!isProductionKind) {
        const headlinerResult = await matchOrCreatePerformer({
          name: input.headliner.name,
          tmAttractionId: input.headliner.tmAttractionId,
          musicbrainzId: input.headliner.musicbrainzId,
          wikidataQid: input.headliner.wikidataQid,
          imageUrl: input.headliner.imageUrl,
        });
        headlinerId = headlinerResult.performer.id;
        if (input.headliner.setlist) {
          const cleaned = cleanSetlist(input.headliner.setlist);
          if (cleaned) setlistsMap[headlinerId] = cleaned;
        }
      }

      const resolvedPerformers: Array<{ id: string; input: NonNullable<typeof input.performers>[number] }> = [];
      if (input.performers?.length) {
        for (const p of input.performers) {
          const result = await matchOrCreatePerformer({
            name: p.name,
            tmAttractionId: p.tmAttractionId,
            musicbrainzId: p.musicbrainzId,
            wikidataQid: p.wikidataQid,
            imageUrl: p.imageUrl,
          });
          resolvedPerformers.push({ id: result.performer.id, input: p });
          if (p.setlist) {
            const cleaned = cleanSetlist(p.setlist);
            if (cleaned) setlistsMap[result.performer.id] = cleaned;
          }
        }
      }

      // Past shows created directly in `past` state (Gmail import,
      // manual entry of a show I just attended, setlist.fm import without
      // an inline setlist) skip the nightly ticketed→past transition, so
      // shows-nightly never enqueues them for setlist enrichment. Try an
      // inline setlist.fm lookup for the headliner BEFORE the transaction
      // so we can include the fetched setlist in the show insert. Any
      // remaining lineup artist gets enqueued for the retry job inside
      // the same transaction. Best-effort and never fails the create.
      //
      // Festivals participate in the same flow: the headliner gets the
      // inline-lookup latency budget; every other lineup performer goes
      // through the queue so a 30-artist lineup doesn't make shows.create
      // wait on 30 sequential setlist.fm calls.
      const lookupHasInlineSetlist = (performerId: string): boolean =>
        Object.prototype.hasOwnProperty.call(setlistsMap, performerId);

      const isSetlistKind = input.kind === 'concert' || input.kind === 'festival';
      const wantsHeadlinerInlineLookup =
        state === 'past' &&
        isSetlistKind &&
        !!headlinerId &&
        !lookupHasInlineSetlist(headlinerId!);

      let inlineSetlistsForInsert: PerformerSetlistsMap | null = null;
      let inlineTourName: string | null = null;
      if (wantsHeadlinerInlineLookup && headlinerId && input.date) {
        try {
          const result = await fetchSetlistForPerformer({
            performerId: headlinerId,
            performerName: input.headliner.name,
            performerMbid: input.headliner.musicbrainzId ?? null,
            date: input.date,
          });
          if (result) {
            inlineSetlistsForInsert = { [headlinerId]: result.setlist };
            inlineTourName = result.tourName ?? null;
          }
        } catch (err) {
          log.warn(
            { err, event: 'shows.create.setlist_inline.failed' },
            'Inline setlist.fm lookup failed; falling back to retry queue',
          );
        }
      }

      const mergedSetlists: PerformerSetlistsMap = {
        ...setlistsMap,
        ...(inlineSetlistsForInsert ?? {}),
      };
      const initialSetlists =
        Object.keys(mergedSetlists).length > 0 ? mergedSetlists : null;
      const initialTourName = inlineTourName ?? input.tourName ?? null;

      // Every lineup performer (headliner + every non-theatre support act)
      // that doesn't already have a setlist needs a queue row so the
      // retry job can fetch it later. Theatre productions don't ship
      // setlists, so we exclude them entirely.
      const queueablePerformerIds: string[] =
        state === 'past' && isSetlistKind
          ? [
              ...(headlinerId && !mergedSetlists[headlinerId] ? [headlinerId] : []),
              ...resolvedPerformers
                .filter(({ id }) => !mergedSetlists[id])
                .map(({ id }) => id),
            ]
          : [];

      // Atomic: show + headliner + support performers + setlist enrichment
      // queue row all-or-nothing. Previously the enrichmentQueue insert
      // ran outside the tx, so a connection blip between the show commit
      // and the queue insert would create a setlistless past concert with
      // no retry path. Folding it into the same tx via the transactional
      // outbox pattern makes that failure mode impossible.
      const show = await ctx.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(shows)
          .values({
            ...(input.id ? { id: input.id } : {}),
            userId,
            kind: input.kind,
            state,
            venueId: venueResult.venue.id,
            date: input.date,
            endDate,
            seat: input.seat ?? null,
            pricePaid: input.pricePaid ?? null,
            ticketCount: input.ticketCount,
            tourName: initialTourName,
            productionName,
            setlists: initialSetlists,
            photos: null,
            coverImageUrl: input.coverImageUrl ?? null,
            notes: input.notes ?? null,
            sourceRefs: input.sourceRefs ?? null,
            ticketUrl: input.ticketUrl ?? null,
          })
          .onConflictDoNothing({ target: shows.id })
          .returning();
        // The same create landed while this one was running.
        if (!created) return null;

        const showPerformerRows: Array<typeof showPerformers.$inferInsert> = [];
        if (headlinerId) {
          showPerformerRows.push({
            showId: created.id,
            performerId: headlinerId,
            role: 'headliner',
            characterName: null,
            sortOrder: 0,
          });
        }
        for (const { id, input: p } of resolvedPerformers) {
          showPerformerRows.push({
            showId: created.id,
            performerId: id,
            role: p.role,
            characterName: p.characterName ?? null,
            sortOrder: p.sortOrder,
          });
        }
        if (showPerformerRows.length > 0) {
          await tx.insert(showPerformers).values(showPerformerRows);
        }

        if (queueablePerformerIds.length > 0) {
          await tx
            .insert(enrichmentQueue)
            .values(
              queueablePerformerIds.map((performerId) => ({
                showId: created.id,
                performerId,
                type: 'setlist' as const,
                attempts: 0,
                maxAttempts: 14,
                nextRetry: new Date(),
              })),
            )
            .onConflictDoNothing();
        }

        return created;
      });

      if (!show) return loadCreatedShow(ctx.db, userId, input.id!);
      const [stored] = await ctx.db.select({ id: shows.id }).from(shows).where(eq(shows.id, show.id));
      if (!stored) {
        log.error(
          { event: 'save.lost', alert: 'urgent', userId, showId: show.id },
          'A show was committed but is not in the database',
        );
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Your show was not saved. Please try again.' });
      }

      if (inlineSetlistsForInsert && headlinerId) {
        log.info(
          {
            event: 'shows.create.setlist_inline.hit',
            showId: show.id,
            performerId: headlinerId,
          },
          'Fetched setlist inline on shows.create',
        );
      }

      // Index the freshly-written setlists into `setlist_song_appearances`
      // so the per-song "your first" badge resolver sees them on the next
      // read. Without this, the show's songs are invisible to the badge
      // query until the daily corpus-fill cron runs — which is the bug
      // that let an earlier-date show added after a later-date show
      // leave the later show's 🆕 badges incorrectly displayed.
      if (initialSetlists) {
        await reindexShowAfterWrite(show.id);
      }

      // Lazy Place ID + photo backfill for the venue, for rows that predate
      // the matcher's own lookup (TM-ingested venues, older imports). This
      // mirrors `venues.follow`. `backfillVenuePlace` owns the rules: never
      // for a venue that already has a place ID and coordinates, at most once
      // per venue per 30 days (so a venue the matcher just asked Places about
      // is not asked again here), charged to this user's daily meter. A venue
      // Places could not resolve is retried by the nightly venue job once the
      // 30 days are up.
      try {
        await backfillVenuePlace(ctx.db, venueResult.venue.id);
      } catch (err) {
        log.warn(
          {
            err,
            event: 'shows.create.venue_place_backfill_failed',
            venueId: venueResult.venue.id,
            showId: show.id,
          },
          'Lazy Place ID backfill failed after shows.create',
        );
      }

      // TM ticket-URL enrichment is best-effort and non-blocking — it's a
      // nice-to-have, not part of the show's correctness, so it lives
      // outside the transaction. Failures are logged so we know if TM is
      // down rather than silently swallowed. We also opportunistically
      // capture the TM event image as the show's cover (theatre playbills,
      // tour artwork) when the caller didn't supply one.
      // We hit TM for any future show (watching OR ticketed) so the
      // ShowCard's tickets-jump icon appears regardless of whether the
      // user added the show with seat/price (ticketed) or without
      // (watching) — Gmail imports land as ticketed and were
      // previously starved of the link. Festivals are excluded because TM
      // matching is poor for multi-artist events. Past shows skip the
      // lookup entirely; their coverImageUrl can be backfilled by the
      // daily job and a stale link would just point at a dead listing.
      const wantsTicketEnrichment = state !== 'past' && input.kind !== 'festival';
      const wantsCoverEnrichment =
        state !== 'past' &&
        !input.coverImageUrl &&
        (input.kind === 'theatre' || input.kind === 'comedy');
      // Ticketmaster is asked about one day, so an undated show has nothing to ask.
      if (input.date && (wantsTicketEnrichment || wantsCoverEnrichment)) {
        try {
          const tmVenueId = venueResult.venue.ticketmasterVenueId;
          const tmKeyword =
            input.kind === 'theatre'
              ? productionName ?? input.headliner.name
              : input.headliner.name;
          // size > 1 because TM returns the resale-marketplace listing
          // alongside the primary box-office event for the same physical
          // show, and either can come first. Filtering by URL shape (see
          // pickPrimaryEventUrl) needs both candidates visible.
          const found = await searchEvents({
            keyword: tmKeyword,
            venueId: tmVenueId ?? undefined,
            ...eventSearchWindow(input.date),
            size: 20,
          });
          const events = eventsOnDay(found.events, input.date);
          const enrichment: Record<string, unknown> = {};
          const primaryUrl = pickPrimaryEventUrl(events);
          if (primaryUrl) enrichment.ticketUrl = primaryUrl;
          // Image can come from either variant — TM mirrors artwork
          // across the primary and resale listings, so any event is
          // fine. We still prefer the primary when present.
          const imageSource = events.find((e) => e.url === primaryUrl) ?? events[0];
          if (!input.coverImageUrl && imageSource?.images) {
            const cover = selectBestImage(imageSource.images);
            if (cover) enrichment.coverImageUrl = cover;
          }
          if (Object.keys(enrichment).length > 0) {
            await ctx.db
              .update(shows)
              .set(enrichment)
              .where(eq(shows.id, show.id));
          }
        } catch (err) {
          log.warn(
            { err, event: 'shows.create.tm_enrichment_failed', showId: show.id },
            'TM ticket URL lookup failed (non-blocking)',
          );
        }
      }

      // MBID resolution for future concerts. The inline setlist-lookup above
      // already persists the MBID as a side effect, but it's gated on
      // state === 'past'. Without this hop, a Gmail-imported watching/
      // ticketed concert lands with `musicbrainz_id IS NULL` and the
      // setlist-intel tab cold-states forever (the corpus-fill job
      // short-circuits with `corpus.fill.no_mbid`). Nightly
      // backfill-performer-mbids catches the same gap; doing it inline
      // here just means the prediction lands ready on the morning after
      // import instead of a day later. Best-effort and non-blocking.
      const wantsMbidLookup =
        input.kind === 'concert' &&
        state !== 'past' &&
        !!headlinerId &&
        !input.headliner.musicbrainzId;
      if (wantsMbidLookup && headlinerId) {
        try {
          await resolvePerformerMbid({
            performerId: headlinerId,
            performerName: input.headliner.name,
            existingMbid: null,
          });
        } catch (err) {
          log.warn(
            { err, event: 'shows.create.mbid_resolve_failed', showId: show.id },
            'Inline MBID resolution failed; nightly backfill will retry',
          );
        }
      }

      // Return the full show with relations
      const reloaded = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, show.id),
        with: showsWithRelationsShape,
      });
      if (!reloaded) return reloaded;
      const [resolved] = await applyNestedVenueNameOverrides(
        ctx.db,
        userId,
        [reloaded],
        (s) => s.venue,
      );
      return resolved;
    }),

  setNotes: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        notes: z.string().max(5000).nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [updated] = await ctx.db
        .update(shows)
        .set({ notes: input.notes, updatedAt: new Date() })
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .returning({ id: shows.id, notes: shows.notes });
      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      return updated;
    }),

  /**
   * What its owner knows about the evening: doors, the end, which entrance.
   * The whole form every time, so an empty field clears it. A start is only
   * taken where no listing has one. `was` is what the form showed when it
   * opened: a field left alone keeps what is stored, and one that was changed
   * elsewhere too is a CONFLICT that stores nothing.
   */
  setPlan: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        /**
         * The date the times are for. A phone may send them long after the form
         * was filled in, when the show has moved.
         */
        forDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
        start: planTimeSchema.nullish(),
        doors: planTimeSchema.nullable(),
        ends: planTimeSchema.nullable(),
        entrance: z.string().trim().max(InputMaxLength.entrance).nullable(),
        entryNotes: z.string().trim().max(InputMaxLength.entryNotes).nullable(),
        /** Missing from older apps, which can save a first plan but not change what is stored. */
        was: z
          .object({
            start: planTimeSchema.nullable(),
            doors: planTimeSchema.nullable(),
            ends: planTimeSchema.nullable(),
            entrance: z.string().max(InputMaxLength.entrance).nullable(),
            entryNotes: z.string().max(InputMaxLength.entryNotes).nullable(),
          })
          .partial()
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const [show] = await tx
          .select({ date: shows.date, sourceRefs: shows.sourceRefs })
          .from(shows)
          .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
          .for('update');
        if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
        const forDate = input.forDate === undefined ? show.date : input.forDate;
        const isCurrent = forDate === show.date;
        if (!isCurrent && input.was && editsTimes(input, input.was)) {
          throw new TRPCError({ code: 'CONFLICT', message: PLAN_MOVED_ERROR });
        }
        const { startTime, startTimeTyped: _typed, ...rest } = (show.sourceRefs ?? {}) as Record<string, unknown>;
        const [saved] = await tx.select().from(showPlans).where(eq(showPlans.showId, input.showId));
        const [change] = scheduleChangesOn()
          ? await tx.select().from(showSchedules).where(eq(showSchedules.showId, input.showId))
          : [];
        // The start on the show's page: a change of plans comes before the one typed or on the ticket.
        const storedStart = show.date
          ? ((change?.forDate === show.date ? clockTime(change.startTime) : null) ?? clockTime(startTime))
          : null;
        // Times saved for another date count as none.
        const own = saved?.forDate === show.date ? saved : null;
        const stored = {
          start: storedStart,
          doors: clockTime(own?.doorsTime),
          ends: clockTime(own?.endsTime),
          entrance: saved?.entrance ?? null,
          entryNotes: saved?.entryNotes ?? null,
        };
        const sent = {
          ...(isCurrent && { start: input.start, doors: input.doors, ends: input.ends }),
          entrance: input.entrance || null,
          entryNotes: input.entryNotes || null,
        };
        // An older app sends its whole form without saying what was edited, so
        // an old gate in it can't be told from a new one.
        // Without a plan, the only thing it could undo is the start.
        if (!input.was && (saved || stored.start) && replacesPlan(stored, saved ? sent : { start: sent.start })) {
          throw new TRPCError({ code: 'CONFLICT', message: PLAN_OLDER_APP_ERROR });
        }
        const { values, conflicts } = mergePlan(stored, sent, input.was);
        if (conflicts.length > 0) throw new TRPCError({ code: 'CONFLICT', message: planConflict(conflicts) });
        // Where a listing has the start, none is sent and ours isn't in use.
        const problem = isCurrent ? planProblem({ ...values, start: input.start === undefined ? null : values.start }) : null;
        if (problem) throw new TRPCError({ code: 'BAD_REQUEST', message: problem });
        const times = isCurrent
          ? { forDate, doorsTime: values.doors, endsTime: values.ends }
          : { forDate, doorsTime: input.doors, endsTime: input.ends };
        const entry = {
          entrance: values.entrance,
          entryNotes: values.entryNotes,
          updatedAt: new Date(),
        };
        // Times for a date the show has left never replace the ones saved for its own.
        await tx
          .insert(showPlans)
          .values({ showId: input.showId, ...times, ...entry })
          .onConflictDoUpdate({ target: showPlans.showId, set: isCurrent ? { ...times, ...entry } : entry });
        if (values.start !== storedStart) {
          await tx
            .update(shows)
            .set({
              // Typed, so a later ticket's own start replaces it.
              sourceRefs: values.start ? { ...rest, startTime: values.start, startTimeTyped: true } : rest,
              updatedAt: new Date(),
            })
            .where(eq(shows.id, input.showId));
          // A change of plans gave it a start, which its owner has corrected.
          if (show.date) {
            await tx
              .update(showSchedules)
              .set({ startTime: values.start })
              .where(and(eq(showSchedules.showId, input.showId), eq(showSchedules.forDate, show.date)));
          }
        }
      });
      const [show] = await ctx.db.query.shows.findMany({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: { venue: { columns: { timeZone: true, latitude: true, longitude: true } } },
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      return (await loadEvenings(ctx.db, [show])).get(show.id)!;
    }),

  /** Whether its owner was there, once a show they had tickets for has begun. */
  setAttendance: protectedProcedure
    .input(z.object({ showId: z.string().uuid(), attendance: z.enum(ATTENDANCE_CHOICES) }))
    .mutation(async ({ ctx, input }) => {
      const mine = and(eq(shows.id, input.showId), eq(shows.userId, ctx.session.user.id));
      const [show] = await ctx.db.select({ state: shows.state, date: shows.date }).from(shows).where(mine).limit(1);
      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      if (show.state === 'watching' || (show.state === 'ticketed' && (!hasShowDayArrivedAnywhere(show.date) || (await awaitsDate(ctx.db, input.showId))))) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: "This show hasn't happened yet." });
      }
      const attendance = input.attendance === 'attended' ? null : input.attendance;
      const [updated] = await ctx.db
        .update(shows)
        .set({ state: 'past', attendance, updatedAt: new Date() })
        .where(mine)
        .returning({ id: shows.id, state: shows.state, attendance: shows.attendance });
      if (!updated) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      return updated;
    }),

  /**
   * Adds to the end of a show's note and never replaces it, so one written on
   * another device meanwhile is safe. `id` is the device's own: sent again after
   * a lost reply, the same memory is not added twice.
   */
  addMemory: protectedProcedure
    .input(z.object({ showId: z.string().uuid(), id: z.string().uuid(), text: z.string().trim().min(1).max(InputMaxLength.notes) }))
    .mutation(({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        const mine = and(eq(shows.id, input.showId), eq(shows.userId, ctx.session.user.id));
        const [show] = await tx.select({ notes: shows.notes, memoryIds: shows.memoryIds }).from(shows).where(mine).for('update');
        if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
        const next = withMemory(show, input);
        if (next.memoryIds === show.memoryIds) return { id: input.showId, ...next };
        if (next.notes!.length > InputMaxLength.notes) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'That is more than this note can hold. Shorten it, or edit the note.' });
        }
        await tx.update(shows).set({ ...next, updatedAt: new Date() }).where(mine);
        return { id: input.showId, ...next };
      }),
    ),

  setTicketUrl: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        ticketUrl: httpUrlSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [updated] = await ctx.db
        .update(shows)
        .set({ ticketUrl: input.ticketUrl })
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .returning();
      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      return updated;
    }),

  // Per-user manual ticket-status override (sold out / cancelled). Pass
  // `null` to clear it. Orthogonal to `state`, so it's allowed regardless of
  // whether the show is watching/ticketed/past. See ticketStatusEnum.
  setTicketStatus: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        status: z.enum(['sold_out', 'cancelled']).nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [updated] = await ctx.db
        .update(shows)
        .set({ ticketStatus: input.status, updatedAt: new Date() })
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .returning({ id: shows.id, ticketStatus: shows.ticketStatus });
      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      return updated;
    }),

  updateState: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        newState: z.enum(['past', 'ticketed', 'watching']),
        /** Null clears it; left out or empty, it stays as it is. */
        seat: z.string().max(InputMaxLength.seat).nullish(),
        pricePaid: pricePaidSchema.nullish(),
        ticketCount: z.number().int().min(TICKET_COUNT_MIN).max(TICKET_COUNT_MAX).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Fetch the existing show
      const [existing] = await ctx.db
        .select()
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);

      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // Validate state transition
      // Asking for the state the show already has is a resend whose first
      // reply got lost, so it succeeds.
      const allowed = VALID_TRANSITIONS[existing.state];
      if (existing.state !== input.newState && !allowed?.includes(input.newState)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Cannot transition from "${existing.state}" to "${input.newState}"`,
        });
      }

      // "I went" is offered from the show's day; this holds for every client.
      if (
        input.newState === 'past' &&
        existing.state !== 'past' &&
        (!hasShowDayArrivedAnywhere(existing.date) || (await awaitsDate(ctx.db, input.showId)))
      ) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: "This show hasn't happened yet.",
        });
      }

      const updates: Record<string, unknown> = {
        state: input.newState,
        updatedAt: new Date(),
      };
      if (input.newState !== 'past') updates.attendance = null;
      if (input.seat || input.seat === null) updates.seat = input.seat;
      if (input.pricePaid || input.pricePaid === null) updates.pricePaid = input.pricePaid;
      if (input.ticketCount) updates.ticketCount = input.ticketCount;

      const [updated] = await ctx.db
        .update(shows)
        .set(updates)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .returning();
      // On a resend too: the first try may have stopped between the two.
      if (input.newState === 'ticketed') {
        await extendPass(ctx.db, userId, input.showId);
      }

      return updated;
    }),

  update: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        ...showFormShape,
        /**
         * What the Add form sent before, when no answer came back: the show may
         * hold one of these, and may have been changed elsewhere since. Only
         * what differs from them is written (`retried-save.ts`).
         */
        sent: z.array(z.object(showFormShape)).min(1).max(10).optional(),
        /** What the form was opened with. A date or place left alone in it doesn't undo a seller's change. */
        opened: z.object({ date: calendarDateSchema.nullable(), venueId: z.string().uuid() }).optional(),
      })
      .refine((v) => v.kind !== 'festival' || !v.endDate || !v.date || v.endDate >= v.date, {
        message: 'End date must be on or after the start date',
        path: ['endDate'],
      })
      .refine((v) => v.date || !(v.endDate || v.hasTickets || v.seat || v.pricePaid), {
        message: 'Pick a date for a show you have tickets to',
        path: ['date'],
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const [existing] = await ctx.db
        .select()
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);

      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const { opened } = input;

      // What the form means for the show as it is when it is saved, which a
      // seller can have changed while its venue and artists were looked up.
      //
      // An edit never takes tickets away. A ticketed show with no seat
      // (from "Got tickets? Yes") stays ticketed while its date is ahead,
      // and a past show whose date moves forward becomes ticketed, not
      // watching: the nightly job deletes past-dated watching shows, so a
      // date typo fixed back and forth would otherwise lose the show.
      const settle = (current: typeof existing, waits: boolean, formVenueId: string) => {
        const dateMoved = opened && current.date && input.date === opened.date && current.date !== opened.date;
        if (!input.date && current.date && !dateMoved && input.hasTickets !== false) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Pick a date' });
        }
        const dates = dateMoved ? { date: current.date!, endDate: current.endDate ?? undefined } : { date: input.date, endDate: input.endDate };
        const endDate = endDateFor({ ...input, ...dates });
        const state = dates.date
          ? deriveShowState({
              ...input,
              date: dates.date,
              endDate,
              hasTickets: (dateMoved && opened.date === null ? undefined : input.hasTickets) ?? current.state !== 'watching',
              awaitsDate: waits && dates.date === current.date,
            })
          : 'watching';
        // The edit forms don't send this back, and it says where the show came
        // from, which the Wallet import reads to avoid adding it twice.
        let sourceRefs = input.sourceRefs ?? current.sourceRefs;
        // The start a ticket gave was for the old day.
        if (!input.sourceRefs && dates.date !== current.date && typeof sourceRefs === 'object' && sourceRefs && 'startTime' in sourceRefs) {
          const { startTime: _old, startTimeTyped: _typed, ...rest } = sourceRefs;
          sourceRefs = rest;
        }
        const venueId = formVenueId === opened?.venueId ? current.venueId : formVenueId;
        return {
          date: dates.date,
          endDate,
          state,
          sourceRefs,
          venueId,
          // Another day or place is another performance.
          performanceId: dates.date === current.date && venueId === current.venueId ? current.performanceId : null,
          ...(venueId !== current.venueId && { listedProductionId: null }),
        };
      };

      // Resolve venue + performer rows BEFORE the transaction. These touch
      // external APIs (TM, geocoding) and we don't want to hold a tx open
      // while they run.
      const venueResult = await runForTarget({ showId: input.showId }, () =>
        matchOrCreateVenue(input.venue as VenueInput),
      );

      // Festivals + theatre carry their title in productionName, not as a
      // synthetic headliner performer (see shows.create). The headliner
      // input is still accepted so the existing wire shape works, but
      // it's only used to backfill productionName when the caller didn't
      // send it explicitly.
      const isProductionKind = input.kind === 'theatre' || input.kind === 'festival';
      const productionName = isProductionKind
        ? input.productionName ?? input.headliner.name
        : input.productionName ?? null;

      let resolvedHeadlinerId: string | null = null;
      const incomingSetlists: PerformerSetlistsMap = {};
      if (!isProductionKind) {
        const headlinerResult = await matchOrCreatePerformer({
          name: input.headliner.name,
          tmAttractionId: input.headliner.tmAttractionId,
          musicbrainzId: input.headliner.musicbrainzId,
          wikidataQid: input.headliner.wikidataQid,
          imageUrl: input.headliner.imageUrl,
        });
        resolvedHeadlinerId = headlinerResult.performer.id;
        if (input.headliner.setlist) {
          const cleaned = cleanSetlist(input.headliner.setlist);
          if (cleaned) incomingSetlists[resolvedHeadlinerId] = cleaned;
        }
      }

      const resolvedSupport: Array<{
        id: string;
        input: NonNullable<typeof input.performers>[number];
      }> = [];
      if (input.performers?.length) {
        for (const p of input.performers) {
          const result = await matchOrCreatePerformer({
            name: p.name,
            tmAttractionId: p.tmAttractionId,
            musicbrainzId: p.musicbrainzId,
            wikidataQid: p.wikidataQid,
            imageUrl: p.imageUrl,
          });
          resolvedSupport.push({ id: result.performer.id, input: p });
          if (p.setlist) {
            const cleaned = cleanSetlist(p.setlist);
            if (cleaned) incomingSetlists[result.performer.id] = cleaned;
          }
        }
      }

      // Preserve setlists for performers still in the lineup. Background
      // enrichment (setlist-retry) lands per-performer entries
      // asynchronously, so an edit that doesn't echo them back must not
      // wipe the JSONB. Drop entries for performers removed from the
      // lineup. Explicit setlists in the payload override the preserved
      // copy.
      const newLineupIds = new Set<string>();
      if (resolvedHeadlinerId) newLineupIds.add(resolvedHeadlinerId);
      for (const { id } of resolvedSupport) newLineupIds.add(id);

      const lineupKey = (
        kind: string,
        title: string | null,
        acts: Array<{ id: string; role: string; characterName?: string | null; sortOrder: number }>,
      ) =>
        JSON.stringify([
          kind,
          title,
          acts.map((a) => [a.id, a.role, a.characterName ?? null, a.sortOrder].join(' ')).sort(),
        ]);
      const resolveLineup = async (show: SentShow) => {
        const production = show.kind === 'theatre' || show.kind === 'festival';
        const acts = [
          ...(production ? [] : [{ ...show.headliner, role: 'headliner', characterName: null, sortOrder: 0 }]),
          ...(show.performers ?? []),
        ];
        const resolved = [];
        for (const act of acts) resolved.push({ ...act, id: (await matchOrCreatePerformer(act)).performer.id });
        const title = show.productionName ?? (production ? show.headliner.name : null);
        return { acts: resolved, key: lineupKey(show.kind, title, resolved) };
      };
      const retry: RetryPlan | null = input.sent
        ? await planRetry({
            stored: existing,
            sent: input.sent,
            now: input,
            sameLineup: async (show) => {
              const rows = await ctx.db
                .select({
                  id: showPerformers.performerId,
                  role: showPerformers.role,
                  characterName: showPerformers.characterName,
                  sortOrder: showPerformers.sortOrder,
                })
                .from(showPerformers)
                .where(eq(showPerformers.showId, input.showId));
              return (await resolveLineup(show)).key === lineupKey(existing.kind, existing.productionName, rows);
            },
            sameVenue: async (show) => {
              const { venue } = await runForTarget({ showId: input.showId }, () =>
                matchOrCreateVenue(show.venue as VenueInput),
              );
              return venue.id === existing.venueId;
            },
          })
        : null;
      const keep = retry?.keep ?? new Set<never>();
      // The setlists a retry leaves the show with.
      const retriedSetlists: PerformerSetlistsMap = { ...existing.setlists };
      if (retry) {
        // One act at a time: a setlist is written when it changed here and
        // nothing newer is stored for that act.
        const stored = existing.setlists ?? {};
        if (!keep.has('setlists')) {
          const versions: PerformerSetlistsMap[] = [];
          for (const show of input.sent ?? []) {
            const sent: PerformerSetlistsMap = {};
            for (const act of (await resolveLineup(show)).acts) {
              const cleaned = act.setlist ? cleanSetlist(act.setlist as PerformerSetlist) : null;
              if (cleaned) sent[act.id] = cleaned;
            }
            versions.push(sent);
          }
          const same = (a: unknown, b: unknown) =>
            isDeepStrictEqual(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)));
          for (const id of new Set([incomingSetlists, ...versions].flatMap((v) => Object.keys(v)))) {
            const now = incomingSetlists[id];
            if (same(now, stored[id]) || versions.every((v) => same(v[id], now))) continue;
            if (stored[id] && !versions.some((v) => same(v[id], stored[id]))) {
              if (!retry.newer.includes('setlists')) retry.newer.push('setlists');
            } else if (now) retriedSetlists[id] = now;
            else delete retriedSetlists[id];
          }
        }
        if (!keep.has('lineup')) {
          for (const id of Object.keys(retriedSetlists)) if (!newLineupIds.has(id)) delete retriedSetlists[id];
        }
      }

      // Atomic: delete old performer rows, insert new ones, update show.
      // The previous code did delete + sequential inserts + update outside a
      // transaction, so a partial failure could leave a show with no
      // performers. The UPDATE retains a userId guard (defense-in-depth on
      // top of the SELECT-first ownership check above).
      await ctx.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(shows)
          .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
          .for('update');
        if (!current) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
        // A retry's plan was made from the show as it was read above.
        if (retry && current.updatedAt.getTime() !== existing.updatedAt.getTime()) {
          throw new TRPCError({ code: 'CONFLICT', message: 'This show just changed on another device. Try again.' });
        }
        const waits = await awaitsDate(tx, input.showId);
        const settled = settle(current, waits, venueResult.venue.id);

        let setlists = retriedSetlists;
        if (!retry) {
          setlists = {};
          for (const [performerId, setlist] of Object.entries(current.setlists ?? {})) {
            if (newLineupIds.has(performerId)) setlists[performerId] = setlist;
          }
          Object.assign(setlists, incomingSetlists);
        }
        if (retry && !keep.has('date')) {
          // Only the start time was typed here; where the show came from stays.
          const { startTime: _old, startTimeTyped: _typed, ...rest } = (current.sourceRefs ?? {}) as Record<string, unknown>;
          const startTime = startTimeOf(input.sourceRefs);
          settled.sourceRefs = { ...rest, ...(startTime ? { startTime } : {}) };
        }
        // A form opened without a night had no seat or price to send, so a
        // ticket that gave the show its night since keeps them.
        const nightCame = opened?.date === null && current.date !== null && settled.date === current.date;
        const values = withoutKept(
          {
            kind: input.kind,
            ...settled,
            seat: input.seat ?? (nightCame ? current.seat : null),
            pricePaid: input.pricePaid ?? (nightCame ? current.pricePaid : null),
            ticketCount: nightCame ? current.ticketCount : input.ticketCount,
            tourName: input.tourName ?? null,
            productionName,
            setlists: Object.keys(setlists).length > 0 ? setlists : null,
            notes: input.notes ?? null,
          },
          keep,
        );
        if (retry) {
          const merged = { ...current, ...values, state: current.state };
          const sameDate = merged.date === current.date;
          values.state = retriedState(merged, retry, { ...input, awaitsDate: waits && sameDate });
          values.performanceId = sameDate && merged.venueId === current.venueId ? current.performanceId : null;
        }

        if (!retry?.keep.has('lineup')) {
          await tx
            .delete(showPerformers)
            .where(eq(showPerformers.showId, input.showId));

          const showPerformerRows: Array<typeof showPerformers.$inferInsert> = [];
          if (resolvedHeadlinerId) {
            showPerformerRows.push({
              showId: input.showId,
              performerId: resolvedHeadlinerId,
              role: 'headliner',
              characterName: null,
              sortOrder: 0,
            });
          }
          for (const { id, input: p } of resolvedSupport) {
            showPerformerRows.push({
              showId: input.showId,
              performerId: id,
              role: p.role,
              characterName: p.characterName ?? null,
              sortOrder: p.sortOrder,
            });
          }
          if (showPerformerRows.length > 0) {
            await tx.insert(showPerformers).values(showPerformerRows);
          }
        }

        await tx
          .update(shows)
          .set({
            ...values,
            // Nobody was at, or missed, a show that is still to come.
            ...(values.state && values.state !== 'past' && { attendance: null }),
            updatedAt: new Date(),
          })
          .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)));
      });

      // Re-index after the tx commits. The setlists JSONB may have grown,
      // shrunk, or been wiped — the rebuild handles all three by deleting
      // appearances for this showId before re-inserting.
      await reindexShowAfterWrite(input.showId);

      const reloaded = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: showsWithRelationsShape,
      });
      if (!reloaded) return reloaded;
      const [resolved] = await applyNestedVenueNameOverrides(
        ctx.db,
        userId,
        [reloaded],
        (s) => s.venue,
      );
      return { ...resolved, keptNewer: retry?.newer ?? [] };
    }),

  /**
   * Add a single performer to an existing show. The performer is matched
   * (or created) by name / external ID exactly like `create`/`update`,
   * and slotted at the end of the lineup. The composite PK
   * (showId, performerId, role) prevents duplicates within the same role.
   */
  addPerformer: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        name: z.string().min(1).max(InputMaxLength.performerName),
        role: z.enum(['headliner', 'support', 'cast']),
        characterName: z.string().max(InputMaxLength.characterName).optional(),
        tmAttractionId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
        musicbrainzId: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
        wikidataQid: z.string().max(EXTERNAL_ID_MAX_LEN).optional(),
        imageUrl: z.string().max(URL_MAX_LEN).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const [existing] = await ctx.db
        .select({ id: shows.id })
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);
      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const [{ maxOrder, lineup } = { maxOrder: 0, lineup: 0 }] = await ctx.db
        .select({
          maxOrder: sql<number>`coalesce(max(${showPerformers.sortOrder}), 0)::int`,
          lineup: sql<number>`count(*)::int`,
        })
        .from(showPerformers)
        .where(eq(showPerformers.showId, input.showId));
      if (lineup >= LINEUP_MAX) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `A show can have at most ${LINEUP_MAX} performers.`,
        });
      }

      const result = await matchOrCreatePerformer({
        name: input.name,
        tmAttractionId: input.tmAttractionId,
        musicbrainzId: input.musicbrainzId,
        wikidataQid: input.wikidataQid,
        imageUrl: input.imageUrl,
      });

      await ctx.db
        .insert(showPerformers)
        .values({
          showId: input.showId,
          performerId: result.performer.id,
          role: input.role,
          characterName: input.characterName ?? null,
          sortOrder: (maxOrder ?? 0) + 1,
        })
        .onConflictDoNothing();

      return { performerId: result.performer.id };
    }),

  /**
   * Remove a single (performerId, role) pair from a show's lineup. Also
   * drops any setlist keyed under that performer so we don't leave
   * orphaned songs visible after the artist is gone.
   */
  removePerformer: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        performerId: z.string().uuid(),
        role: z.enum(['headliner', 'support', 'cast']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const [existing] = await ctx.db
        .select({ id: shows.id, setlists: shows.setlists })
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);
      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const setlistChanged = !!(
        existing.setlists && input.performerId in existing.setlists
      );

      await ctx.db.transaction(async (tx) => {
        await tx
          .delete(showPerformers)
          .where(
            and(
              eq(showPerformers.showId, input.showId),
              eq(showPerformers.performerId, input.performerId),
              eq(showPerformers.role, input.role),
            ),
          );

        if (existing.setlists && input.performerId in existing.setlists) {
          const next = { ...existing.setlists };
          delete next[input.performerId];
          await tx
            .update(shows)
            .set({
              setlists: Object.keys(next).length > 0 ? next : null,
              updatedAt: new Date(),
            })
            .where(eq(shows.id, input.showId));
        }
      });

      // Re-index so the removed performer's songs disappear from the
      // user's first-time pool. Skip when no setlist was attached to
      // this performer — the appearance table is unchanged.
      if (setlistChanged) {
        await reindexShowAfterWrite(input.showId);
      }

      return { success: true };
    }),

  /**
   * Replace the setlist for one performer on a show. Passing a setlist
   * with no songs (or an empty `sections` array) clears that performer's
   * setlist. The legacy single-array `setlist` column is left untouched —
   * the page renderer falls back to it only when the new map is empty,
   * so callers should ignore it once `setlists` has any keys.
   */
  setSetlist: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        performerId: z.string().uuid(),
        setlist: performerSetlistSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const [existing] = await ctx.db
        .select({ id: shows.id })
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);
      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // Confirm the performer is actually on this show — prevents writing
      // setlists for unrelated artists.
      const [perf] = await ctx.db
        .select({ performerId: showPerformers.performerId })
        .from(showPerformers)
        .where(
          and(
            eq(showPerformers.showId, input.showId),
            eq(showPerformers.performerId, input.performerId),
          ),
        )
        .limit(1);
      if (!perf) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Performer is not on this show',
        });
      }

      const cleaned = cleanSetlist(input.setlist);

      // Merge (or remove) just this performer's entry in a single atomic UPDATE
      // computed from the column's live value, not a value read a moment ago.
      // Two concurrent saves for different performers on the same show used to
      // each read the whole map, splice in their own entry, and write it back —
      // the second write clobbered the first. `||` and `-` compose against the
      // row the UPDATE locks, so no concurrent entry is lost. An emptied map
      // becomes NULL to match the prior behaviour.
      const nextSetlists =
        !cleaned || isSetlistEmpty(cleaned)
          ? sql`nullif(coalesce(${shows.setlists}, '{}'::jsonb) - ${input.performerId}, '{}'::jsonb)`
          : sql`coalesce(${shows.setlists}, '{}'::jsonb) || jsonb_build_object(${input.performerId}::text, ${JSON.stringify(cleaned)}::jsonb)`;

      await ctx.db
        .update(shows)
        .set({
          setlists: nextSetlists,
          updatedAt: new Date(),
        })
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)));

      await reindexShowAfterWrite(input.showId);

      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Verify ownership
      const [existing] = await ctx.db
        .select()
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);

      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      await ctx.db
        .delete(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)));

      return { success: true };
    }),

  deleteAll: protectedProcedure
    .mutation(async ({ ctx }) => {
      const userId = ctx.session.user.id;

      // Follows (venues, performers) are independent of show history — a
      // user's Discover state is preserved even if they wipe their shows.
      const deleted = await ctx.db
        .delete(shows)
        .where(eq(shows.userId, userId))
        .returning({ id: shows.id });

      return { deleted: deleted.length };
    }),

  /**
   * Inline song badges for the Setlist tab on show detail. Returns a
   * sparse map keyed by songId; the UI iterates over the displayed
   * setlist titles and looks each one up. Songs with no badge don't
   * appear in the map so the client can short-circuit when nothing
   * renders.
   *
   * The procedure runs four small queries that all share the same
   * `(songIds, performerIds)` indexes on `setlist_song_appearances`,
   * so this is a cheap call even for a 40-song setlist.
   */
  songBadges: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }): Promise<{
      badges: SongBadgesMap;
      /** Title-lowercase → songId mapping for the songs at this show.
       *  The Setlist tab's actual-setlist rows are keyed by raw title
       *  (no songId), so we hand the UI a lookup map it can use to:
       *    - resolve the badge for a row, and
       *    - tap the title through to /songs/[songId]. */
      titleToSongId: Record<string, string>;
    }> => {
      const userId = ctx.session.user.id;

      // 1. Pull the (songId, performerId, date) trios for this show
      //    via the user-scoped appearance index. If nothing's indexed
      //    yet (corpus-fill / song-index-rebuild hasn't run for this
      //    performer) we return an empty map and the rows render plain.
      const [showRow] = await ctx.db
        .select({ id: shows.id, date: shows.date })
        .from(shows)
        .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)))
        .limit(1);
      if (!showRow) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const appearancesAtShow = await ctx.db
        .select({
          songId: setlistSongAppearances.songId,
          performerId: setlistSongAppearances.performerId,
        })
        .from(setlistSongAppearances)
        .where(eq(setlistSongAppearances.showId, input.showId));
      if (appearancesAtShow.length === 0) {
        return { badges: {}, titleToSongId: {} };
      }

      const songIds = Array.from(
        new Set(appearancesAtShow.map((r) => r.songId)),
      );
      const performerIds = Array.from(
        new Set(appearancesAtShow.map((r) => r.performerId)),
      );

      // 2. Earliest attended date per song for this user. We compare
      //    against the show's date to decide the 🆕 first-time flag.
      const firstAppearances = await ctx.db
        .select({
          songId: setlistSongAppearances.songId,
          firstDate: sql<string>`MIN(${setlistSongAppearances.performanceDate})`,
        })
        .from(setlistSongAppearances)
        .innerJoin(shows, eq(shows.id, setlistSongAppearances.showId))
        .where(
          and(
            eq(shows.userId, userId),
            wasThere(),
            inArray(setlistSongAppearances.songId, songIds),
          ),
        )
        .groupBy(setlistSongAppearances.songId);

      // 3. Corpus hits per song in the last 12 months. Multiple
      //    performers on one show (festival lineup) → one OR-joined
      //    query keyed on songIds. Hits is tour-setlist-scoped (only
      //    rows where tour_setlist_id is set).
      const corpusFrequencies = await ctx.db
        .select({
          songId: setlistSongAppearances.songId,
          corpusHits: sql<number>`COUNT(DISTINCT ${setlistSongAppearances.tourSetlistId})::int`,
        })
        .from(setlistSongAppearances)
        .where(
          and(
            inArray(setlistSongAppearances.songId, songIds),
            sql`${setlistSongAppearances.tourSetlistId} IS NOT NULL`,
            sql`${setlistSongAppearances.performanceDate} > (CURRENT_DATE - INTERVAL '12 months')`,
          ),
        )
        .groupBy(setlistSongAppearances.songId);

      // 4. Performer corpus totals — the denominator for rarity. We
      //    use the *max* across the show's performers so a festival
      //    with one well-corpus'd headliner doesn't get false rarity
      //    just because an obscure support act has zero corpus rows.
      const perfTotals = await ctx.db
        .select({
          performerId: tourSetlists.performerId,
          total: sql<number>`COUNT(DISTINCT ${tourSetlists.id})::int`,
        })
        .from(tourSetlists)
        .where(
          and(
            inArray(tourSetlists.performerId, performerIds),
            sql`${tourSetlists.performanceDate} > (CURRENT_DATE - INTERVAL '12 months')`,
          ),
        )
        .groupBy(tourSetlists.performerId);
      const corpusTotal = perfTotals.reduce(
        (acc, row) => Math.max(acc, row.total),
        0,
      );

      const badges = computeSongBadges({
        songIds,
        showDate: showRow.date,
        firstAppearances,
        corpusFrequencies,
        corpusTotalForPerformer: corpusTotal,
      });

      // Title → songId map for the UI. We always populate this even
      // when the badge map is sparse, so the row title can still tap
      // through to the song detail page.
      const titleRows = await ctx.db
        .select({ id: songs.id, title: songs.title })
        .from(songs)
        .where(inArray(songs.id, songIds));
      const titleToSongId: Record<string, string> = {};
      for (const row of titleRows) {
        titleToSongId[row.title.toLowerCase()] = row.id;
      }

      return { badges, titleToSongId };
    }),
});
