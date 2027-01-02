/**
 * A photo of a flyer: what it says, what the person already has for it, and
 * putting a listed performance on a watch that has no date yet.
 *
 * A flyer proves nothing was bought, so everything here ends in a watch. What
 * is not printed on it (the year, the start, the room) stays empty and is
 * asked, never worked out.
 */

import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { announcements, performances, shows, venues, type Database } from '@showbook/db';
import { InputMaxLength, isHttpsLink, isRealCalendarDate, todayInTimeZone } from '@showbook/shared';
import { getAccess } from './access-policy';
import { accessPolicyOn } from './billing/mode';
import { runForTarget } from './cost-actor';
import { PlanRequiredError } from './daily-limit';
import { readFlyerImage, type FlyerAnswer } from './groq';
import { showDetails } from './import-review';
import { savedShows } from './saved-show-tickets';
import { admitPassUse, passUseLeft } from './show-pass';
import { cleanTime, fitVenue, matchTicket, nameKey } from './ticket-match';

export interface FlyerStop {
  /** As printed: "03-06". The year is its own field because flyers rarely give one. */
  monthDay: string | null;
  year: number | null;
  time: string | null;
  venue: string | null;
  city: string | null;
}
export interface Flyer {
  title: string | null;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival' | null;
  link: string | null;
  stops: FlyerStop[];
  /** Read on a free show pass, which can read this same picture again but no other. */
  onPass: boolean;
}

const MAX_STOPS = 30;
const text = (value: string | null, max: number): string | null => value?.trim().replace(/\s+/g, ' ').slice(0, max) || null;

/** The model's answer with everything that can't be right left out. */
export function cleanFlyer(answer: FlyerAnswer, onPass = false): Flyer {
  const stops = new Map<string, FlyerStop>();
  for (const stop of answer.stops) {
    const monthDay = stop.month_day?.trim() ?? '';
    const year = Number(stop.year);
    const clean: FlyerStop = {
      // 2028 is a leap year, so February 29 counts until a year says otherwise.
      monthDay: isRealCalendarDate(`2028-${monthDay}`) ? monthDay : null,
      year: Number.isInteger(year) && year >= 1900 && year <= 2199 ? year : null,
      time: cleanTime(stop.time),
      venue: text(stop.venue, InputMaxLength.venueName),
      city: text(stop.city, InputMaxLength.venueCity),
    };
    const key = JSON.stringify(clean).toLowerCase();
    if ((clean.monthDay || clean.venue || clean.city) && !stops.has(key)) stops.set(key, clean);
  }
  const link = answer.link?.trim() ?? null;
  return {
    onPass,
    title: text(answer.title, InputMaxLength.performerName),
    kind: answer.kind,
    link: link && isHttpsLink(link) ? link : null,
    stops: [...stops.values()].slice(0, MAX_STOPS),
  };
}

/**
 * Reads the picture. On a free show pass it counts as the pass's one scan, and
 * the same picture sent again (a retry, a lost answer) doesn't count twice.
 */
export async function readFlyer(
  db: Database,
  userId: string,
  imageBase64: string,
  read: (image: string) => Promise<FlyerAnswer> = readFlyerImage,
  /** Counts the AI call, and throws at the day's limit. */
  charge: () => Promise<void> = async () => {},
): Promise<Flyer> {
  const access = accessPolicyOn() ? await getAccess(db, userId) : null;
  if (access?.tier !== 'pass') {
    await charge();
    return cleanFlyer(await read(imageBase64), false);
  }
  const key = createHash('sha256').update(imageBase64).digest('hex');
  // The plan first, then the day's limit, and only then is the scan used up.
  if (!(await passUseLeft(db, userId, 'flyer', key))) throw new PlanRequiredError('ai');
  await charge();
  if (!(await admitPassUse(db, userId, access.showId, 'flyer', key))) throw new PlanRequiredError('ai');
  return cleanFlyer(await runForTarget({ showId: access.showId }, () => read(imageBase64)), true);
}

export const flyerChoiceSchema = z.object({
  title: z.string().trim().min(1).max(InputMaxLength.performerName),
  date: z.string().refine(isRealCalendarDate),
  venue: z.string().trim().min(1).max(InputMaxLength.venueName),
  city: z.string().trim().max(InputMaxLength.venueCity).nullable(),
  time: z
    .string()
    .refine((value) => cleanTime(value) === value)
    .nullable(),
});
export type FlyerChoice = z.infer<typeof flyerChoiceSchema>;

/** What is listed under this name, in this place, on this day. */
async function listings(db: Database, choice: FlyerChoice) {
  const rows = await db
    .select({
      id: performances.id,
      time: performances.localTime,
      timeZone: performances.timeZone,
      date: performances.localDate,
      venueName: venues.name,
      venueCity: venues.city,
      headliner: announcements.headliner,
      production: announcements.productionName,
    })
    .from(performances)
    .innerJoin(announcements, eq(announcements.id, performances.announcementId))
    .innerJoin(venues, eq(venues.id, performances.venueId))
    .where(and(eq(performances.localDate, choice.date), eq(performances.status, 'scheduled')));
  const seen = new Set<string>();
  return rows
    .flatMap(({ headliner, production, ...row }) => {
      const time = cleanTime(row.time);
      const named = [headliner, production].some((name) => nameKey(name) === nameKey(choice.title));
      const there = fitVenue({ name: row.venueName, city: row.venueCity }, { name: choice.venue, city: choice.city });
      // Without a start it says no more than the flyer does.
      if (!time || !named || there !== 'yes' || (choice.time && choice.time !== time) || seen.has(time)) return [];
      seen.add(time);
      return [{ ...row, time }];
    })
    .sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * - `saved`: the person has a show that day that this is, or could be.
 * - `run`: they watch it with no date. `listings` holds the performances it could be put on.
 * - `new`: nothing saved is for it.
 */
export type FlyerStep = 'saved' | 'run' | 'new';

export async function reviewFlyer(db: Database, userId: string, choice: FlyerChoice) {
  const match = matchTicket(
    { headliner: choice.title, production_name: choice.title, venue_name: choice.venue, venue_city: choice.city, date: choice.date, time: choice.time, seat: null },
    await savedShows(db, userId, [choice.date]),
  );
  const fits = match.kind === 'match' ? [match.show] : match.kind === 'ask' ? match.shows : [];
  const dated = fits.filter((show) => show.date !== null);
  const step: FlyerStep = dated.length > 0 ? 'saved' : fits.length > 0 ? 'run' : 'new';
  return {
    step,
    /** Nothing about it is in doubt, so a second show would only be a copy. */
    certain: match.kind === 'match',
    shows: await showDetails(db, (dated.length > 0 ? dated : fits).sort((a, b) => a.id.localeCompare(b.id))),
    listings: step === 'run' ? await listings(db, choice) : [],
  };
}

/**
 * Puts a listed performance on a watch that had no date, because the person
 * said it is the one they meant. The room and the start come from the listing.
 * Asking again after a lost answer finds it done.
 */
export async function linkFlyer(
  db: Database,
  userId: string,
  input: { showId: string; performanceId: string; link?: string | null },
  now: Date = new Date(),
): Promise<'linked' | 'already'> {
  const [listed] = await db
    .select({ performance: performances, headliner: announcements.headliner, production: announcements.productionName })
    .from(performances)
    .innerJoin(announcements, eq(announcements.id, performances.announcementId))
    .where(and(eq(performances.id, input.performanceId), eq(performances.status, 'scheduled')));
  const show = (await savedShows(db, userId, listed ? [listed.performance.localDate] : [])).find((s) => s.id === input.showId);
  const gone = new TRPCError({ code: 'CONFLICT', message: 'This does not fit that show any more.' });
  const names = listed ? [listed.headliner, listed.production].map(nameKey).filter(Boolean) : [];
  // A day that is over at the venue is no day to watch for.
  const over = listed && listed.performance.localDate < todayInTimeZone(listed.performance.timeZone, now);
  if (!listed || over || !show || ![show.production, ...show.headliners].some((name) => names.includes(nameKey(name)))) throw gone;
  const { id, localDate, venueId, ticketUrl } = listed.performance;
  const [linked] = await db
    .update(shows)
    .set({
      date: localDate,
      performanceId: id,
      venueId,
      listedProductionId: sql`case when ${shows.venueId} = ${venueId} then ${shows.listedProductionId} end`,
      updatedAt: new Date(),
      // The flyer's link is the one just checked. A saved one stays over the listing's.
      ticketUrl: input.link || sql`coalesce(${shows.ticketUrl}, ${ticketUrl})`,
    })
    .where(and(eq(shows.id, input.showId), eq(shows.userId, userId), eq(shows.state, 'watching'), isNull(shows.date)))
    .returning({ id: shows.id });
  if (linked) return 'linked';
  const [current] = await db
    .select({ performanceId: shows.performanceId })
    .from(shows)
    .where(and(eq(shows.id, input.showId), eq(shows.userId, userId)));
  if (current?.performanceId === id) return 'already';
  throw gone;
}
