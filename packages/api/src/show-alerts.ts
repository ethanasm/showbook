/**
 * What somebody wants to hear about, and when not. The notifications
 * themselves are in `sale-reminders.ts` and `push/`.
 */

import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import {
  performers, pushDevices, showPerformers, shows, userPreferences, venues, type Database,
} from '@showbook/db';
import { isTimeZone } from '@showbook/shared';
import { getAccess, type Access } from './access-policy';
import { accessPolicyOn } from './billing/mode';
import { pushConfigured } from './push/apns';

/**
 * Whether the screens for sales and alerts are shown. Off by default, so they
 * can be finished and tested without anybody meeting them.
 */
export const showAlertsOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.SHOW_ALERTS === 'on';

export interface AlertSettings {
  push: boolean;
  dailyEmail: boolean;
  follows: boolean;
  seenArtists: boolean;
  presalePrograms: string[];
  /** HH:MM by the clock in `timeZone`. The same time twice: no quiet hours. */
  quietStart: string;
  quietEnd: string;
  /** The clock quiet hours go by. What a phone says wins; a browser only fills it in. */
  timeZone: string | null;
}

export interface AlertSettingsView extends AlertSettings {
  /** Whether this server can reach phones at all. */
  pushAvailable: boolean;
  /** Whether one of their phones can be reached. */
  hasPhone: boolean;
  /** What their plan covers: everything, one show, or nothing. */
  tier: Access['tier'];
  /** Set on a pass: the show it is on. */
  passShowId: string | null;
  /** The show the screen was opened from, or the one a pass is on. */
  show: { id: string; title: string; muted: boolean } | null;
}

async function alertShow(db: Database, userId: string, showId: string): Promise<AlertSettingsView['show']> {
  const [show] = await db
    .select({ id: shows.id, muted: shows.alertsMuted, production: shows.productionName, venue: venues.name })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)));
  if (!show) return null;
  const [lead] = await db
    .select({ name: performers.name })
    .from(showPerformers)
    .innerJoin(performers, eq(performers.id, showPerformers.performerId))
    .where(eq(showPerformers.showId, showId))
    .orderBy(sql`${showPerformers.role} = 'headliner' desc`, asc(showPerformers.sortOrder))
    .limit(1);
  return { id: show.id, title: show.production ?? lead?.name ?? show.venue, muted: show.muted };
}

export async function getAlertSettings(
  db: Database,
  userId: string,
  showId: string | null = null,
  /** Where they are asking from, in case nothing is stored. */
  hereZone: string | null = null,
  now: Date = new Date(),
): Promise<AlertSettingsView> {
  const [prefs] = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const [phone] = await db
    .select({ id: pushDevices.id })
    .from(pushDevices)
    .where(and(eq(pushDevices.userId, userId), isNotNull(pushDevices.token)))
    .orderBy(desc(pushDevices.updatedAt))
    .limit(1);
  const access: Access = accessPolicyOn() ? await getAccess(db, userId, now) : { tier: 'pro' };
  const passShowId = access.tier === 'pass' ? access.showId : null;
  const about = showId ?? passShowId;
  return {
    push: prefs?.pushNotifications ?? true,
    dailyEmail: prefs?.emailNotifications ?? true,
    follows: prefs?.followAlerts ?? true,
    seenArtists: prefs?.seenArtistAlerts ?? false,
    presalePrograms: prefs?.presalePrograms ?? [],
    quietStart: (prefs?.quietStart ?? '22:00').slice(0, 5),
    quietEnd: (prefs?.quietEnd ?? '08:00').slice(0, 5),
    timeZone: prefs?.timeZone ?? (isTimeZone(hereZone) ? hereZone : null),
    pushAvailable: pushConfigured(),
    hasPhone: phone !== undefined,
    tier: access.tier,
    passShowId,
    show: about ? await alertShow(db, userId, about) : null,
  };
}

/** Saves what is given and leaves the rest as it is. */
export async function saveAlertSettings(db: Database, userId: string, input: Partial<AlertSettings>): Promise<void> {
  const programs = input.presalePrograms?.map((name) => name.trim()).filter(Boolean);
  const values = {
    pushNotifications: input.push,
    emailNotifications: input.dailyEmail,
    followAlerts: input.follows,
    seenArtistAlerts: input.seenArtists,
    presalePrograms: programs?.filter((name, i) => programs.findIndex((p) => p.toLowerCase() === name.toLowerCase()) === i),
    quietStart: input.quietStart,
    quietEnd: input.quietEnd,
  };
  if (Object.values(values).every((value) => value === undefined)) return;
  const timeZone = isTimeZone(input.timeZone) ? input.timeZone : undefined;
  await db
    .insert(userPreferences)
    .values({ userId, ...values, timeZone })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      // The screen showed the stored one, so the hours were meant by it.
      set: { ...values, timeZone: timeZone && sql`coalesce(${userPreferences.timeZone}, ${timeZone})` },
    });
}

export async function muteShow(db: Database, userId: string, showId: string, muted: boolean): Promise<void> {
  const [show] = await db
    .update(shows)
    .set({ alertsMuted: muted })
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)))
    .returning({ id: shows.id });
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
}
