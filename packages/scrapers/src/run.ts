import { db } from '@showbook/db';
import {
  announcements,
  shows,
  venues,
  venueScrapeRuns,
} from '@showbook/db';
import { and, eq, gte, isNotNull, lte, or, sql } from 'drizzle-orm';
import {
  BlockedUrlError,
  isDailyLimitError,
  matchOrCreatePerformer,
  parseScrapeConfig,
} from '@showbook/api';
import { fetchPage, RobotsDisallowedError, UnreadablePageError } from './fetch-page';
import { hasDates } from './html-text';
import { extractEventsFromPage, type ExtractedEvent } from './llm';
import { child } from '@showbook/observability';

const log = child({ component: 'scrapers.run' });

/** Early by up to this much still counts as due, so cron jitter can't skip a day. */
const DUE_SLACK_MS = 6 * 60 * 60 * 1000;

/**
 * Run scrapers for every venue with `scrapeConfig.type === 'llm'` that is due:
 * its last good run is at least `frequencyDays` old. A failed run doesn't
 * count, so the venue is tried again the next night. With `venueId`, scrape
 * that one venue now, due or not.
 *
 * Returns aggregate counts; per-venue results live in `venue_scrape_runs`.
 */
export async function runScrapers(opts: { venueId?: string } = {}): Promise<{
  attempted: number;
  succeeded: number;
  failed: number;
  eventsCreated: number;
  /** Configured, but checked recently enough. */
  notDue: number;
}> {
  const today = new Date().toISOString().slice(0, 10);

  // We can't filter by JSON shape in the WHERE here cleanly, so just pull
  // all venues with a non-null scrapeConfig and dispatch by parsed type.
  const candidateVenues = await db
    .select()
    .from(venues)
    .where(
      and(
        isNotNull(venues.scrapeConfig),
        opts.venueId ? eq(venues.id, opts.venueId) : undefined,
      ),
    );

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let eventsCreated = 0;
  let notDue = 0;

  for (const venue of candidateVenues) {
    const cfg = parseScrapeConfig(venue.scrapeConfig);
    if (!cfg || cfg.type !== 'llm') continue;
    if (!opts.venueId && !(await isDue(venue.id, cfg.frequencyDays))) {
      notDue++;
      continue;
    }
    attempted++;

    const [run] = await db
      .insert(venueScrapeRuns)
      .values({ venueId: venue.id, status: 'running' })
      .returning();

    const venueLog = log.child({ venueId: venue.id, venueName: venue.name, url: cfg.url });
    const startedAt = Date.now();
    venueLog.info({ event: 'scrape.venue.start' }, 'Scrape started');

    try {
      const page = await fetchPage(cfg.url);
      const venueDescriptor = await deriveVenueDescriptor(venue.id);
      const llm = await extractEventsFromPage({
        pageText: page.text,
        pageTitle: page.title,
        pageUrl: page.url,
        links: page.links,
        venueName: venue.name,
        venueCity: venue.city,
        venueRegion: venue.stateRegion ?? venue.country,
        venueDescriptor,
        todayISO: today,
      });

      if (llm.events.length === 0 && !hasDates(page.text)) {
        throw new UnreadablePageError(
          "The page loaded, but without any show dates. The site probably adds them with JavaScript, which Showbook can't run. Try another page that lists the shows, such as a list view or the season page.",
        );
      }

      const created = await persistScrapedEvents(venue.id, llm.events);

      await db
        .update(venueScrapeRuns)
        .set({
          status: 'success',
          completedAt: new Date(),
          eventsFound: llm.events.length + llm.rejected.length,
          eventsCreated: created,
          groqTokensUsed: llm.tokensUsed,
          pageHtmlExcerpt: page.text.slice(0, 2000),
        })
        .where(eq(venueScrapeRuns.id, run!.id));

      succeeded++;
      eventsCreated += created;
      venueLog.info(
        {
          event: 'scrape.venue.complete',
          eventsFound: llm.events.length,
          eventsRejected: llm.rejected.length,
          eventsCreated: created,
          tokensUsed: llm.tokensUsed,
          durationMs: Date.now() - startedAt,
        },
        'Scrape complete',
      );
      if (llm.rejected.length > 0) {
        venueLog.warn(
          { event: 'scrape.venue.quotes_rejected', rejected: llm.rejected.length },
          'Some events rejected by sourceQuote check',
        );
      }
    } catch (err) {
      const blocked = err instanceof BlockedUrlError;
      const msg = blocked
        ? err.reason === 'dns_resolution_failed'
          ? 'No website was found at that address. Check it in your browser.'
          : `Showbook isn't allowed to read that address (${err.reason}).`
        : err instanceof Error
          ? err.message
          : String(err);
      await db
        .update(venueScrapeRuns)
        .set({
          status: 'error',
          completedAt: new Date(),
          errorMessage: msg.slice(0, 1000),
        })
        .where(eq(venueScrapeRuns.id, run!.id));
      failed++;
      if (isDailyLimitError(err)) {
        // The system's daily allowance for paid calls is used up. Every
        // remaining venue would be refused the same way, so stop here with
        // one warn instead of an error per venue; tomorrow's run resumes.
        venueLog.warn(
          { event: 'scrape.daily_limit', limit: err.limit, attempted },
          'Scrape run stopped at the daily system allowance',
        );
        break;
      }
      if (blocked) {
        venueLog.warn(
          { event: 'scrape.venue.url_blocked', reason: err.reason },
          'Scrape URL blocked by SSRF guard',
        );
        continue;
      }
      if (err instanceof RobotsDisallowedError) {
        venueLog.warn({ event: 'scrape.venue.robots_disallowed' }, 'Disallowed by robots.txt');
        continue;
      }
      if (err instanceof UnreadablePageError) {
        // The site's doing, not a fault here, and it repeats every night.
        venueLog.warn({ err, event: 'scrape.venue.unreadable' }, 'Page could not be read');
        continue;
      }
      venueLog.error({ err, event: 'scrape.venue.failed', durationMs: Date.now() - startedAt }, 'Scrape failed');
    }
  }

  return { attempted, succeeded, failed, eventsCreated, notDue };
}

async function isDue(venueId: string, frequencyDays: number): Promise<boolean> {
  const since = new Date(Date.now() - frequencyDays * 86_400_000 + DUE_SLACK_MS);
  const [recent] = await db
    .select({ id: venueScrapeRuns.id })
    .from(venueScrapeRuns)
    .where(
      and(
        eq(venueScrapeRuns.venueId, venueId),
        eq(venueScrapeRuns.status, 'success'),
        gte(venueScrapeRuns.startedAt, since),
      ),
    )
    .limit(1);
  return !recent;
}

/**
 * Derive a short noun-phrase describing what kind of events the venue
 * usually hosts, used inside the LLM system prompt. Falls back to a
 * generic phrase when the venue has no past shows.
 */
async function deriveVenueDescriptor(venueId: string): Promise<string> {
  const rows = await db
    .select({ kind: shows.kind, count: sql<number>`count(*)::int` })
    .from(shows)
    .where(eq(shows.venueId, venueId))
    .groupBy(shows.kind)
    .orderBy(sql`count(*) desc`);

  const top = rows[0]?.kind;
  switch (top) {
    case 'concert':
      return 'concerts';
    case 'theatre':
      return 'theatre productions';
    case 'comedy':
      return 'comedy shows';
    case 'festival':
      return 'festivals';
    default:
      return 'live events';
  }
}

/**
 * Convert a list of extracted events into announcements, and return how many
 * are new. Runs keep their first and last night but no `performanceDates`: the
 * page gives a range, and filling in every day of it would invent
 * performances on dark nights.
 *
 * Exported for the integration test.
 */
export async function persistScrapedEvents(
  venueId: string,
  events: ExtractedEvent[],
): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);

  // Try to infer kind from venue history once; same heuristic as the
  // descriptor above.
  const [topKindRow] = await db
    .select({ kind: shows.kind })
    .from(shows)
    .where(eq(shows.venueId, venueId))
    .groupBy(shows.kind)
    .orderBy(sql`count(*) desc`)
    .limit(1);
  const kind = topKindRow?.kind ?? 'theatre';

  let created = 0;
  for (const event of events) {
    const start = event.startDate;
    const end = event.endDate && event.endDate > start ? event.endDate : start;
    // A run that has opened is still worth announcing until its last night.
    if (end < today) continue;
    const isRun = end > start;
    const url = event.url ?? null;

    const existing = await findExisting(venueId, event.title, start, end, url);
    if (existing) {
      // Ticketmaster (or a person) already announced it, with better data.
      if (existing.source !== 'scraped') continue;
      // Runs get extended and dates move. Once a run has opened its first
      // night is history, so a page that only says "through Feb 6" can't
      // move it to today.
      const first = existing.showDate < today && start > existing.showDate ? existing.showDate : start;
      await db
        .update(announcements)
        .set({
          showDate: first,
          runStartDate: first,
          runEndDate: end,
          performanceDates: end > first ? null : [first],
          ticketUrl: url ?? existing.ticketUrl,
        })
        .where(eq(announcements.id, existing.id));
      continue;
    }

    // A play or musical is a production, not an artist.
    const headlinerPerformerId =
      kind === 'theatre'
        ? null
        : (await matchOrCreatePerformer({ name: event.title })).performer.id;

    await db.insert(announcements).values({
      venueId,
      kind,
      headliner: event.title,
      headlinerPerformerId,
      support: event.supportActs?.length ? event.supportActs : null,
      productionName: kind === 'theatre' || isRun ? event.title : null,
      showDate: start,
      runStartDate: start,
      runEndDate: end,
      performanceDates: isRun ? null : [start],
      onSaleDate: null,
      onSaleStatus: 'announced',
      ticketUrl: url,
      source: 'scraped',
      sourceEventId: await stableId(venueId, event.title, start),
    });
    created++;
  }
  return created;
}

/**
 * The announcement this event already has at the venue, from any source: the
 * same title on overlapping dates. Two events whose own pages differ are two
 * events, whatever their titles say.
 */
async function findExisting(
  venueId: string,
  title: string,
  start: string,
  end: string,
  url: string | null,
) {
  const [row] = await db
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.venueId, venueId),
        or(
          sql`lower(${announcements.headliner}) = lower(${title})`,
          sql`lower(${announcements.productionName}) = lower(${title})`,
        ),
        lte(announcements.showDate, end),
        sql`coalesce(${announcements.runEndDate}, ${announcements.showDate}) >= ${start}`,
        url
          ? or(
              sql`${announcements.source} <> 'scraped'`,
              sql`${announcements.ticketUrl} is null`,
              eq(announcements.ticketUrl, url),
            )
          : undefined,
      ),
    )
    .limit(1);
  return row;
}

async function stableId(
  venueId: string,
  title: string,
  date: string,
): Promise<string> {
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
  const data = new TextEncoder().encode(`${venueId}::${title}::${date}`);
  if (subtle) {
    const hash = await subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback for older Node runtimes; require it lazily to avoid bundler errors.
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(data).digest('hex');
}
