import { BlockedUrlError } from '@showbook/api';
import { fetchHtml, fetchPage, UnreadablePageError } from '../fetch-page';
import { parseProductionPage, withCalendar, type ListedPerformance } from './parse';
import type { ListingSource } from './sources';

/** Production pages read from one site a night. */
const MAX_PRODUCTIONS = 15;
const CALENDAR_DAYS = 550;

export interface ListedProduction {
  url: string;
  title: string;
  performances: ListedPerformance[];
}

export interface SourceRead {
  productions: ListedProduction[];
  /** Production pages that couldn't be read, by address. */
  failed: string[];
  /** Production pages past the limit, which were left out. */
  skipped: string[];
}

/** True for what is wrong with the site, false for what is wrong with us. */
export const isSiteProblem = (err: unknown): err is Error =>
  err instanceof UnreadablePageError || err instanceof BlockedUrlError;

/** Reads a venue's list of productions, then each production's page. Writes nothing. */
export async function readSource(source: ListingSource, now: Date): Promise<SourceRead> {
  const index = await fetchPage(source.indexUrl);
  const urls = new Set<string>();
  for (const link of index.links) {
    const url = new URL(link);
    url.hash = url.search = '';
    if (url.href.startsWith(source.productionPrefix) && url.href !== source.productionPrefix) urls.add(url.href);
  }

  const read: SourceRead = { productions: [], failed: [], skipped: [...urls].slice(MAX_PRODUCTIONS) };
  for (const url of [...urls].slice(0, MAX_PRODUCTIONS)) {
    try {
      read.productions.push(await readProduction(url, source, now));
    } catch (err) {
      if (!isSiteProblem(err)) throw err;
      read.failed.push(url);
    }
  }
  return read;
}

async function readProduction(url: string, source: ListingSource, now: Date): Promise<ListedProduction> {
  const page = await fetchHtml(url);
  // Sites send a page they removed to their home page.
  if (!page.url.startsWith(source.productionPrefix) || page.url === source.productionPrefix) throw new UnreadablePageError('The page leads somewhere else.');
  const { title, calendar, ...parsed } = parseProductionPage(page.html, page.url, source.timeZone);
  // With no calendar the page is all there is, so no ticket link means no sale.
  let performances = calendar
    ? parsed.performances
    : parsed.performances.map((p) => ({ ...p, salesOpened: p.salesOpened ?? false }));
  if (calendar) {
    const from = Math.floor(now.getTime() / 1000);
    // What the page's own script asks for, over all the months at once.
    const answer = await fetchHtml(calendar.url, {
      action: 'vem_get_events',
      id: calendar.calendarId,
      event: calendar.eventId,
      start: String(from),
      end: String(from + CALENDAR_DAYS * 86_400),
      moment: '',
      futureOnly: 'true',
    });
    performances = withCalendar(performances, answer.html, page.url, source.timeZone);
  }
  return { url, title, performances: performances.filter((p) => isAhead(p, now)) };
}

function isAhead(performance: ListedPerformance, now: Date): boolean {
  if (performance.startsAt) return performance.startsAt > now;
  // A day without a time: kept until it is over everywhere.
  return Date.parse(`${performance.localDate}T00:00:00Z`) > now.getTime() - 2 * 86_400_000;
}
