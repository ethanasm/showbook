import { Parser } from 'htmlparser2';
import { instantInZone } from '@showbook/shared';
import { z } from 'zod';
import { UnreadablePageError } from '../fetch-page';

export interface ListedPerformance {
  /** The site's own id for it, or `start:` and its local start. */
  sourceId: string;
  /** YYYY-MM-DD at the venue. */
  localDate: string;
  /** HH:MM at the venue, or null when only the day is published. */
  localTime: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  /** Null, like the fields after it, when the page doesn't say. */
  status: 'scheduled' | 'postponed' | 'cancelled' | null;
  room: string | null;
  ticketUrl: string | null;
  /** When tickets go on sale, if the site says. */
  saleStartsAt: Date | null;
  /**
   * Tickets are or were for sale, whatever the sale date says. Sold out
   * counts. Null when the page doesn't say, which is not a no.
   */
  salesOpened: boolean | null;
}

/** The calendar of the "Venture Event Manager" WordPress plugin, which the page fills in by asking for it. */
export interface CalendarRequest {
  url: string;
  calendarId: string;
  eventId: string;
}

export interface ProductionPage {
  title: string;
  performances: ListedPerformance[];
  calendar: CalendarRequest | null;
}

const MAX_TEXT = 300;
/** Far more than any run has. Past it, the page isn't what we think it is. */
const MAX_PERFORMANCES = 500;
const clean = (value: unknown): string | null =>
  (typeof value === 'string' && value.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, MAX_TEXT)) || null;

function httpUrl(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.trim() || !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
}

/** What a clock at the venue shows at that instant. */
function localParts(instant: Date, timeZone: string): { localDate: string; localTime: string } {
  const [localDate, time] = instant.toLocaleString('sv-SE', { timeZone }).split(' ');
  return { localDate: localDate!, localTime: time!.slice(0, 5) };
}

type Moment = Pick<ListedPerformance, 'localDate' | 'localTime'> & { at: Date | null };

/** A schema.org date: a day, a time at the venue, or a time with its offset. */
export function parseMoment(value: unknown, timeZone: string): Moment | null {
  const match =
    typeof value === 'string' &&
    /^(20\d{2}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value.trim());
  if (!match) return null;
  const [, day, time, offset] = match;
  // Date.parse moves February 30 to March on its own.
  const midnight = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) return null;
  if (!time) return { localDate: day!, localTime: null, at: null };
  const at = offset
    ? new Date(`${day}T${time}:00${offset.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`)
    : instantInZone(day!, time, timeZone);
  if (Number.isNaN(at.getTime())) return null;
  return { ...localParts(at, timeZone), at };
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

/** Every event in a schema.org block: in arrays, graphs and series, under any subtype. */
function eventsIn(node: unknown, depth = 0): Json[] {
  if (depth > 5) return [];
  if (Array.isArray(node)) return node.flatMap((child) => eventsIn(child, depth + 1));
  if (!isObject(node)) return [];
  const nested = [...listOf(node['@graph']), ...listOf(node.subEvent)].flatMap((child) => eventsIn(child, depth + 1));
  // A series or a run with its nights listed is not itself a performance.
  if (nested.length > 0) return nested;
  const isEvent = listOf(node['@type']).some((type) => typeof type === 'string' && /(^|[/:])(\w*Event|Festival)$/.test(type));
  return isEvent ? [node] : [];
}

function statusOf(value: unknown): ListedPerformance['status'] {
  if (typeof value !== 'string') return null;
  if (/EventCancell?ed$/.test(value)) return 'cancelled';
  if (/EventPostponed$/.test(value)) return 'postponed';
  return /Event(Scheduled|Rescheduled|MovedOnline)$/.test(value) ? 'scheduled' : null;
}

function fromEvent(event: Json, pageUrl: string, timeZone: string): ListedPerformance | null {
  const start = parseMoment(event.startDate, timeZone);
  if (!start) return null;
  const offer = listOf(event.offers).find(isObject);
  const ticketUrl = httpUrl(offer?.url, pageUrl);
  const availability = String(offer?.availability ?? '');
  const sale = parseMoment(offer?.availabilityStarts ?? offer?.validFrom, timeZone);
  return {
    sourceId: startId(start),
    localDate: start.localDate,
    localTime: start.localTime,
    startsAt: start.at,
    endsAt: parseMoment(event.endDate, timeZone)?.at ?? null,
    status: statusOf(event.eventStatus),
    room: clean(listOf(event.location).find(isObject)?.name),
    ticketUrl,
    // A sale published as a day counts from the start of it.
    saleStartsAt: sale && (sale.at ?? instantInZone(sale.localDate, '00:00', timeZone)),
    salesOpened: /(SoldOut|OutOfStock)$/.test(availability)
      ? true
      : /(PreOrder|PreSale)$/.test(availability)
        ? false
        : ticketUrl !== null && !/Discontinued$/.test(availability)
          ? true
          : null,
  };
}

const startId = (start: Pick<ListedPerformance, 'localDate' | 'localTime'>): string =>
  `start:${start.localDate}${start.localTime ? `T${start.localTime}` : ''}`;

export function parseProductionPage(html: string, pageUrl: string, timeZone: string): ProductionPage {
  let title = '';
  let calendar: CalendarRequest | null = null;
  const blocks: string[] = [];
  let inBlock = false;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'meta' && attrs.property === 'og:title' && attrs.content) title ||= attrs.content;
      if (name === 'script' && /^application\/ld\+json\b/i.test(attrs.type ?? '')) {
        inBlock = true;
        blocks.push('');
      }
      const url = attrs['vem-admin-url'] && httpUrl(attrs['vem-admin-url'], pageUrl);
      // The page may only send us back to its own site.
      if (url && attrs['vem-event'] && attrs['vem-calendar-id'] && new URL(url).origin === new URL(pageUrl).origin) {
        calendar ??= { url, calendarId: attrs['vem-calendar-id'], eventId: attrs['vem-event'] };
      }
    },
    ontext(text) {
      if (inBlock) blocks[blocks.length - 1] += text;
    },
    onclosetag(name) {
      if (name === 'script') inBlock = false;
    },
  });
  parser.end(html);

  const events = blocks.flatMap((block) => {
    if (!block.trim()) return [];
    try {
      return eventsIn(JSON.parse(block));
    } catch {
      // Without it we would take a cancelled show for one the page says nothing about.
      throw new UnreadablePageError("The page's event data is broken.");
    }
  });
  if (events.length > MAX_PERFORMANCES) throw tooMany();
  const name = clean(title) ?? clean(events[0]?.name);
  if (!name) throw new UnreadablePageError('The page loaded, but without a title.');
  const performances = new Map<string, ListedPerformance>();
  for (const event of events) {
    const performance = fromEvent(event, pageUrl, timeZone);
    if (performance && !performances.has(performance.sourceId)) performances.set(performance.sourceId, performance);
  }
  return { title: name, performances: [...performances.values()], calendar };
}

const tooMany = () => new UnreadablePageError('The page lists more performances than any run has.');

/** What the calendar's ticket button says about sales, or null when it says nothing. */
function buttonSays(label: string | null | undefined, hasLink: boolean): boolean | null {
  const text = clean(label);
  if (!text) return null;
  if (/^sold[ -]?out\b/i.test(text)) return true;
  if (!hasLink) return false;
  // The whole label: "Buy tickets from March 1" is not an open sale.
  if (/^(buy|book|get|purchase)( your)?( tickets?)?( now| here| online)?!?$/i.test(text)) return true;
  // "Limited availability" is neither.
  return /\b(soon|on[ -]sale|from|notif\w*|pre-?sale|not yet|opens?)\b/i.test(text) ? false : null;
}

const epoch = z.coerce.number().int().positive().max(4_102_444_800);
const calendarSchema = z.object({
  events: z.array(
    z.object({
      id: z.coerce.string().regex(/^[\w-]{1,40}$/),
      start: epoch,
      end: epoch.nullish().catch(null),
      tickets: z.string().nullish(),
      buytext: z.string().nullish(),
    }),
  ),
});

/**
 * Adds what only the calendar knows: the site's own id for each performance
 * and its ticket link. A performance that is in just one of the two is kept.
 */
export function withCalendar(
  performances: ListedPerformance[],
  body: string,
  pageUrl: string,
  timeZone: string,
): ListedPerformance[] {
  let parsed;
  try {
    parsed = calendarSchema.safeParse(JSON.parse(body));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) throw new UnreadablePageError("The page's calendar answered with something else.");
  if (parsed.data.events.length > MAX_PERFORMANCES) throw tooMany();
  const byStart = new Map(performances.filter((p) => p.startsAt).map((p) => [p.startsAt!.getTime(), p]));
  const merged = new Map<string, ListedPerformance>();
  for (const event of parsed.data.events) {
    const startsAt = new Date(event.start * 1000);
    const known = byStart.get(startsAt.getTime());
    byStart.delete(startsAt.getTime());
    const ticketUrl = httpUrl(event.tickets, pageUrl) ?? known?.ticketUrl ?? null;
    merged.set(event.id, {
      ...localParts(startsAt, timeZone),
      sourceId: event.id,
      startsAt,
      endsAt: known?.endsAt ?? (event.end ? new Date(event.end * 1000) : null),
      status: known?.status ?? null,
      room: known?.room ?? null,
      ticketUrl,
      saleStartsAt: known?.saleStartsAt ?? null,
      // The link can be up early, under "On sale March 1".
      salesOpened: buttonSays(event.buytext, ticketUrl !== null) ?? known?.salesOpened ?? (ticketUrl || clean(event.buytext) ? null : false),
    });
  }
  return [...merged.values(), ...byStart.values(), ...performances.filter((p) => !p.startsAt)];
}
