import { DomUtils, parseDocument } from 'htmlparser2';
import { addDays, instantInZone, todayInTimeZone } from '@showbook/shared';
import { UnreadablePageError } from '../fetch-page';
import { linkOf, textIn, withClass } from './dom';
import type { ListedProduction } from './read';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIME = /\bshow:? *(1[0-2]|0?[1-9])(?::([0-5]\d))? *([ap])\.?m/i;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const WEEKDAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\\.?';
/** What follows "moved to" when it is another day and not another venue: "February 11" is a day, "August Hall" isn't. */
const DAY = [
  `${MONTH} (?:\\d{1,2}|20\\d\\d)(?!\\d)`, '\\d{1,2}[/.]\\d{1,2}(?!\\d)', '\\d{1,2}(?::\\d{2})? ?[ap]\\.?m\\b',
  '(?:the )?\\d{1,2}(?:st|nd|rd|th)\\b(?! (?:st|street|ave|avenue)\\b)', '(?:an? )?(?:earlier|later|new|different|future|another) (?:date|day|night|time)\\b', 'tb[ad]\\b',
  `(?:next )?${WEEKDAY}(?: night)?(?=[\\s,]*(?:$|[^\\w\\s]|(?:at )?\\d|${MONTH} \\d))`,
].join('|');
const ELSEWHERE = new RegExp(`\\bmoved to (?!${DAY})`, 'i');
/** " com truise ", so that only whole words match. */
const words = (name: string) => ` ${name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/**
 * The list gives "Sat" and "1.2" and no year. The weekday settles which year
 * it is, so a date that fits none is refused and never guessed.
 */
export function dayOf(weekday: string, monthAndDay: string, today: string): string | null {
  const match = /^(\d{1,2})\.(\d{1,2})$/.exec(monthAndDay.trim());
  if (!match) return null;
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1, year - 1]) {
    const at = new Date(Date.UTC(y, Number(match[1]) - 1, Number(match[2])));
    const date = at.toISOString().slice(0, 10);
    // February 30 moves on to March by itself.
    if (at.getUTCDate() !== Number(match[2]) || WEEKDAYS[at.getUTCDay()] !== weekday.trim().slice(0, 3)) continue;
    // A show can stay listed for some days after it was.
    if (date >= addDays(today, -7) && date < addDays(today, 358)) return date;
  }
  return null;
}

/**
 * The list on the page of a club that sells through TicketWeb, as its
 * WordPress plugin writes it: one entry for each night, all on one page.
 */
export function parseTicketWebList(html: string, pageUrl: string, timeZone: string, now: Date): { productions: ListedProduction[]; failed: string[] } {
  const today = todayInTimeZone(timeZone, now);
  const items = withClass(parseDocument(html), 'tw-event-item');
  if (items.length === 0) throw new UnreadablePageError('The page loaded, but without its list of shows.');
  const productions = new Map<string, ListedProduction>();
  const failed: string[] = [];
  for (const item of items) {
    const name = withClass(item, 'tw-name')[0];
    const link = name && DomUtils.getElementsByTagName('a', name)[0];
    const title = textIn(name);
    const url = linkOf(link, pageUrl);
    if (!title || !url) {
      failed.push(pageUrl);
      continue;
    }
    // A pass for several nights is no night of its own.
    if (/\b(day|night|weekend)[ -]pass$/i.test(title)) continue;
    const localDate = dayOf(textIn(withClass(item, 'tw-day-of-week')[0]) ?? '', textIn(withClass(item, 'tw-event-date')[0]) ?? '', today);
    if (!localDate) {
      failed.push(url);
      continue;
    }
    const button = withClass(item, 'tw-buy-tix-btn')[0];
    const label = textIn(button) ?? '';
    const ticketUrl = linkOf(button, pageUrl);
    if (ELSEWHERE.test(title) || ELSEWHERE.test(label)) {
      // It goes on, somewhere else.
      productions.set(url, { url, title: title.replace(/\s*[-–—(]*\s*\bmoved to\b.*$/i, '') || title, performances: [], saleState: 'moved' });
      continue;
    }
    const time = TIME.exec(textIn(withClass(item, 'tw-event-time')[0]) ?? '');
    const localTime = time
      ? `${String((Number(time[1]) % 12) + (time[3]!.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${time[2] ?? '00'}`
      : null;
    const soldOut = /^sold[ -]?out\b/i.test(label);
    const onSale = soldOut || (!!ticketUrl && /^(buy|get) tickets?\b/i.test(label));
    const support = withClass(item, 'tw-attractions')
      .flatMap((el) => DomUtils.getElementsByTagName('span', el))
      .flatMap((el) => textIn(el) ?? [])
      // "with Com Truise, Matthew Dear" under "Com Truise b2b Matthew Dear".
      .filter((act) => !(words(act).trim() && words(title).includes(words(act))) && !/\b(tbd|tba|special guests?)\b/i.test(act));
    const heading = `${title} ${label}`;
    productions.set(url, {
      url,
      title,
      support,
      saleState: soldOut ? 'sold_out' : onSale ? 'on_sale' : null,
      performances: [
        {
          // Each night has a page of its own, so a new date is the same night moved.
          sourceId: 'night',
          localDate,
          localTime,
          startsAt: localTime ? instantInZone(localDate, localTime, timeZone) : null,
          endsAt: null,
          status: /\bcancell?ed\b/i.test(heading) ? 'cancelled' : /\bpostponed\b/i.test(heading) ? 'postponed' : 'scheduled',
          room: null,
          ticketUrl,
          saleStartsAt: null,
          salesOpened: onSale ? true : null,
        },
      ],
    });
  }
  return { productions: [...productions.values()], failed };
}
