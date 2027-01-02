/**
 * The private calendar: one address per account that a calendar app reads.
 *
 * An entry keeps its id for as long as the show exists. When what it says
 * changes, its sequence goes up, which is what makes a calendar take the new
 * version. A cancelled show stays in it as cancelled, because leaving it out
 * would tell most calendars nothing. The entry never has a seat, a price or a
 * note: whoever has the address can read it.
 */

import { createHash } from 'node:crypto';
import { and, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { calendarFeeds, shows, showSchedules, users, type Database } from '@showbook/db';
import { addDays, buildIcs, getHeadliner, isShowOver, placeOf, type IcsEvent, type StagePlace } from '@showbook/shared';
import { getAccess, type Access } from '../access-policy';
import { accessPolicyOn } from '../billing/mode';
import { generateForwardingToken } from '../inbound-email/config';
import { isRateLimited } from '../rate-limit';
import { placesOf } from '../show-clock';
import { canUseApp } from '../subscription';
import { loadVenueNameOverrides } from '../venue-names';
import { loadNights, scheduleChangesOn, type LoadedNight } from './night';

const HOUR = 3_600_000;
/** How long an entry is when no end was published, which it says itself. */
const USUAL_LENGTH_MS = 3 * HOUR;
/** What a calendar keeps of the past. */
const PAST_DAYS = 370;
const MOST_ENTRIES = 1000;

/** Whose calendar work this is: everything for Pro, one show for a pass, nothing otherwise. */
export async function calendarAccess(db: Database, userId: string, now: Date = new Date()): Promise<Access> {
  if (!(await canUseApp(db, userId))) return { tier: 'free' };
  return accessPolicyOn() ? getAccess(db, userId, now) : { tier: 'pro' };
}

const appUrl = () => (process.env.NEXTAUTH_URL ?? 'http://localhost:3001').replace(/\/+$/, '');

export const feedUrl = (token: string): string => `${appUrl()}/api/calendar/${token}.ics`;

export async function getFeed(db: Pick<Database, 'select'>, userId: string): Promise<string | null> {
  const [feed] = await db.select({ token: calendarFeeds.token }).from(calendarFeeds).where(eq(calendarFeeds.userId, userId));
  return feed ? feedUrl(feed.token) : null;
}

/** Makes the address, or returns the one there is. */
export async function openFeed(db: Database, userId: string): Promise<string> {
  await db.insert(calendarFeeds).values({ userId, token: generateForwardingToken() }).onConflictDoNothing({ target: calendarFeeds.userId });
  return (await getFeed(db, userId))!;
}

/** The address stops working at once. The next one is another. */
export async function revokeFeed(db: Pick<Database, 'delete'>, userId: string): Promise<void> {
  await db.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId));
}

/** Somebody reads one address far more often than a calendar app does. */
export class FeedBusyError extends Error {}

/** The entries of a feed, or null when nobody has that address or its owner may not sign in any more. */
export async function readFeed(
  db: Database,
  token: string,
  now: Date = new Date(),
  mayUse: (email: string | null) => boolean = () => true,
): Promise<string | null> {
  if (!scheduleChangesOn() || !/^[a-z2-7]{24}$/.test(token)) return null;
  const [feed] = await db
    .select({ userId: calendarFeeds.userId, email: users.email, approved: users.approved })
    .from(calendarFeeds)
    .innerJoin(users, eq(users.id, calendarFeeds.userId))
    .where(eq(calendarFeeds.token, token));
  if (!feed?.approved || !mayUse(feed.email)) return null;
  const { userId } = feed;
  // Somebody who has to subscribe first can't open Settings to revoke it.
  if (!(await canUseApp(db, userId))) return null;
  if (isRateLimited(`calendar:${userId}`, { max: 30, windowMs: 60_000 })) throw new FeedBusyError();
  const access = await calendarAccess(db, userId, now);
  const rows = (
    await loadNights(
      db,
      and(
        eq(shows.userId, userId),
        isNotNull(shows.date),
        gte(shows.date, addDays(now.toISOString().slice(0, 10), -PAST_DAYS)),
        or(inArray(shows.state, ['watching', 'ticketed']), isNotNull(showSchedules.calendarSequence)),
      ),
    )
  )
    .filter((row) => belongs(row, access, now))
    .sort((a, b) => b.show.date!.localeCompare(a.show.date!))
    .slice(0, MOST_ENTRIES);

  const ids = rows.map(({ show }) => show.id);
  const [titled, names, places] = await Promise.all([
    ids.length === 0
      ? []
      : db.query.shows.findMany({
          where: inArray(shows.id, ids),
          columns: { id: true, kind: true, productionName: true },
          with: { showPerformers: { with: { performer: true } } },
        }),
    loadVenueNameOverrides(db, userId, rows.map(({ venue }) => venue.id)),
    placesOf(db, ids),
  ]);
  const titles = new Map(titled.map((show) => [show.id, getHeadliner(show)]));
  const events: IcsEvent[] = [];
  for (const row of rows) {
    const entry = entryOf(row, titles.get(row.show.id) ?? 'Show', names.get(row.venue.id) ?? row.venue.name, places.get(row.show.id));
    events.push({ ...entry, revision: { ...(await publish(db, row, entry, now)), status: statusOf(row) } });
  }
  return buildIcs(events, { name: 'Showbook', refreshHours: 1 });
}

const statusOf = ({ night }: LoadedNight) =>
  night.status === 'scheduled' ? ('confirmed' as const) : night.status === 'postponed' ? ('tentative' as const) : ('cancelled' as const);

function belongs({ show, schedule, night, venue }: LoadedNight, access: Access, now: Date): boolean {
  const covered = access.tier === 'pro' ? show.state === 'ticketed' : access.tier === 'pass' && access.showId === show.id;
  if (covered) return true;
  // What was published stays when it is history, also after the plan ended. A
  // show still to come leaves with the plan, or when its ticket does.
  if (schedule?.calendarSequence == null) return false;
  const lastDay = show.kind === 'festival' && show.endDate ? show.endDate : show.date!;
  return (
    show.state === 'past' ||
    night.status === 'cancelled' ||
    (night.status === 'scheduled' && isShowOver({ lastDay, timeZone: night.timeZone ?? venue.timeZone, endsAt: night.endsAt }, now))
  );
}

function entryOf({ show, venue, night }: LoadedNight, title: string, venueName: string, stage?: StagePlace): Omit<IcsEvent, 'revision'> {
  const where = placeOf({ name: venueName }, stage).name;
  const prefix = night.status === 'scheduled' ? '' : night.status === 'postponed' ? 'Postponed: ' : 'Cancelled: ';
  const start = show.kind === 'festival' ? null : night.startsAt;
  const end = start && (night.endsAt && night.endsAt > start ? night.endsAt : new Date(start.getTime() + USUAL_LENGTH_MS));
  const notes = [
    night.status === 'postponed' && 'No new date yet. This is the old one.',
    night.status === 'scheduled' && start && !night.endsAt && 'The end time isn’t published, so this one is a guess.',
    night.status === 'scheduled' && !start && show.kind !== 'festival' && 'The start time isn’t known yet.',
  ].filter(Boolean);
  return {
    uid: `show-${show.id}@showbook`,
    summary: `${prefix}${title} @ ${where}`,
    when:
      start && end && night.status !== 'postponed'
        ? { start, end }
        : { startDate: show.date!, endDate: show.kind === 'festival' ? show.endDate : null },
    location: [where, venue.city, venue.stateRegion ?? venue.country].filter(Boolean).join(', '),
    ...(notes.length > 0 && { description: notes.join('\n') }),
    url: `${appUrl()}/shows/${show.id}`,
  };
}

/** The sequence of an entry, one higher than the last time if it says something else now. */
async function publish(db: Database, row: LoadedNight, entry: Omit<IcsEvent, 'revision'>, now: Date) {
  const { show, schedule } = row;
  const hash = createHash('sha256').update(JSON.stringify([entry, row.night.status])).digest('hex').slice(0, 32);
  if (schedule?.calendarHash === hash && schedule.calendarSequence !== null && schedule.calendarChangedAt) {
    return { sequence: schedule.calendarSequence, changedAt: schedule.calendarChangedAt };
  }
  // Two calendars reading at once count one change once.
  const [written] = await db
    .insert(showSchedules)
    .values({ showId: show.id, calendarSequence: 0, calendarHash: hash, calendarChangedAt: now })
    .onConflictDoUpdate({
      target: showSchedules.showId,
      set: { calendarSequence: sql`coalesce(${showSchedules.calendarSequence} + 1, 0)`, calendarHash: hash, calendarChangedAt: now },
      setWhere: or(isNull(showSchedules.calendarHash), sql`${showSchedules.calendarHash} <> ${hash}`),
    })
    .returning({ sequence: showSchedules.calendarSequence, changedAt: showSchedules.calendarChangedAt });
  const stored =
    written ??
    (
      await db
        .select({ sequence: showSchedules.calendarSequence, changedAt: showSchedules.calendarChangedAt })
        .from(showSchedules)
        .where(eq(showSchedules.showId, show.id))
    )[0];
  return { sequence: stored?.sequence ?? 0, changedAt: stored?.changedAt ?? now };
}

