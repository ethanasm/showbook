import { and, asc, eq, gt, gte, inArray, isNotNull, lt, notExists, or, sql } from 'drizzle-orm';
import {
  announcements, announcementSupports, db, listedPerformances, listedProductions, performances, showNotices,
  showPerformers, shows, userPerformerFollows, userPreferences, userRegions, userVenueFollows, venues,
} from '@showbook/db';
import { paidWork, pushConfigured, queueNoticePush, showAlertsOn } from '@showbook/api';
import { child } from '@showbook/observability';
import { addDays, isPointInAnyRegion, type NoticeKind, type NoticeReason, type RegionBbox } from '@showbook/shared';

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
  seenAt: Date;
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
  nights: Night[];
}

/** One piece of news, before it is known whose. */
interface News {
  kind: NoticeKind;
  subject: string;
  listing: Listing;
  nights: Night[];
  /** Support acts that are new on the bill. Empty when the listing itself is what is new. */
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
  if (!on) return null;
  const since = new Date(now.getTime() - FRESH_MS);
  // The venue's own day can still be yesterday's.
  const today = addDays(now.toISOString().slice(0, 10), -1);
  await db.delete(showNotices).where(lt(showNotices.lastDate, addDays(today, -30)));
  const newSupports = await recordSupports(now, since, only?.venueIds);
  const news = await findNews(since, today, newSupports, only?.venueIds);
  const result: FoundNotices = { notices: 0, users: 0, pushes: 0 };
  if (news.length > 0) await tell(news, now, result, only?.userIds);
  log.info({ event: 'notices.found', news: news.length, ...result }, 'Looked for news about followed artists and venues');
  return result;
}

/** Notes who is new on each bill. The first time everyone counts as known. */
async function recordSupports(now: Date, since: Date, venueIds?: string[]): Promise<Map<string, Map<string, Date>>> {
  const [started] = await db.select({ id: announcementSupports.performerId }).from(announcementSupports).limit(1);
  await db.execute(sql`
    INSERT INTO announcement_supports (announcement_id, performer_id, first_seen_at)
    SELECT DISTINCT a.id, p.id, ${started ? now.toISOString() : null}::timestamptz
    FROM announcements a CROSS JOIN LATERAL unnest(a.support_performer_ids) AS s(id) JOIN performers p ON p.id = s.id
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
  since: Date, today: string, newSupports: Map<string, Map<string, Date>>, venueIds?: string[],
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
  const listings = await readListings(places, [...newSupports.keys()], today);

  const acts = new Map<string, Listing[]>();
  for (const listing of listings) {
    const subject = `${listing.venueId}:${actOf(listing)}`;
    acts.set(subject, [...(acts.get(subject) ?? []), listing]);
  }
  const news: News[] = [];
  for (const [subject, same] of acts) {
    const nights = same.flatMap((listing) => listing.nights);
    const old = nights.filter((night) => night.seenAt <= since);
    // A VIP package is a listing of its own for a night we know.
    const isNew = (night: Night) =>
      night.seenAt > since && night.date >= today &&
      !old.some((o) => o.date === night.date && (!o.time || !night.time || o.time === night.time));
    const fresh = nights.filter(isNew).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
    const last = old.map((night) => night.date).sort().at(-1);
    if (fresh.length > 0) {
      const listing = same.find((l) => l.id === fresh[0]!.announcementId)!;
      const kind: NoticeKind =
        listing.kind === 'festival' ? 'festival'
        : !last ? 'new_show'
        : listing.kind === 'theatre' && fresh.at(-1)!.date > last ? 'extension'
        : 'added_night';
      // More days of a festival that is known already aren't worth a word.
      if (kind !== 'festival' || !last) news.push({ kind, subject, listing, nights: fresh, newSupports: newSupports.get(listing.id) ?? new Map() });
    }
    for (const listing of same) {
      const supports = newSupports.get(listing.id);
      if (!supports || news.some((n) => n.listing === listing)) continue;
      const ahead = listing.nights.filter((night) => night.date >= today).sort((a, b) => a.date.localeCompare(b.date));
      if (ahead.length === 0) continue;
      news.push({
        kind: listing.kind === 'festival' ? 'festival' : 'support',
        subject: `${subject}:bill`, listing, nights: ahead, newSupports: supports,
      });
    }
  }
  return news;
}

async function readListings(venueIds: string[], ids: string[], today: string): Promise<Listing[]> {
  if (venueIds.length === 0 && ids.length === 0) return [];
  const rows = await db
    .select()
    .from(announcements)
    .where(and(
      or(venueIds.length > 0 ? inArray(announcements.venueId, venueIds) : undefined, ids.length > 0 ? inArray(announcements.id, ids) : undefined),
      gte(sql`coalesce(${announcements.runEndDate}, ${announcements.showDate})`, today),
    ));
  if (rows.length === 0) return [];
  const played = await db
    .select({
      performance: performances,
      // A venue's own website was read before its shows were put in Discover.
      listedAt: listedPerformances.firstSeenAt,
      // All that its first read found had been there all along.
      startedAt: sql<Date | null>`(SELECT min(l.first_seen_at) FROM listed_productions l WHERE l.source = ${listedProductions.source})`.mapWith(listedProductions.firstSeenAt),
    })
    .from(performances)
    .leftJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
    .leftJoin(listedProductions, eq(listedProductions.id, listedPerformances.productionId))
    .where(and(inArray(performances.announcementId, rows.map((row) => row.id)), eq(performances.status, 'scheduled')));
  const nights = new Map<string, Night[]>();
  for (const { performance: p, listedAt, startedAt } of played) {
    const seenAt = listedAt ?? p.firstSeenAt;
    const baseline = startedAt !== null && seenAt.getTime() - startedAt.getTime() < 3_600_000;
    const night: Night = {
      date: p.localDate, time: p.localTime?.slice(0, 5) ?? null, performanceId: p.id, announcementId: p.announcementId!,
      seenAt: baseline ? new Date(0) : seenAt,
    };
    nights.set(night.announcementId, [...(nights.get(night.announcementId) ?? []), night]);
  }
  return rows.map((a) => {
    const dates = a.performanceDates?.length ? a.performanceDates : [a.showDate];
    const own = nights.get(a.id) ?? dates.map((date) => ({ date, time: null, performanceId: null, announcementId: a.id, seenAt: a.discoveredAt }));
    return {
      id: a.id, venueId: a.venueId, kind: a.kind, headliner: a.headliner, productionName: a.productionName,
      performerId: a.headlinerPerformerId, supportIds: a.supportPerformerIds ?? [], dates, discoveredAt: a.discoveredAt,
      // Its nights can have been noted long after it was listed.
      nights: dates.length === 1 ? own.map((night) => (a.discoveredAt < night.seenAt ? { ...night, seenAt: a.discoveredAt } : night)) : own,
    };
  });
}

interface Follow {
  userId: string;
  id: string;
  followedAt: Date | null;
}

async function tell(news: News[], now: Date, result: FoundNotices, onlyUsers?: string[]): Promise<void> {
  const artistIds = [...new Set(news.flatMap((n) => [n.listing.performerId, ...n.listing.supportIds]).filter((id) => id !== null))];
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
    .where(and(eq(shows.state, 'past'), inArray(showPerformers.performerId, artistIds))))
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
      const made = await noticesFor(userId, news, now, {
        artists: follows ? mine(byArtist) : new Map(),
        venues: follows ? mine(byVenue) : new Map(),
        seen: mine(seen),
        near: (venueId) => {
          const own = regions.filter((region) => region.userId === userId) as RegionBbox[];
          const at = where.get(venueId);
          return own.length === 0 || (at?.lat != null && at.lng != null && isPointInAnyRegion(at.lat, at.lng, own));
        },
      });
      if (made.length === 0) continue;
      result.notices += made.length;
      result.users++;
      if (pushConfigured() && wants?.pushNotifications !== false) {
        result.pushes += await queueNoticePush(db, userId, made.length > MAX_PUSHES ? null : made, now);
      }
    } catch (err) {
      log.error({ err, event: 'notices.failed', userId }, 'Notices could not be made for one person');
    }
  }
}

interface Interests {
  artists: Map<string, Date | null>;
  venues: Map<string, Date | null>;
  seen: Map<string, Date | null>;
  near: (venueId: string) => boolean;
}

/** Makes one person's notices. Returns the ids of the new ones. */
async function noticesFor(userId: string, news: News[], now: Date, { artists, venues: places, seen, near }: Interests): Promise<string[]> {
  const made: string[] = [];
  for (const item of news) {
    const { listing } = item;
    const at = item.nights.map((night) => night.seenAt).sort((a, b) => a.getTime() - b.getTime())[0]!;
    const wasThere = (follows: Map<string, Date | null>, id: string | null, when: Date) => {
      if (!id || !follows.has(id)) return false;
      const since = follows.get(id);
      return !since || when.getTime() - since.getTime() > FOLLOW_FIRST_MS;
    };
    const close = near(listing.venueId);
    const wholeListing = item.kind !== 'support' && !item.subject.endsWith(':bill');
    const reasons: NoticeReason[] = [];
    if (wholeListing && close && wasThere(artists, listing.performerId, at)) reasons.push('artist');
    if (wholeListing && wasThere(places, listing.venueId, at)) reasons.push('venue');
    if (wholeListing && close && !reasons.includes('artist') && wasThere(seen, listing.performerId, at)) reasons.push('seen');

    // Who else of theirs is on the bill, and for a listing we knew, who is new on it.
    const bill = (follows: Map<string, Date | null>) => {
      if (!close) return [];
      const known = listing.supportIds.filter((id) => wasThere(follows, id, item.newSupports.get(id) ?? at));
      return wholeListing || known.some((id) => item.newSupports.has(id)) ? known : [];
    };
    const followed = bill(artists);
    const others = bill(seen).filter((id) => !followed.includes(id));
    const onBill = listing.kind === 'festival' ? [...followed, ...others] : followed.length > 0 ? followed : others;
    let kind = item.kind;
    if (onBill.length > 0 && (reasons.length === 0 || (listing.kind === 'festival' && !reasons.includes('artist')))) {
      if (listing.kind !== 'festival') kind = 'support';
      reasons.unshift(followed.length > 0 ? 'artist' : 'seen');
    }
    if (reasons.length === 0) continue;
    // At a venue they follow, a festival without anybody they know is one more show.
    if (kind === 'festival' && onBill.length === 0) kind = 'new_show';

    const nights = await unsaid(userId, item, kind);
    if (nights.length === 0) continue;
    const dates = [...new Set(nights.map((night) => night.date))];
    const [row] = await db
      .insert(showNotices)
      .values({
        userId, kind, reasons: [...new Set(reasons)], subject: item.subject,
        title: listing.productionName ?? listing.headliner,
        venueId: listing.venueId, announcementId: nights[0]!.announcementId, performanceId: nights[0]!.performanceId,
        performerIds: kind === 'support' || kind === 'festival' ? onBill : [],
        dates, firstDate: dates[0]!, lastDate: dates.at(-1)!, createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: showNotices.id });
    if (row) made.push(row.id);
  }
  return made;
}

/** The nights they haven't been told about and haven't saved. */
async function unsaid(userId: string, item: News, kind: NoticeKind): Promise<Night[]> {
  const before = await db
    .select({ dates: showNotices.dates })
    .from(showNotices)
    .where(and(eq(showNotices.userId, userId), eq(showNotices.subject, item.subject)));
  // Who is on the bill is said once, whichever night it is.
  if (before.length > 0 && (kind === 'support' || kind === 'festival')) return [];
  const saved = await db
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
  const told = before.flatMap((row) => row.dates);
  return item.nights.filter((night) =>
    !told.includes(night.date) &&
    !saved.some((show) => (show.performanceId && night.performanceId ? show.performanceId === night.performanceId : show.date === night.date)));
}
