/**
 * What the daily email says: which shows are in it, which one leads, and the
 * words about each. Made from plain facts, so it can be tested without a
 * database. `notifications.ts` reads the facts and sends the email.
 */
import type { DigestStory } from '@showbook/emails';
import { addDays, isPointInAnyRegion, saleClock, saleName, type NoticeKind, type NoticeReason, type NoticeWords, type RegionBbox } from '@showbook/shared';

const DAY_MS = 24 * 3_600_000;
/** Tickets that went on sale this long ago, or haven't yet, belong to a show that was just announced. */
const FRESH_DAYS = 7;
export const MAX_FOLLOWED = 6;
const MAX_NEAR = 5;
const MAX_PER_VENUE = 2;

/** A show in Discover. */
export interface Listing {
  id: string;
  kind: DigestStory['kind'];
  headliner: string;
  headlinerPerformerId: string | null;
  venueId: string;
  venueName: string;
  city: string;
  venueLat: number | null;
  venueLng: number | null;
  timeZone: string | null;
  showDate: string;
  runStartDate: string | null;
  runEndDate: string | null;
  performanceDates: string[] | null;
  onSaleDate: Date | null;
  onSaleStatus: string;
  imageUrl: string | null;
  upcomingEvents: number | null;
}

export interface Sale {
  kind: 'public' | 'presale';
  name: string | null;
  startsAt: Date;
}

export interface FollowNotice {
  id: string;
  kind: NoticeKind;
  reasons: readonly NoticeReason[];
  words: NoticeWords;
  dates: readonly string[];
  /** Null when its listing is gone from Discover. */
  listing: Listing | null;
}

export interface Reader {
  today: string;
  now: Date;
  /** The next sale to open for a listing, if one is still ahead. */
  nextSale: ReadonlyMap<string, Sale>;
}

// ── Words ──────────────────────────────────────────────────────────────

const day = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });

/** "May 7", or with its year when that isn't obvious. */
function short(date: string, today: string): string {
  const text = day(date, { month: 'short', day: 'numeric' });
  return date > addDays(today, 330) ? `${text}, ${date.slice(0, 4)}` : text;
}

/** "May 7 – 9", "May 30 – Jun 2" */
export function rangeWords(first: string, last: string, today: string): string {
  if (first === last) return short(first, today);
  if (first.slice(0, 7) === last.slice(0, 7)) {
    const year = last > addDays(today, 330) ? `, ${last.slice(0, 4)}` : '';
    return `${day(first, { month: 'short', day: 'numeric' })} – ${Number(last.slice(8))}${year}`;
  }
  return `${day(first, { month: 'short', day: 'numeric' })} – ${short(last, today)}`;
}

function joinAnd(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** "today, 10 AM PT", by the venue's clock. */
function saleMomentWords(startsAt: Date, timeZone: string | null, now: Date): string {
  const on = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timeZone ?? 'America/New_York' }).format(at);
  const [today, opens] = [on(now), on(startsAt)];
  const when = opens === today ? 'today' : opens === addDays(today, 1) ? 'tomorrow' : day(opens, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${when}, ${saleClock(startsAt, timeZone ?? 'America/New_York')}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How its tickets stand. Nothing when nobody said. `when` starts in lower case. */
function saleState(listing: Listing, { nextSale, now }: Reader): { label: string; when: string } | null {
  if (listing.onSaleStatus === 'cancelled') return null;
  const next = nextSale.get(listing.id);
  // An open general sale says more than another presale.
  const open = listing.onSaleDate !== null && listing.onSaleDate <= now;
  if (next && !open) return { label: saleName(next), when: saleMomentWords(next.startsAt, listing.timeZone, now) };
  if (listing.onSaleStatus === 'sold_out') return { label: 'Tickets', when: 'sold out' };
  if (open) return { label: 'Tickets', when: 'on sale now' };
  if (listing.onSaleDate) return { label: 'General sale', when: saleMomentWords(listing.onSaleDate, listing.timeZone, now) };
  return null;
}

type SaleState = ReturnType<typeof saleState>;
const saleLines = (sale: SaleState) => (sale ? [{ label: sale.label, value: capital(sale.when) }] : []);
const saleNote = (sale: SaleState) => sale && (sale.label === 'Tickets' ? capital(sale.when) : `${sale.label} ${sale.when}`);

const cityOf = (listing: Listing): string | null => (listing.city === 'Unknown' || !listing.city ? null : listing.city);
const placeOf = (listing: Listing): string => [listing.venueName, cityOf(listing)].filter(Boolean).join(', ');

/** Only Ticketmaster's own pictures: they need no credit, and load without signing in. */
export function emailPicture(url: string | null): string | null {
  return url && URL.canParse(url) && new URL(url).protocol === 'https:' && new URL(url).hostname === 's1.ticketm.net' ? url : null;
}

// ── One act, one story ─────────────────────────────────────────────────

const plain = (name: string) => name.trim().toLowerCase();
const actKey = (listing: Listing) => listing.headlinerPerformerId ?? plain(listing.headliner);

interface Stop {
  listing: Listing;
  first: string;
  last: string;
  href: string;
}

const stopOf = (listing: Listing): Stop => ({
  listing,
  first: listing.runStartDate ?? listing.showDate,
  last: listing.runEndDate ?? listing.showDate,
  href: `/discover?show=${listing.id}`,
});

/** An act with every place it plays. */
function actStory(stops: Stop[], kicker: string, reader: Reader): DigestStory {
  const sorted = [...stops].sort((a, b) => a.first.localeCompare(b.first));
  const [first] = sorted as [Stop, ...Stop[]];
  const { listing } = first;
  const cities = [...new Set(sorted.flatMap((stop) => cityOf(stop.listing) ?? []))];
  const act = listing.headliner;
  const one = sorted.length === 1;
  const sales = sorted.map((stop) => saleState(stop.listing, reader));
  const sale = sales.find((state) => state !== null) ?? null;
  // One city's sale doesn't speak for the others.
  const differ = sales.some((state) => state?.label !== sale?.label || state?.when !== sale?.when);
  const saleStop = sorted[sales.indexOf(sale)];
  const inCity = sale && differ && saleStop ? ` in ${cityOf(saleStop.listing) ?? saleStop.listing.venueName}` : '';
  const where = one || cities.length === 0
    ? `at ${listing.venueName}`
    : cities.length > 3 ? `in ${cities.length} cities` : `in ${joinAnd(cities)}`;
  return {
    key: listing.id,
    kicker,
    title: `${act} ${where}`,
    text: null,
    lines: [
      ...(one
        ? [{ label: cityOf(listing) ?? listing.venueName, value: rangeWords(first.first, first.last, reader.today) }]
        : sorted.slice(0, 4).map((stop) => ({ label: placeOf(stop.listing), value: rangeWords(stop.first, stop.last, reader.today), href: stop.href }))),
      ...(sorted.length > 4 ? [{ label: `And ${sorted.length - 4} more`, value: '' }] : []),
      ...saleLines(sale).map((line) => ({ ...line, label: `${line.label}${inCity}` })),
    ],
    action: one && first.first === first.last ? 'See the show' : 'See the dates',
    // The artist's page has every date.
    href: one || !listing.headlinerPerformerId ? first.href : `/artists/${listing.headlinerPerformerId}`,
    image: emailPicture(listing.imageUrl),
    kind: listing.kind,
    // A run that has started has no first night to go to.
    date: first.first < reader.today && first.last >= reader.today ? reader.today : first.first,
    name: act,
    where: one
      ? [placeOf(listing), first.last > first.first ? `through ${short(first.last, reader.today)}` : null].filter(Boolean).join(', ')
      : sorted.slice(0, 3).map((stop) => `${cityOf(stop.listing) ?? stop.listing.venueName} ${rangeWords(stop.first, stop.last, reader.today)}`).join(', ') + (sorted.length > 3 ? ` and ${sorted.length - 3} more` : ''),
    note: sale && `${saleNote(sale)}${inCity}`,
  };
}

// ── Who they follow ────────────────────────────────────────────────────

function followKicker(reasons: ReadonlySet<NoticeReason>, act: string, venues: readonly string[]): string {
  if (reasons.has('artist') && reasons.has('venue')) return 'You follow the artist and the venue';
  if (reasons.has('artist')) return `You follow ${act}`;
  if (reasons.has('seen')) return `You’ve seen ${act}`;
  return venues.length === 1 ? `You follow ${venues[0]}` : 'You follow these venues';
}

/** Its general sale is new or still ahead. Before that has a time, a presale that is ahead says so. */
const isFresh = (listing: Listing, { now, nextSale }: Reader) =>
  listing.onSaleDate === null ? nextSale.has(listing.id) : listing.onSaleDate.getTime() > now.getTime() - FRESH_DAYS * DAY_MS;

/**
 * News about who they follow, what to lead with first: artists before venues,
 * then tickets that are new before ones long on sale, then the bigger act.
 */
export function followedStories(
  notices: readonly FollowNotice[],
  listed: readonly (Listing & { reason: 'venue' | 'artist' })[],
  reader: Reader,
): DigestStory[] {
  interface Item { stops: Stop[]; reasons: Set<NoticeReason>; notices: FollowNotice[] }
  const acts = new Map<string, Item>();
  const add = (key: string, stop: Stop | null, reasons: readonly NoticeReason[], notice?: FollowNotice) => {
    const item = acts.get(key) ?? { stops: [], reasons: new Set<NoticeReason>(), notices: [] };
    acts.set(key, item);
    if (stop) item.stops.push(stop);
    for (const reason of reasons) item.reasons.add(reason);
    if (notice) item.notices.push(notice);
  };
  for (const notice of notices) {
    const { listing, dates } = notice;
    // Who joins a bill, a longer run and a festival are news of their own.
    const ofAct = listing && (notice.kind === 'new_show' || notice.kind === 'added_night');
    add(
      ofAct ? actKey(listing) : notice.id,
      listing && { listing, first: dates[0]!, last: notice.kind === 'new_show' ? (listing.runEndDate ?? dates.at(-1)!) : dates.at(-1)!, href: `/notices/${notice.id}` },
      notice.reasons,
      notice,
    );
  }
  for (const listing of listed) add(actKey(listing), stopOf(listing), [listing.reason]);

  return [...acts.values()]
    .map((item) => {
      const [listing] = item.stops.map((stop) => stop.listing);
      const rank = [
        item.reasons.has('artist') || item.reasons.has('seen') ? 0 : 1,
        item.stops.some((stop) => isFresh(stop.listing, reader)) ? 0 : 1,
        -(listing?.upcomingEvents ?? 0),
      ];
      return { item, listing, rank };
    })
    .sort((a, b) => a.rank.map((n, i) => n - b.rank[i]!).find((n) => n !== 0) ?? 0)
    .map(({ item, listing }): DigestStory => {
      const [notice] = item.notices;
      if (notice && item.notices.length === 1 && item.stops.length <= 1) return noticeStory(notice, reader);
      const venues = [...new Set(item.stops.map((stop) => stop.listing.venueName))];
      return actStory(item.stops, followKicker(item.reasons, listing!.headliner, venues), reader);
    });
}

/** One notice, in the words its own page uses. */
function noticeStory({ id, kind, reasons, words, dates, listing }: FollowNotice, reader: Reader): DigestStory {
  const said = kind === 'support' || kind === 'festival';
  const sale = listing && saleState(listing, reader);
  const city = listing && cityOf(listing);
  return {
    key: id,
    kicker: said ? words.kicker : followKicker(new Set(reasons), listing?.headliner ?? 'the artist', listing ? [listing.venueName] : []),
    title: words.title,
    text: words.text,
    lines: [
      ...(city ? [{ label: 'City', value: city }] : []),
      ...words.email.lines,
      ...(words.email.lines.length === 1 ? saleLines(sale) : []),
    ],
    action: words.action,
    href: `/notices/${id}`,
    image: emailPicture(listing?.imageUrl ?? null),
    kind: listing?.kind ?? 'concert',
    date: dates[0]!,
    name: words.title,
    where: words.where,
    note: saleNote(sale),
  };
}

// ── Near them ──────────────────────────────────────────────────────────

/** Things Ticketmaster lists as shows that aren't one. */
const NOT_A_SHOW = /\b(wait ?list|season (tickets?|pass(es)?|subscriptions?)|bundles?|parking|gift cards?|memberships?|vouchers?|(day|weekend) pass(es)?|suite rentals?)\b/i;

export interface NearReader extends Reader {
  regions: readonly (RegionBbox & { id: string; cityName: string })[];
  /** The region with most of their own shows. */
  homeRegionId: string | null;
  /** Artists they were at a show of. */
  seenPerformerIds: ReadonlySet<string>;
}

/** A musical that stays has a thousand performances, which says nothing about its size. */
const MOST_COUNTED = 20;

/** How much an act is worth a place. One at home counts as if it were four times as big. */
function pull(listing: Listing, reader: NearReader): number {
  const home = reader.regions.find((region) => region.id === reader.homeRegionId);
  const atHome = home && listing.venueLat !== null && listing.venueLng !== null && isPointInAnyRegion(listing.venueLat, listing.venueLng, [home]);
  const size = listing.upcomingEvents ?? 0;
  const tours = listing.kind === 'concert' || listing.kind === 'comedy' || listing.kind === 'festival';
  return Math.log2(1 + (tours ? size : Math.min(size, MOST_COUNTED))) + (atHome ? 2 : 0);
}

/**
 * A few of the shows near them that were just announced, what they have seen
 * before first, then the bigger acts. When a show is played doesn't count: a
 * listing found late for next week has been on sale for months.
 */
export function nearStories(listings: readonly Listing[], reader: NearReader): DigestStory[] {
  const acts = new Map<string, Listing[]>();
  const taken: Listing[] = [];
  const candidates = listings
    .filter((listing) =>
      isFresh(listing, reader) && listing.onSaleStatus !== 'sold_out' && listing.onSaleStatus !== 'cancelled' && !NOT_A_SHOW.test(listing.headliner))
    // The plain name before "… 360°", sold apart for the same night.
    .sort((a, b) => a.headliner.length - b.headliner.length);
  for (const listing of candidates) {
    const again = taken.some((other) =>
      other.venueId === listing.venueId && other.showDate === listing.showDate && `${plain(listing.headliner)} `.startsWith(`${plain(other.headliner)} `));
    if (again) continue;
    taken.push(listing);
    acts.set(actKey(listing), [...(acts.get(actKey(listing)) ?? []), listing]);
  }
  const perVenue = new Map<string, number>();
  return [...acts.values()]
    .map((stops) => ({
      stops,
      seen: stops.some((stop) => stop.headlinerPerformerId !== null && reader.seenPerformerIds.has(stop.headlinerPerformerId)),
      pull: Math.max(...stops.map((stop) => pull(stop, reader))),
    }))
    .sort((a, b) => Number(b.seen) - Number(a.seen) || b.pull - a.pull || a.stops[0]!.headliner.localeCompare(b.stops[0]!.headliner))
    .filter(({ stops }) => {
      const venueId = stops[0]!.venueId;
      const count = (perVenue.get(venueId) ?? 0) + 1;
      perVenue.set(venueId, count);
      return count <= MAX_PER_VENUE;
    })
    .slice(0, MAX_NEAR)
    .map(({ stops, seen }) =>
      actStory(stops.map(stopOf), seen ? `Just announced. You’ve seen ${stops[0]!.headliner}` : 'Just announced near you', reader));
}

/** How much more Discover has that is new in each of their areas, home first. */
export function newByArea(listings: readonly Listing[], reader: NearReader): { name: string; count: number; href: string }[] {
  return reader.regions
    .map((region) => ({
      name: region.cityName,
      count: listings.filter((l) => l.venueLat !== null && l.venueLng !== null && isPointInAnyRegion(l.venueLat, l.venueLng, [region])).length,
      href: `/discover?tab=new&region=${region.id}`,
      home: region.id === reader.homeRegionId,
    }))
    .filter((area) => area.count > 0)
    .sort((a, b) => Number(b.home) - Number(a.home) || b.count - a.count)
    .map(({ home: _, ...area }) => area);
}

// ── Tickets that open today ────────────────────────────────────────────

export interface Opening {
  showId: string;
  sale: Sale;
  listing: Listing;
  date: string;
}

/** A show they watch whose tickets open before the next email. */
export function openingStory({ showId, sale, listing, date }: Opening, { today, now }: Reader): DigestStory {
  const when = saleMomentWords(sale.startsAt, listing.timeZone, now);
  return {
    key: showId,
    kicker: 'You’re watching this show',
    title: `${listing.headliner} tickets open ${when.replace(/^today, /, 'at ').replace(/^tomorrow, /, 'tomorrow at ')}`,
    text: null,
    lines: [
      { label: placeOf(listing), value: short(date, today) },
      { label: saleName(sale), value: capital(when) },
    ],
    action: 'Open the show',
    href: `/shows/${showId}`,
    image: emailPicture(listing.imageUrl),
    kind: listing.kind,
    date,
    name: listing.headliner,
    where: placeOf(listing),
    note: `${saleName(sale)} ${when}`,
  };
}
