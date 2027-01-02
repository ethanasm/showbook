import { BlockedUrlError } from '@showbook/api';
import { fetchHtml, fetchPage, UnreadablePageError } from '../fetch-page';
import { parseProductionPage, withCalendar, type ListedPerformance } from './parse';
import { parseRunPage } from './sf-playhouse';
import type { ListingSource } from './sources';
import { parseTicketWebList } from './ticketweb';

/** Production pages read from one site a night. */
const MAX_PRODUCTIONS = 15;
const CALENDAR_DAYS = 550;

export interface ListedProduction {
  url: string;
  title: string;
  performances: ListedPerformance[];
  /** From when to when, where the site doesn't name each performance. */
  run?: { start: string; end: string };
  /** The stage of the whole run, and its street when that isn't the company's. */
  room?: string | null;
  roomAddress?: string | null;
  support?: string[];
  saleState?: 'on_sale' | 'sold_out' | 'moved' | null;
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
  if (source.site === 'ticketweb') {
    const page = await fetchHtml(source.indexUrl);
    const { productions, failed } = parseTicketWebList(page.html, page.url, source.timeZone, now);
    return { productions, failed: failed.map((url) => (url === page.url ? source.indexUrl : url)), skipped: [] };
  }
  const index = await fetchPage(source.indexUrl);
  const urls = new Set<string>();
  for (const link of index.links) {
    const url = new URL(link);
    url.hash = url.search = '';
    if (isProduction(url.href, source, now)) urls.add(url.href);
  }
  // The old season goes before the new one is up, but a menu without any is a page we misread.
  if (source.site === 'runs' && urls.size === 0) throw new UnreadablePageError('The page loaded, but without its list of shows.');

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

const SEASON = /^\d{4}-(\d{4})-season\/[\w-]+\/$/;

function isProduction(url: string, source: ListingSource, now: Date): boolean {
  if (!url.startsWith(source.productionPrefix) || url === source.productionPrefix) return false;
  if (source.site !== 'runs') return true;
  // Menus keep links to shows of years ago.
  const season = SEASON.exec(url.slice(source.productionPrefix.length));
  return !!season && Number(season[1]) >= now.getUTCFullYear();
}

async function readProduction(url: string, source: ListingSource, now: Date): Promise<ListedProduction> {
  const page = await fetchHtml(url);
  // Sites send a page they removed to their home page.
  if (!isProduction(page.url, source, now)) throw new UnreadablePageError('The page leads somewhere else.');
  if (source.site === 'runs') {
    const { title, runStart, runEnd, room, address, onSale } = parseRunPage(page.html, page.url);
    const elsewhere = room !== null && room !== source.venue.name;
    return {
      url, title, performances: [], run: { start: runStart, end: runEnd }, room,
      roomAddress: elsewhere ? address : null, saleState: onSale ? 'on_sale' : null,
    };
  }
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
