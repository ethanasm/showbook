import { db } from '@showbook/db';
import {
  announcements,
  showAnnouncementLinks,
  shows,
  venues,
  venueScrapeRuns,
} from '@showbook/db';
import { and, desc, eq, inArray, isNotNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import {
  BlockedUrlError,
  isDailyLimitError,
  LISTING_PREFIX,
  matchOrCreatePerformer,
  parseScrapeConfig,
  type ScrapeConfig,
} from '@showbook/api';
import { fetchPage, RobotsDisallowedError, UnreadablePageError } from './fetch-page';
import { hasDates } from './html-text';
import { extractEventsFromPage, type ExtractedEvent } from './llm';
import { mergeEvents } from './merge-events';
import { child } from '@showbook/observability';

const log = child({ component: 'scrapers.run' });

/** Early by up to this much still counts as due, so cron jitter can't skip a day. */
const DUE_SLACK_MS = 6 * 60 * 60 * 1000;

/** The nightly run shares a 30-minute job with the Ticketmaster ingest. */
const NIGHTLY_BUDGET_MS = 8 * 60 * 1000;

/** Longer than any job that scrapes may run. */
const ABANDONED_AFTER_MS = 60 * 60 * 1000;

/**
 * Run scrapers for every venue with `scrapeConfig.type === 'llm'` that is due:
 * see `isDue`. With `venueId`, scrape that one venue now, due or not. The
 * nightly run stops starting venues when its time is up, and takes the ones
 * that have waited longest first, so the rest come first the next night.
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
  const runStartedAt = Date.now();
  const today = new Date().toISOString().slice(0, 10);

  // A deploy or an expired job leaves its run open, and nothing else closes it.
  await db
    .update(venueScrapeRuns)
    .set({
      status: 'error',
      completedAt: new Date(),
      errorMessage: 'The check was interrupted. Showbook will try again tonight.',
    })
    .where(
      and(
        eq(venueScrapeRuns.status, 'running'),
        lt(venueScrapeRuns.startedAt, new Date(Date.now() - ABANDONED_AFTER_MS)),
      ),
    );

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
    )
    .orderBy(
      sql`(select max(r.started_at) from venue_scrape_runs r where r.venue_id = ${venues.id}) asc nulls first`,
    );

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let eventsCreated = 0;
  let notDue = 0;

  for (const venue of candidateVenues) {
    const cfg = parseScrapeConfig(venue.scrapeConfig);
    if (!cfg || cfg.type !== 'llm') continue;
    if (!opts.venueId && !(await isDue(venue.id, cfg))) {
      notDue++;
      continue;
    }
    if (!opts.venueId && Date.now() - runStartedAt > NIGHTLY_BUDGET_MS) {
      log.warn({ event: 'scrape.budget_exhausted', attempted }, 'Nightly scrape ran out of time');
      break;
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
          eventsInvalid: llm.invalid,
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
        // The system's daily allowance, or the app's daily Groq limit, is used up. Every
        // remaining venue would be refused the same way, so stop here with
        // one warn instead of an error per venue; tomorrow's run resumes.
        venueLog.warn(
          { event: 'scrape.daily_limit', limit: err.limit, attempted },
          'Scrape run stopped at a daily limit',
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

/**
 * Due when the last finished check is `frequencyDays` old, failed, or was of
 * an address that has since been replaced.
 */
async function isDue(venueId: string, cfg: ScrapeConfig): Promise<boolean> {
  const [last] = await db
    .select({ status: venueScrapeRuns.status, startedAt: venueScrapeRuns.startedAt })
    .from(venueScrapeRuns)
    .where(and(eq(venueScrapeRuns.venueId, venueId), ne(venueScrapeRuns.status, 'running')))
    .orderBy(desc(venueScrapeRuns.startedAt))
    .limit(1);
  if (!last || last.status !== 'success') return true;
  if (cfg.savedAt && last.startedAt < new Date(cfg.savedAt)) return true;
  return last.startedAt.getTime() <= Date.now() - cfg.frequencyDays * 86_400_000 + DUE_SLACK_MS;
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
  extracted: ExtractedEvent[],
): Promise<number> {
  const events = mergeEvents(extracted);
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
  const written: string[] = [];
  for (const event of events) {
    const start = event.startDate;
    const end = event.endDate && event.endDate > start ? event.endDate : start;
    // A run that has opened is still worth announcing until its last night.
    if (end < today) continue;
    const isRun = end > start;
    const url = event.url ?? null;

    const matches = await findMatches(venueId, event.title, start, end);
    const better = matches.filter((m) => m.source !== 'scraped' || m.sourceEventId?.startsWith(LISTING_PREFIX));
    const scraped = matches.filter((m) => !better.includes(m) && !written.includes(m.id));
    if (better.length > 0) {
      // Ticketmaster, a person or the venue's own listings announced it too, with better data.
      await dropScraped(scraped.map((m) => m.id));
      continue;
    }
    // Links change (a ticket page one night, the show's own the next), so
    // another link is another show only if the page still lists it as one.
    const isOther = (link: string | null) =>
      link !== null && link !== url && events.some((e) => e !== event && e.url === link);
    const existing =
      scraped.find((m) => url && m.ticketUrl === url) ?? scraped.find((m) => !isOther(m.ticketUrl));
    if (existing) {
      written.push(existing.id);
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

    const [row] = await db.insert(announcements).values({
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
    }).returning({ id: announcements.id });
    written.push(row!.id);
    created++;
  }
  return created;
}

/** Announcements at the venue, from any source, with this title on overlapping dates. */
async function findMatches(venueId: string, title: string, start: string, end: string) {
  return db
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
      ),
    )
    .orderBy(announcements.showDate, announcements.id);
}

/** Delete scraped copies, except one a person's show is linked to. */
async function dropScraped(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .delete(announcements)
    .where(
      and(
        inArray(announcements.id, ids),
        sql`not exists (select 1 from ${showAnnouncementLinks} where ${showAnnouncementLinks.announcementId} = ${announcements.id})`,
      ),
    );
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
