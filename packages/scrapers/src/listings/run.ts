import { child } from '@showbook/observability';
import { isSiteProblem, readSource } from './read';
import { LISTING_SOURCES, type ListingSource } from './sources';
import { storeRead } from './store';

const log = child({ component: 'scrapers.listings' });

export interface ListingsSummary {
  sources: number;
  failed: number;
  /** Sources that list far fewer shows than last time. */
  dropped: number;
  newPerformances: number;
  ticketsOpened: number;
}

/**
 * Reads every source and stores what it lists, where no screen shows it.
 * One log line per source. Asks only the venues' own websites: nothing here
 * costs money or counts toward Ticketmaster's limit.
 */
export async function runListings(
  now: Date = new Date(),
  sources: readonly ListingSource[] = LISTING_SOURCES,
): Promise<ListingsSummary> {
  const summary: ListingsSummary = { sources: sources.length, failed: 0, dropped: 0, newPerformances: 0, ticketsOpened: 0 };
  for (const source of sources) {
    const startedAt = Date.now();
    try {
      const read = await readSource(source, now);
      const stored = await storeRead(source, read, now);
      const performances = read.productions.reduce((n, p) => n + p.performances.length, 0);
      summary.newPerformances += stored.newPerformances;
      summary.ticketsOpened += stored.ticketsOpened;
      const line = {
        event: 'listings.read',
        source: source.id,
        productions: read.productions.length,
        performances,
        ...stored,
        failedPages: read.failed.length,
        skippedPages: read.skipped,
        durationMs: Date.now() - startedAt,
      };
      // Most likely the site changed and we misread it, so look at the page
      // before believing it. What was stored before is untouched.
      const dropped = stored.expected > 0 && stored.missing * 2 > stored.expected;
      if (dropped) {
        summary.dropped++;
        log.warn({ ...line, status: 'dropped', alert: 'action' }, 'A venue lists far fewer shows than last time');
      } else if (read.failed.length > 0) log.warn({ ...line, status: 'partial' }, 'Some of a venue\'s pages could not be read');
      else log.info({ ...line, status: 'ok' }, 'Venue listings read');
    } catch (err) {
      if (!isSiteProblem(err)) throw err;
      summary.failed++;
      // The morning check speaks up when this lasts two days.
      log.warn(
        { err, event: 'listings.read', source: source.id, status: 'failed', durationMs: Date.now() - startedAt },
        'Venue listings could not be read',
      );
    }
  }
  return summary;
}
