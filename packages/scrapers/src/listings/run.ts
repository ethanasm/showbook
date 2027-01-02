import { child } from '@showbook/observability';
import { isSiteProblem, readSource } from './read';
import { isSourceOn, LISTING_SOURCES, type ListingSource } from './sources';
import { storeRead } from './store';

const ownLog = child({ component: 'scrapers.listings' });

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
  sources: readonly ListingSource[] = LISTING_SOURCES.filter((source) => isSourceOn(source)),
  log: Pick<typeof ownLog, 'info' | 'warn' | 'error'> = ownLog,
): Promise<ListingsSummary> {
  const errors: unknown[] = [];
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
        skippedPages: read.skipped.length,
        durationMs: Date.now() - startedAt,
      };
      // Most likely the site changed and we misread it, so look at the page
      // before believing it. What was stored before is untouched.
      if (stored.dropped) {
        summary.dropped++;
        log.warn({ ...line, status: 'dropped', alert: 'action' }, 'A venue lists far fewer shows than last time');
      } else if (read.failed.length + read.skipped.length > 0) log.warn({ ...line, status: 'partial' }, 'Some of a venue\'s pages could not be read');
      else log.info({ ...line, status: 'ok' }, 'Venue listings read');
    } catch (err) {
      summary.failed++;
      if (!isSiteProblem(err)) {
        // Ours to fix. The other venues are still read, then the job fails.
        log.error({ err, event: 'listings.read', source: source.id, status: 'error' }, 'Venue listings crashed');
        errors.push(err);
        continue;
      }
      // The morning check speaks up when this lasts two days.
      log.warn(
        { err, event: 'listings.read', source: source.id, status: 'failed', durationMs: Date.now() - startedAt },
        'Venue listings could not be read',
      );
    }
  }
  if (errors.length > 0) throw errors[0];
  return summary;
}
