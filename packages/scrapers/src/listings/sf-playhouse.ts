import { DomUtils, parseDocument } from 'htmlparser2';
import { UnreadablePageError } from '../fetch-page';
import { linkOf, textIn, withClass } from './dom';

/** A production whose page says from when to when it runs, and not each performance. */
export interface RunPage {
  title: string;
  runStart: string;
  runEnd: string;
  /** The stage, when the page names one. */
  room: string | null;
  /** Its street, when the page gives one. */
  address: string | null;
  onSale: boolean;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const RUN = /^([a-z]{3,9})\.? (\d{1,2})(?:, (20\d{2}))? ?[-–—] ?(?:([a-z]{3,9})\.? )?(\d{1,2}), (20\d{2})$/i;

function day(month: string, date: string, year: number): string | null {
  const index = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  const at = new Date(Date.UTC(year, index, Number(date)));
  return index >= 0 && at.getUTCMonth() === index ? at.toISOString().slice(0, 10) : null;
}

/** "December 11, 2026 – February 6, 2027", or "April 16 – June 19, 2027". Null for anything else. */
export function parseRun(text: string): { runStart: string; runEnd: string } | null {
  const match = RUN.exec(text.replace(/\s+/g, ' ').trim());
  if (!match) return null;
  const [, fromMonth, fromDay, fromYear, toMonth, toDay, toYear] = match;
  const year = Number(toYear);
  const runEnd = day(toMonth ?? fromMonth!, toDay!, year);
  let runStart = day(fromMonth!, fromDay!, fromYear ? Number(fromYear) : year);
  // "December 11 – February 6, 2027" starts the year before.
  if (!fromYear && runStart && runEnd && runStart > runEnd) runStart = day(fromMonth!, fromDay!, year - 1);
  return runStart && runEnd && runStart <= runEnd ? { runStart, runEnd } : null;
}

/** San Francisco Playhouse's page of one production. Its dates and times are only in a ticket shop that needs a browser. */
export function parseRunPage(html: string, pageUrl: string): RunPage {
  const doc = parseDocument(html);
  const title = textIn(DomUtils.findOne((el) => el.name === 'h1', doc.children));
  const details = withClass(doc, 'playdescription')[0];
  const run = details && DomUtils.getElementsByTagName('h2', details).map((el) => parseRun(textIn(el) ?? '')).find(Boolean);
  if (!title || !run) throw new UnreadablePageError('The page loaded, but without the title or the dates of a production.');
  const room = textIn(withClass(details!, 'location')[0]);
  const tickets = withClass(doc, 'buytickets')[0];
  // "Creativity Theater • 221 4th Street • Yerba Buena Gardens", the street linked to a map.
  const where = room && tickets && DomUtils.getElementsByTagName('p', tickets).find((p) => textIn(p)?.startsWith(`${room} •`));
  return {
    title,
    ...run,
    room,
    address: where ? textIn(DomUtils.getElementsByTagName('a', where)[0]) : null,
    onSale: !!tickets && DomUtils.getElementsByTagName('a', tickets).some((a) => /^buy tickets\b/i.test(textIn(a) ?? '') && !!linkOf(a, pageUrl)),
  };
}
