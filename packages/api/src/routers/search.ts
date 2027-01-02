import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { isNonWatchableKind, matchesSearchQuery } from '@showbook/shared';
import { child } from '@showbook/observability';
import { router, protectedProcedure } from '../trpc';
import { shows, venues, userVenueFollows } from '@showbook/db';
import { enforceRateLimit } from '../rate-limit';
import { placesOf } from '../show-clock';
import { loadVenueNameOverrides } from '../venue-names';
import {
  searchEvents,
  inferKind,
  selectBestImage,
  extractFestivalName,
  TM_INTERACTIVE,
  isTmRateLimited,
  isPrimaryEventUrl,
  type TMEvent,
} from '../ticketmaster';

const log = child({ component: 'api.search' });

const RESULT_LIMIT = 8;

export type GlobalShowResult = {
  id: string;
  date: string | null;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival' | 'film' | 'unknown';
  state: 'past' | 'ticketed' | 'watching';
  title: string;
  venueName: string;
  venueCity: string | null;
};

export type GlobalPerformerResult = {
  id: string;
  name: string;
  imageUrl: string | null;
  showCount: number;
};

export type GlobalVenueResult = {
  id: string;
  name: string;
  city: string | null;
  showCount: number;
};

export type GlobalSearchGroup = 'shows' | 'performers' | 'venues';

export type GlobalSearchResults = {
  shows: GlobalShowResult[];
  performers: GlobalPerformerResult[];
  venues: GlobalVenueResult[];
  /** Every match in each group, however many are listed above. */
  totals: Record<GlobalSearchGroup, number>;
};

/**
 * A future (upcoming) show surfaced from Ticketmaster — the "Future
 * shows" section of global search. Tapping one deep-links into the Add
 * flow with the headliner / lineup / venue / date pre-filled.
 *
 * `kind` is narrowed to the four watchable kinds: Ticketmaster events
 * that infer to `film` / `unknown` are filtered out so the
 * section only surfaces things the user can actually log — the same
 * watchability rule the Discover feed applies.
 */
export type FutureShowResult = {
  tmEventId: string;
  /** Headliner name (concert/comedy) or production/festival name. */
  title: string;
  date: string;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival';
  venueName: string;
  venueCity: string | null;
  /**
   * Ticketmaster attractions on the event. For concerts/comedy the
   * first entry is the headliner; for festivals it's the lineup.
   */
  performers: { name: string; tmAttractionId: string; imageUrl: string | null }[];
  /**
   * The event's Ticketmaster page, or null when TM only returned the bare
   * resale-marketplace URL (which renders "Page Not Found" outside that flow).
   */
  ticketUrl: string | null;
};

/**
 * Map a Ticketmaster event to a `FutureShowResult`, or `null` when it
 * should be dropped — either it inferred to a non-watchable kind
 * (film/unknown) or it has no venue name (the Discover
 * normalizer refuses those too).
 */
function mapTmEventToFutureShow(event: TMEvent): FutureShowResult | null {
  const kind = inferKind(event.classifications, { eventName: event.name });
  if (isNonWatchableKind(kind)) return null;

  const venue = event._embedded?.venues?.[0];
  const venueName = venue?.name;
  if (!venueName) return null;

  const performers = (event._embedded?.attractions ?? []).map((a) => ({
    name: a.name,
    tmAttractionId: a.id,
    imageUrl: selectBestImage(a.images),
  }));

  const title =
    kind === 'festival'
      ? extractFestivalName(event.name)
      : performers[0]?.name ?? event.name;

  return {
    tmEventId: event.id,
    title,
    date: event.dates.start.localDate,
    kind,
    venueName,
    venueCity: venue?.city?.name ?? null,
    performers,
    ticketUrl: isPrimaryEventUrl(event.url) ? event.url : null,
  };
}

export const searchRouter = router({
  /**
   * The user's own shows, artists and venues. Every word must match, with
   * the rule the Shows screen's search uses (`matchesSearchQuery`), and a
   * show matches across its artists, venue, city, title, tour and year, so
   * "phoebe greek 2023" finds one night. Each group returns its first
   * eight with the real total; `expand` names the groups to return in full.
   *
   * Matched in memory, not SQL: it is one person's shows, `shows.list`
   * already loads them whole, and Postgres here has no accent folding.
   */
  global: protectedProcedure
    .input(
      z.object({
        query: z.string().min(1).max(100),
        expand: z.array(z.enum(['shows', 'performers', 'venues'])).max(3).optional(),
      }),
    )
    .query(async ({ ctx, input }): Promise<GlobalSearchResults> => {
      const userId = ctx.session.user.id;
      const { query, expand } = input;
      const page = <T>(group: GlobalSearchGroup, rows: T[]) =>
        expand?.includes(group) ? rows : rows.slice(0, RESULT_LIMIT);

      const [showRows, followedVenues] = await Promise.all([
        ctx.db.query.shows.findMany({
          where: eq(shows.userId, userId),
          columns: {
            id: true,
            date: true,
            kind: true,
            state: true,
            productionName: true,
            tourName: true,
          },
          with: {
            venue: { columns: { id: true, name: true, city: true } },
            showPerformers: {
              columns: { role: true, sortOrder: true },
              with: { performer: { columns: { id: true, name: true, imageUrl: true } } },
            },
          },
        }),
        ctx.db
          .select({ id: venues.id, name: venues.name, city: venues.city })
          .from(userVenueFollows)
          .innerJoin(venues, eq(venues.id, userVenueFollows.venueId))
          .where(eq(userVenueFollows.userId, userId)),
      ]);

      // The user's own name for a venue is what they see, so search it too.
      const [venueNames, places] = await Promise.all([
        loadVenueNameOverrides(ctx.db, userId, [...showRows.map((s) => s.venue.id), ...followedVenues.map((v) => v.id)]),
        placesOf(ctx.db, showRows.map((s) => s.id)),
      ]);

      // ── Shows ───────────────────────────────────────────────────────
      const matchedShows = showRows
        .filter((s) =>
          matchesSearchQuery(query, [
            s.productionName,
            s.tourName,
            s.venue.name,
            places.get(s.id)?.name,
            venueNames.get(s.venue.id),
            s.venue.city,
            ...s.showPerformers.map((sp) => sp.performer.name),
            s.date?.slice(0, 4),
          ]),
        )
        // Newest first. Dateless rows (saved, no performance picked yet)
        // lead so they're surfaced for date-picking.
        .sort((a, b) =>
          a.date === b.date ? 0 : a.date === null ? -1 : b.date === null ? 1 : a.date < b.date ? 1 : -1,
        );

      // ── Performers and venues, with how many shows each has ─────────
      const performerById = new Map<string, GlobalPerformerResult>();
      const venueById = new Map<string, GlobalVenueResult & { canonicalName: string }>();
      const venueEntry = (v: { id: string; name: string; city: string | null }) => {
        let entry = venueById.get(v.id);
        if (!entry) {
          entry = {
            id: v.id,
            name: venueNames.get(v.id) ?? v.name,
            canonicalName: v.name,
            city: v.city ?? null,
            showCount: 0,
          };
          venueById.set(v.id, entry);
        }
        return entry;
      };
      for (const s of showRows) {
        venueEntry(s.venue).showCount += 1;
        for (const p of new Map(s.showPerformers.map((sp) => [sp.performer.id, sp.performer])).values()) {
          const entry = performerById.get(p.id);
          if (entry) entry.showCount += 1;
          else performerById.set(p.id, { ...p, showCount: 1 });
        }
      }
      for (const v of followedVenues) venueEntry(v);

      const byCount = (
        a: { name: string; showCount: number },
        b: { name: string; showCount: number },
      ) => b.showCount - a.showCount || a.name.localeCompare(b.name);
      const matchedPerformers = [...performerById.values()]
        .filter((p) => matchesSearchQuery(query, [p.name]))
        .sort(byCount);
      const matchedVenues = [...venueById.values()]
        .filter((v) => matchesSearchQuery(query, [v.name, v.canonicalName, v.city]))
        .sort(byCount);

      return {
        shows: page('shows', matchedShows).map((s) => {
          const headliner =
            s.showPerformers.find((sp) => sp.role === 'headliner' && sp.sortOrder === 0) ??
            s.showPerformers.find((sp) => sp.role === 'headliner');
          const isTheatreLike = s.kind === 'theatre' || s.kind === 'festival';
          return {
            id: s.id,
            date: s.date,
            kind: s.kind,
            state: s.state,
            title:
              (isTheatreLike && s.productionName) || headliner?.performer.name || 'Untitled',
            venueName: places.get(s.id)?.name ?? venueNames.get(s.venue.id) ?? s.venue.name,
            venueCity: s.venue.city ?? null,
          };
        }),
        performers: page('performers', matchedPerformers),
        venues: page('venues', matchedVenues).map(({ canonicalName: _, ...v }) => v),
        totals: {
          shows: matchedShows.length,
          performers: matchedPerformers.length,
          venues: matchedVenues.length,
        },
      };
    }),

  /**
   * Future-shows search — Ticketmaster events starting from now,
   * surfaced as a separate section in global search. Results are
   * filtered with the same watchability rule as Discover (no
   * film / unknown), so every row deep-links cleanly into
   * the Add flow.
   *
   * Best-effort: a Ticketmaster outage (or a missing API key) yields
   * an empty list rather than failing the whole search panel.
   */
  futureShows: protectedProcedure
    .input(z.object({ query: z.string().min(2).max(100) }))
    .query(async ({ ctx, input }): Promise<FutureShowResult[]> => {
      enforceRateLimit(`search.futureShows:${ctx.session.user.id}`, {
        max: 30,
        windowMs: 60_000,
      });

      // TM wants `YYYY-MM-DDTHH:mm:ssZ` — milliseconds trip a 400.
      const startDateTime = `${new Date().toISOString().split('.')[0]}Z`;

      let events: TMEvent[];
      try {
        // Interactive budget: an unreachable or rate-limited TM degrades
        // to an empty section within seconds instead of holding the panel.
        ({ events } = await searchEvents(
          {
            keyword: input.query.trim(),
            startDateTime,
            size: 20,
          },
          TM_INTERACTIVE,
        ));
      } catch (err) {
        // A busy or slow Ticketmaster is expected under the interactive
        // budget and fires per debounced keystroke: warn, so it doesn't
        // feed error_volume. Anything else is a real failure.
        const degraded =
          isTmRateLimited(err) ||
          (err instanceof Error && err.name === 'TimeoutError');
        const fields = { err, event: 'search.future_shows.failed', degraded };
        if (degraded) {
          log.warn(fields, 'Ticketmaster future-shows search degraded');
        } else {
          log.error(fields, 'Ticketmaster future-shows search failed');
        }
        return [];
      }

      const results: FutureShowResult[] = [];
      for (const event of events) {
        const mapped = mapTmEventToFutureShow(event);
        if (mapped) results.push(mapped);
        if (results.length >= RESULT_LIMIT) break;
      }
      return results;
    }),
});
