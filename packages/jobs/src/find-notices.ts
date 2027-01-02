import { and, asc, eq, gt, gte, inArray, isNotNull, lt, ne, notExists, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import {
  announcements, announcementSupports, db, listedPerformances, listedProductions, performances, showNotices,
  showPerformers, shows, userPerformerFollows, userPreferences, userRegions, userVenueFollows, venues,
} from '@showbook/db';
import { paidWork, pushConfigured, queueNoticePush, showAlertsOn, wasThere } from '@showbook/api';
import { child } from '@showbook/observability';
import { addDays, isPointInAnyRegion, todayInTimeZone, type NoticeKind, type NoticeReason, type RegionBbox } from '@showbook/shared';

const log = child({ component: 'jobs.find-notices' });

/** More than a day, so a morning that was missed is made up for the next. A notice is only ever made once. */
const FRESH_MS = 36 * 3_600_000;
/** What following something brings in was there before, so it isn't news. */
const FOLLOW_FIRST_MS = 2 * 3_600_000;
/** More than this in one morning is one notification. */
const MAX_PUSHES = 3;

export interface FoundNotices {
  notices: number;
  users: number;
  pushes: number;
}

interface Night {
  date: string;
  time: string | null;
  performanceId: string | null;
  announcementId: string;
  /** Who else plays that night. */
  supportIds: string[];
  seenAt: Date;
  /** Where Ticketmaster's listing took the place of the venue's own. */
  site?: OnSite;
}

/** A night as the venue's own website had it in Discover. */
interface OnSite {
  title: string;
  seenAt: Date;
  /** The site gave only its first and last day. */
  run: boolean;
  /** The artists it was linked to. Only their followers could know of it. */
  performerIds: string[];
}

interface Listing {
  id: string;
  venueId: string;
  kind: string;
  headliner: string;
  productionName: string | null;
  performerId: string | null;
  supportIds: string[];
  dates: string[];
  discoveredAt: Date;
  /** The day it is there. */
  today: string;
  nights: Night[];
}

/** One piece of news, before it is known whose. */
interface News {
  kind: NoticeKind;
  subject: string;
  /** Only the bill is new: the nights were known. */
  bill: boolean;
  listing: Listing;
  nights: Night[];
  supportIds: string[];
  /** Those of them who are new on the bill, and since when. */
  newSupports: Map<string, Date>;
}

/**
 * Finds what is new for each person: a night added to what was listed, a run
 * that goes on longer, a new show, and followed artists on somebody else's
 * bill. Runs after the night's reading of Ticketmaster and the venues'
 * websites and asks nobody anything itself. Off with the alert screens.
 */
export async function findNotices(
  now: Date = new Date(),
  on: boolean = showAlertsOn(),
  /** For tests, which share a database. */
  only?: { userIds: string[]; venueIds: string[] },
): Promise<FoundNotices | null> {
  const since = new Date(now.getTime() - FRESH_MS);
  // Kept up while it is off, or all that happened meanwhile would be news when it is switched on.
  const newSupports = await recordSupports(now, since, only?.venueIds);
  if (!on) return null;
  // The venue's own day can still be yesterday's.
  const today = addDays(now.toISOString().slice(0, 10), -1);
  await db.delete(showNotices).where(lt(showNotices.lastDate, addDays(today, -30)));
  const news = await findNews(now, since, today, newSupports, only?.venueIds);
  const result: FoundNotices = { notices: 0, users: 0, pushes: 0 };
  if (news.length > 0) await tell(news, now, result, only?.userIds);
  log.info({ event: 'notices.found', news: news.length, ...result }, 'Looked for news about followed artists and venues');
  return result;
}

/** That a venue's website had it when it was read for the first time. All of that had been there all along. */
const fromFirstRead = (id: SQL | AnyColumn) => sql<boolean>`EXISTS (
  SELECT 1 FROM listed_productions p
  WHERE p.id = ${id} AND p.first_seen_at < (SELECT min(f.first_seen_at) FROM listed_productions f WHERE f.source = p.source) + interval '1 hour')`;

/**
 * The nights that Ticketmaster lists now and the venue's own website had in
 * Discover before: a concert at that time, or the same title that day or
 * during that run. By Ticketmaster's performance.
 */
async function nightsOnSite(venueIds: string[]): Promise<Map<string, OnSite>> {
  if (venueIds.length === 0) return new Map();
  const rows = await db.execute<{ id: string; title: string; run: boolean; artists: string[] | null; seen_at: Date | string; started_at: Date | string }>(sql`
    SELECT DISTINCT ON (t.id) t.id, pr.title, lp.id IS NULL AS run, to_json(pr.shown_performer_ids) AS artists,
      coalesce(lp.first_seen_at, pr.first_seen_at) AS seen_at,
      (SELECT min(f.first_seen_at) FROM listed_productions f WHERE f.source = pr.source) AS started_at
    FROM listed_productions pr
    LEFT JOIN listed_performances lp
      ON lp.production_id = pr.id AND lp.shown_at IS NOT NULL AND lp.status = 'scheduled' AND lp.missing_since IS NULL
    JOIN performances t ON t.venue_id = pr.shown_venue_id AND t.source = 'ticketmaster'
    JOIN announcements ta ON ta.id = t.announcement_id
    CROSS JOIN LATERAL (SELECT lower(coalesce(ta.production_name, ta.headliner)) = lower(pr.title) AS title) same
    WHERE ${inArray(sql`pr.shown_venue_id`, venueIds)} AND CASE
      WHEN lp.id IS NOT NULL THEN t.local_date = lp.local_date AND (same.title OR (ta.kind = 'concert' AND t.local_time = lp.local_time))
      ELSE same.title AND t.local_date BETWEEN pr.run_start AND pr.shown_run_end END
    ORDER BY t.id, t.local_time IS NOT DISTINCT FROM lp.local_time DESC, seen_at`);
  return new Map([...rows].map((row) => [row.id, {
    title: row.title, run: row.run, performerIds: row.artists ?? [], seenAt: sinceFirstRead(new Date(row.seen_at), new Date(row.started_at)),
  }]));
}

/** Since when somebody could know of a night who follows this artist, or the venue without one. */
function knownSince(night: Night, performerId: string | null): Date {
  const { site, seenAt } = night;
  return site && site.seenAt < seenAt && (!performerId || site.performerIds.includes(performerId)) ? site.seenAt : seenAt;
}

/** All that a venue's first read found had been there all along. */
const sinceFirstRead = (seenAt: Date, startedAt: Date | null): Date =>
  startedAt !== null && seenAt.getTime() - startedAt.getTime() < 3_600_000 ? new Date(0) : seenAt;

/** Notes who is new on each bill. The first time everyone counts as known. */
async function recordSupports(now: Date, since: Date, venueIds?: string[]): Promise<Map<string, Map<string, Date>>> {
  const [started] = await db
    .select({ id: announcementSupports.performerId })
    .from(announcementSupports)
    .innerJoin(announcements, eq(announcements.id, announcementSupports.announcementId))
    .where(venueIds && inArray(announcements.venueId, venueIds))
    .limit(1);
  // One who was on the bill when it was listed has been there since then, and not since this run.
  const seenAt = sql`CASE
    WHEN ${!started} THEN NULL
    WHEN ${fromFirstRead(sql`a.id`)} AND NOT EXISTS (SELECT 1 FROM announcement_supports known WHERE known.announcement_id = a.id) THEN NULL
    WHEN a.discovered_at > ${since.toISOString()}::timestamptz
      AND NOT EXISTS (SELECT 1 FROM announcement_supports known WHERE known.announcement_id = a.id) THEN a.discovered_at
    ELSE ${now.toISOString()}::timestamptz END`;
  await db.execute(sql`
    INSERT INTO announcement_supports (announcement_id, performer_id, first_seen_at)
    SELECT DISTINCT a.id, p.id, ${seenAt}
    FROM announcements a CROSS JOIN LATERAL unnest(a.support_performer_ids) AS s(id) JOIN performers p ON p.id = s.id
    WHERE ${venueIds ? inArray(sql`a.venue_id`, venueIds) : sql`true`}
    ON CONFLICT DO NOTHING`);
  const rows = await db
    .select({ announcementId: announcementSupports.announcementId, performerId: announcementSupports.performerId, at: announcementSupports.firstSeenAt })
    .from(announcementSupports)
    .innerJoin(announcements, eq(announcements.id, announcementSupports.announcementId))
    .where(and(gt(announcementSupports.firstSeenAt, since), venueIds && inArray(announcements.venueId, venueIds)));
  const byListing = new Map<string, Map<string, Date>>();
  for (const { announcementId, performerId, at } of rows) {
    if (!byListing.has(announcementId)) byListing.set(announcementId, new Map());
    byListing.get(announcementId)!.set(performerId, at!);
  }
  return byListing;
}

const actOf = (l: Pick<Listing, 'kind' | 'performerId' | 'headliner' | 'productionName'>) =>
  l.kind === 'theatre' || l.kind === 'festival' || !l.performerId
    ? (l.productionName ?? l.headliner).trim().toLowerCase()
    : l.performerId;

async function findNews(
  now: Date, since: Date, today: string, newSupports: Map<string, Map<string, Date>>, venueIds?: string[],
): Promise<News[]> {
  // Where anything at all is new, and then all that is listed there.
  const touched = await db
    .selectDistinct({ venueId: performances.venueId })
    .from(performances)
    .where(and(gt(performances.firstSeenAt, since), gte(performances.localDate, today), venueIds && inArray(performances.venueId, venueIds)));
  const scraped = await db
    .selectDistinct({ venueId: announcements.venueId })
    .from(announcements)
    .where(and(
      gt(announcements.discoveredAt, since), gte(announcements.showDate, today),
      notExists(db.select({ one: sql`1` }).from(performances).where(eq(performances.announcementId, announcements.id))),
      venueIds && inArray(announcements.venueId, venueIds),
    ));
  const places = [...new Set([...touched, ...scraped].map((row) => row.venueId))];
  const listings = await readListings(places, [...newSupports.keys()], today, now);

  const acts = new Map<string, Listing[]>();
  for (const listing of listings) {
    const subject = `${listing.venueId}:${actOf(listing)}`;
    acts.set(subject, [...(acts.get(subject) ?? []), listing]);
  }
  const news: News[] = [];
  for (const [subject, same] of acts) {
    const nights = same.flatMap((listing) => listing.nights.filter((night) => night.date >= listing.today || night.seenAt <= since));
    const old = nights.filter((night) => night.seenAt <= since);
    // A VIP package is a listing of its own for a night we know.
    const isNew = (night: Night) =>
      night.seenAt > since &&
      !old.some((o) => o.date === night.date && (!o.time || !night.time || o.time === night.time));
    const fresh = nights.filter(isNew).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
    const last = old.map((night) => night.date).sort().at(-1);
    let whole: Listing[] = [];
    if (fresh.length > 0) {
      const listing = same.find((l) => l.id === fresh[0]!.announcementId)!;
      const kind: NoticeKind =
        listing.kind === 'festival' ? 'festival'
        : !last ? 'new_show'
        : listing.kind === 'theatre' && fresh.at(-1)!.date > last ? 'extension'
        : 'added_night';
      // More days of a festival that is known already aren't worth a word.
      if (kind !== 'festival' || !last) whole = same.filter((l) => fresh.some((night) => night.announcementId === l.id));
      if (whole.length > 0) {
        news.push({
          kind, subject, bill: false, listing, nights: fresh,
          supportIds: [...new Set(whole.flatMap((l) => l.supportIds))], newSupports: joined(whole, newSupports),
        });
      }
    }
    // Somebody new on a bill that was known. Not when another listing of the
    // same act had them already, as a VIP package does.
    const rest = same.filter((listing) => !whole.includes(listing) && newSupports.has(listing.id));
    const known = new Set([
      ...whole.flatMap((l) => l.supportIds),
      ...same.flatMap((l) => l.supportIds.filter((id) => !newSupports.get(l.id)?.has(id))),
    ]);
    const supports = new Map([...joined(rest, newSupports)].filter(([id]) => !known.has(id)));
    const on = rest.filter((listing) => listing.supportIds.some((id) => supports.has(id)));
    const ahead = on
      .flatMap((listing) => listing.nights.filter((night) => night.date >= listing.today))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (ahead.length === 0) continue;
    const listing = on.find((l) => l.id === ahead[0]!.announcementId)!;
    news.push({
      kind: listing.kind === 'festival' ? 'festival' : 'support', subject, bill: true, listing, nights: ahead,
      supportIds: [...new Set(on.flatMap((l) => l.supportIds))], newSupports: supports,
    });
  }
  return news;
}

/** The new support acts of several listings together, each since the first time. */
function joined(listings: Listing[], newSupports: Map<string, Map<string, Date>>): Map<string, Date> {
  const all = new Map<string, Date>();
  for (const [id, at] of listings.flatMap((listing) => [...(newSupports.get(listing.id) ?? [])])) {
    const before = all.get(id);
    if (!before || at < before) all.set(id, at);
  }
  return all;
}

async function readListings(venueIds: string[], ids: string[], today: string, now: Date): Promise<Listing[]> {
  if (venueIds.length === 0 && ids.length === 0) return [];
  const wanted = and(
    or(venueIds.length > 0 ? inArray(announcements.venueId, venueIds) : undefined, ids.length > 0 ? inArray(announcements.id, ids) : undefined),
    gte(sql`coalesce(${announcements.runEndDate}, ${announcements.showDate})`, today),
    ne(announcements.onSaleStatus, 'cancelled'),
  );
  const rows = await db
    .select({ announcement: announcements, timeZone: venues.timeZone, old: fromFirstRead(announcements.id) })
    .from(announcements)
    .innerJoin(venues, eq(venues.id, announcements.venueId))
    .where(wanted);
  if (rows.length === 0) return [];
  const played = await db
    .select({
      performance: performances,
      // A venue's own website was read before its shows were put in Discover.
      listedAt: listedPerformances.firstSeenAt,
      startedAt: sql<Date | null>`(SELECT min(l.first_seen_at) FROM listed_productions l WHERE l.source = ${listedProductions.source})`.mapWith(listedProductions.firstSeenAt),
    })
    .from(performances)
    .innerJoin(announcements, eq(announcements.id, performances.announcementId))
    .leftJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
    .leftJoin(listedProductions, eq(listedProductions.id, listedPerformances.productionId))
    .where(wanted);
  const onSite = await nightsOnSite([...new Set(rows.map((row) => row.announcement.venueId))]);
  const nights = new Map<string, Night[]>();
  for (const { performance: p, listedAt, startedAt } of played) {
    const site = onSite.get(p.id);
    const night: Night = {
      date: p.localDate, time: p.localTime?.slice(0, 5) ?? null, performanceId: p.id, announcementId: p.announcementId!, supportIds: [],
      seenAt: sinceFirstRead(listedAt ?? p.firstSeenAt, startedAt),
      ...(site && { site }),
    };
    const others = nights.get(night.announcementId) ?? [];
    // A listing whose nights were all called off has none left, and its dates don't stand in for them.
    nights.set(night.announcementId, p.status === 'scheduled' ? [...others, night] : others);
  }
  return rows.map(({ announcement: a, timeZone, old }) => {
    const dates = a.performanceDates?.length ? a.performanceDates : [a.showDate];
    const own = nights.get(a.id) ?? dates.map((date) => ({ date, time: null, performanceId: null, announcementId: a.id, supportIds: [], seenAt: old ? new Date(0) : a.discoveredAt }));
    return {
      id: a.id, venueId: a.venueId, kind: a.kind, headliner: a.headliner, productionName: a.productionName,
      performerId: a.headlinerPerformerId, supportIds: a.supportPerformerIds ?? [], dates, discoveredAt: a.discoveredAt,
      today: todayInTimeZone(timeZone ?? 'America/Los_Angeles', now),
      // Its nights can have been noted long after it was listed.
      nights: own.map((night) => ({
        ...night,
        supportIds: a.supportPerformerIds ?? [],
        seenAt: dates.length === 1 && a.discoveredAt < night.seenAt ? a.discoveredAt : night.seenAt,
      })),
    };
  });
}

interface Follow {
  userId: string;
  id: string;
  followedAt: Date | null;
}

async function tell(news: News[], now: Date, result: FoundNotices, onlyUsers?: string[]): Promise<void> {
  const artistIds = [...new Set(news.flatMap((n) => [n.listing.performerId, ...n.supportIds]).filter((id) => id !== null))];
  const venueIds = [...new Set(news.map((n) => n.listing.venueId))];
  const byArtist: Follow[] = artistIds.length === 0 ? [] : await db
    .select({ userId: userPerformerFollows.userId, id: userPerformerFollows.performerId, followedAt: userPerformerFollows.followedAt })
    .from(userPerformerFollows)
    .where(inArray(userPerformerFollows.performerId, artistIds));
  const byVenue: Follow[] = await db
    .select({ userId: userVenueFollows.userId, id: userVenueFollows.venueId, followedAt: userVenueFollows.followedAt })
    .from(userVenueFollows)
    .where(inArray(userVenueFollows.venueId, venueIds));
  const seen: Follow[] = artistIds.length === 0 ? [] : (await db
    .selectDistinct({ userId: shows.userId, id: showPerformers.performerId })
    .from(shows)
    .innerJoin(showPerformers, eq(showPerformers.showId, shows.id))
    .innerJoin(userPreferences, and(eq(userPreferences.userId, shows.userId), eq(userPreferences.seenArtistAlerts, true)))
    .where(and(eq(shows.state, 'past'), wasThere(), inArray(showPerformers.performerId, artistIds))))
    .map((row) => ({ ...row, followedAt: null }));

  const paid = await paidWork(db);
  const everyone = [...new Set([...byArtist, ...byVenue, ...seen].map((follow) => follow.userId))]
    .filter((id) => (!paid || paid.userIds.includes(id)) && (!onlyUsers || onlyUsers.includes(id)))
    .sort();
  if (everyone.length === 0) return;
  const preferences = new Map(
    (await db.select().from(userPreferences).where(inArray(userPreferences.userId, everyone))).map((row) => [row.userId, row]),
  );
  const regions = await db.select().from(userRegions).where(and(inArray(userRegions.userId, everyone), eq(userRegions.active, true)));
  const where = new Map(
    (await db.select({ id: venues.id, lat: venues.latitude, lng: venues.longitude }).from(venues).where(inArray(venues.id, venueIds))).map((v) => [v.id, v]),
  );

  for (const userId of everyone) {
    try {
      const mine = (follows: Follow[]) => new Map(follows.filter((f) => f.userId === userId).map((f) => [f.id, f.followedAt]));
      const wants = preferences.get(userId);
      const follows = wants?.followAlerts ?? true;
      const interests: Interests = {
        artists: follows ? mine(byArtist) : new Map(),
        venues: follows ? mine(byVenue) : new Map(),
        seen: mine(seen),
        near: (venueId) => {
          const own = regions.filter((region) => region.userId === userId) as RegionBbox[];
          const at = where.get(venueId);
          return own.length === 0 || (at?.lat != null && at.lng != null && isPointInAnyRegion(at.lat, at.lng, own));
        },
      };
      // Together, because a notice that is there counts as told.
      const { made, pushes } = await db.transaction(async (tx) => {
        const made = await noticesFor(tx, userId, news, now, interests);
        const push = made.length > 0 && pushConfigured() && wants?.pushNotifications !== false;
        return { made, pushes: push ? await queueNoticePush(tx, userId, made.length > MAX_PUSHES ? null : made, now) : 0 };
      });
      if (made.length === 0) continue;
      result.notices += made.length;
      result.users++;
      result.pushes += pushes;
    } catch (err) {
      log.error({ err, event: 'notices.failed', userId }, 'Notices could not be made for one person');
    }
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface Interests {
  artists: Map<string, Date | null>;
  venues: Map<string, Date | null>;
  seen: Map<string, Date | null>;
  near: (venueId: string) => boolean;
}

/** Makes one person's notices. Returns the ids of the new ones. */
async function noticesFor(tx: Tx, userId: string, news: News[], now: Date, { artists, venues: places, seen, near }: Interests): Promise<string[]> {
  const since = new Date(now.getTime() - FRESH_MS);
  const made: string[] = [];
  for (const item of news) {
    const { listing, bill: onlyBill } = item;
    const isNewTo = (night: Night, performerId: string | null) => knownSince(night, performerId) > since;
    /** Since when there is news for who follows this artist, or the venue without one. */
    const newSince = (performerId: string | null) =>
      item.nights.map((night) => knownSince(night, performerId)).filter((at) => at > since).sort((a, b) => a.getTime() - b.getTime())[0];
    const wasThere = (follows: Map<string, Date | null>, id: string | null, when: Date | undefined) => {
      if (!id || !when || !follows.has(id)) return false;
      const followed = follows.get(id);
      return !followed || when.getTime() - followed.getTime() > FOLLOW_FIRST_MS;
    };
    const close = near(listing.venueId);
    const reasons: NoticeReason[] = [];
    if (!onlyBill && close && wasThere(artists, listing.performerId, newSince(listing.performerId))) reasons.push('artist');
    if (!onlyBill && wasThere(places, listing.venueId, newSince(null))) reasons.push('venue');
    if (!onlyBill && close && !reasons.includes('artist') && wasThere(seen, listing.performerId, newSince(listing.performerId))) reasons.push('seen');

    // Who else of theirs is on the bill, and on one we knew, whether any of them is new.
    // Also under the name the venue's website gave it.
    const before = (await tx
      .select({ subject: showNotices.subject, title: showNotices.title, dates: showNotices.dates, performerIds: showNotices.performerIds })
      .from(showNotices)
      .where(and(eq(showNotices.userId, userId), eq(showNotices.venueId, listing.venueId))))
      .filter((row) => row.subject === item.subject || item.nights.some((night) => night.site?.title === row.title && (night.site.run || row.dates.includes(night.date))));
    /** The nights that news about this artist can be about: on a bill we knew, those the venue's website didn't name them for. */
    const billed = (id: string) => item.nights.filter((night) =>
      night.supportIds.includes(id) && (onlyBill ? !night.site?.performerIds.includes(id) : isNewTo(night, id)));
    const told = before.flatMap((row) => row.performerIds);
    const bill = (follows: Map<string, Date | null>) => {
      if (!close) return [];
      const known = item.supportIds.filter((id) => billed(id).length > 0 && wasThere(follows, id, item.newSupports.get(id) ?? newSince(id)));
      return !onlyBill || known.some((id) => item.newSupports.has(id) && !told.includes(id)) ? known : [];
    };
    const followed = bill(artists);
    const others = bill(seen).filter((id) => !followed.includes(id));
    let onBill = listing.kind === 'festival' ? [...followed, ...others] : followed.length > 0 ? followed : others;
    let kind = item.kind;
    if (onBill.length > 0 && (reasons.length === 0 || (listing.kind === 'festival' && !reasons.includes('artist')))) {
      if (listing.kind !== 'festival') kind = 'support';
      reasons.unshift(followed.length > 0 ? 'artist' : 'seen');
    }
    if (reasons.length === 0) continue;
    // At a venue they follow, a festival without anybody they know is one more show.
    if (kind === 'festival' && onBill.length === 0) kind = 'new_show';

    // Who is on the bill is said once, whichever night it is.
    const aboutBill = kind === 'support' || kind === 'festival';
    if (aboutBill) onBill = onBill.filter((id) => !told.includes(id));
    if (aboutBill && onBill.length === 0) continue;
    // Of a bill, only the nights that one of them plays.
    const about = aboutBill
      ? new Set(onBill.flatMap(billed))
      : new Set(item.nights.filter((night) => reasons.some((reason) => isNewTo(night, reason === 'venue' ? null : listing.performerId))));
    const played = item.nights.filter((night) => about.has(night));
    const known = item.nights.filter((night) => !about.has(night)).map((night) => night.date).sort().at(-1);
    if (known && listing.kind !== 'festival') {
      const longer = played.at(-1)!.date > known;
      if (kind === 'new_show') kind = listing.kind === 'theatre' && longer ? 'extension' : 'added_night';
      else if (kind === 'extension' && !longer) kind = 'added_night';
    }
    // A run they were told about is told whole.
    const toldDates = aboutBill ? [] : [
      ...before.flatMap((row) => row.dates),
      ...played.filter((night) => night.site?.run && before.some((row) => row.title === night.site!.title)).map((night) => night.date),
    ];
    const nights = await unsaved(tx, userId, { ...item, nights: played }, toldDates);
    if (nights.length === 0) continue;
    const dates = [...new Set(nights.map((night) => night.date))];
    const [row] = await tx
      .insert(showNotices)
      .values({
        userId, kind, reasons: [...new Set(reasons)], subject: item.subject,
        title: listing.productionName ?? listing.headliner,
        venueId: listing.venueId, announcementId: nights[0]!.announcementId, performanceId: nights[0]!.performanceId,
        performerIds: aboutBill ? onBill : [],
        dates, firstDate: dates[0]!, lastDate: dates.at(-1)!, createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: showNotices.id });
    if (row) made.push(row.id);
  }
  return made;
}

/** The nights they haven't saved, without those they were told about. */
async function unsaved(tx: Tx, userId: string, item: News, told: string[]): Promise<Night[]> {
  const saved = await tx
    .select({ date: shows.date, performanceId: shows.performanceId })
    .from(shows)
    .leftJoin(showPerformers, eq(showPerformers.showId, shows.id))
    .where(and(
      eq(shows.userId, userId), eq(shows.venueId, item.listing.venueId), isNotNull(shows.date),
      or(
        item.listing.performerId ? eq(showPerformers.performerId, item.listing.performerId) : undefined,
        eq(shows.productionName, item.listing.productionName ?? item.listing.headliner),
      ),
    ))
    .orderBy(asc(shows.date));
  return item.nights.filter((night) =>
    !told.includes(night.date) &&
    !saved.some((show) => (show.performanceId && night.performanceId ? show.performanceId === night.performanceId : show.date === night.date)));
}
