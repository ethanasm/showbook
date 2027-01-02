/** What the show and calendar pages say about a schedule. Worded here, so that web and phone agree. */

import { TRPCError } from '@trpc/server';
import { and, eq, gte, inArray, isNotNull, lte, ne } from 'drizzle-orm';
import { pushDevices, showPasses, shows, venues, type Database } from '@showbook/db';
import { addDays, formatClockTime, formatPerformanceDay, getHeadliner, isTimeZone } from '@showbook/shared';
import { covers } from '../access-policy';
import { pushConfigured } from '../push/apns';
import { loadVenueNameOverrides } from '../venue-names';
import { calendarAccess, getFeed } from './calendar';
import { standingChange } from './changes';
import { loadNights, type LoadedNight } from './night';
import { refundReminderAt } from './reminders';

const HOUR = 3_600_000;
/** Two shows that start closer together than this clash when no end is known. */
const CLASH_MS = 3 * HOUR;

/** "PT": nobody has to know whether it is summer time. */
function zoneName(timeZone: string | null, at: Date): string {
  if (!isTimeZone(timeZone)) return '';
  const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' }).formatToParts(at);
  return part.find(({ type }) => type === 'timeZoneName')?.value ?? '';
}

/** "Sat, Mar 20, 2027 · 7 PM PT". A date that changed always has its year. */
function whenLabel(date: string | null, time: string | null, timeZone: string | null): string {
  if (!date) return 'Date pending';
  const clock = formatClockTime(time);
  const zone = clock && zoneName(timeZone, new Date(`${date}T12:00:00Z`));
  return [formatPerformanceDay(date, ''), [clock, zone].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}

/** "today at 2:15 PM PT", where the show is. */
function momentLabel(at: Date, timeZone: string | null, now: Date): string {
  const zone = isTimeZone(timeZone) ? timeZone : 'UTC';
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(at).replace(/\s/g, ' ');
  const on = day(at) === day(now) ? 'today' : new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(at);
  return `${on} at ${time} ${zoneName(zone, at)}`;
}

const ISSUERS =
  /(?:^|\.)(?:ticketmaster\.com|livenation\.com|ticketweb\.com|axs\.com|dice\.fm|eventbrite\.com|seetickets\.us|tixr\.com|etix\.com|showclix\.com|universe\.com|todaytix\.com|telecharge\.com|prekindle\.com|ovationtix\.com|goldstar\.com)$/;

/** An email can link anywhere. "Official" is only for the seller's own site. */
function officialUrl(emailed: string | null, seller: string | null): string | null {
  const host = (url: string | null) => (url && URL.canParse(url) && url.startsWith('https://') ? new URL(url).hostname : null);
  const from = host(emailed);
  if (from && (from === host(seller) || ISSUERS.test(from))) return emailed;
  return host(seller) ? seller : null;
}

async function titlesOf(db: Database, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.query.shows.findMany({
    where: inArray(shows.id, ids),
    columns: { id: true, kind: true, productionName: true },
    with: { showPerformers: { with: { performer: true } } },
  });
  return new Map(rows.map((show) => [show.id, getHeadliner(show)]));
}

/** Another ticket of theirs for the same time, if there is one. */
async function conflictOf(db: Database, userId: string, { show, night }: LoadedNight) {
  if (!night.date || night.status !== 'scheduled' || show.state === 'past') return null;
  const others = await loadNights(
    db,
    and(
      eq(shows.userId, userId),
      ne(shows.id, show.id),
      eq(shows.state, 'ticketed'),
      isNotNull(shows.date),
      gte(shows.date, addDays(night.date, -1)),
      lte(shows.date, addDays(night.date, 1)),
    ),
  );
  const found = others.flatMap((other) => {
    if (other.night.status !== 'scheduled') return [];
    const [a, b] = [night, other.night];
    if (a.startsAt && b.startsAt) {
      const ends = (n: typeof a) => n.endsAt ?? new Date(n.startsAt!.getTime() + CLASH_MS);
      return a.startsAt < ends(b) && b.startsAt < ends(a) ? [{ other, sure: true }] : [];
    }
    return a.date === b.date ? [{ other, sure: false }] : [];
  });
  const first = found.find(({ sure }) => sure) ?? found[0];
  if (!first) return null;
  const { other, sure } = first;
  const [titles, names] = await Promise.all([titlesOf(db, [other.show.id]), loadVenueNameOverrides(db, userId, [other.venue.id])]);
  const { date, time, timeZone } = other.night;
  return {
    showId: other.show.id,
    title: sure ? `Overlaps with ${titles.get(other.show.id)}` : 'Possible same-day conflict',
    detail: [
      ...(sure ? [] : [titles.get(other.show.id)]),
      whenLabel(date, time, timeZone),
      ...(time ? [] : ['Time pending']),
      names.get(other.venue.id) ?? other.venue.name,
    ].join(' · '),
  };
}

const CHANGE_WORDS = {
  moved: { title: 'Schedule changed', detail: 'Your tickets and private notes stay with this show.' },
  venue: { title: 'Schedule changed', detail: 'Your tickets and private notes stay with this show.' },
  postponed: { title: 'Date postponed', detail: 'No new date yet. Reminders are paused.' },
  cancelled: { title: 'Show cancelled', detail: 'The issuer confirmed this cancellation. Your original purchase stays in your logbook.' },
};

async function ownNight(db: Database, userId: string, showId: string): Promise<LoadedNight> {
  const [loaded] = await loadNights(db, and(eq(shows.id, showId), eq(shows.userId, userId)));
  if (!loaded) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  return loaded;
}

/** Everything about one show's schedule that isn't on its ticket. */
export async function scheduleOfShow(db: Database, userId: string, showId: string, now: Date = new Date()) {
  const loaded = await ownNight(db, userId, showId);
  const { show, schedule, night, venue, performance } = loaded;
  const upcoming = show.state !== 'past';
  const [shown, conflict, feed, access, phones, [pass]] = await Promise.all([
    standingChange(db, loaded),
    conflictOf(db, userId, loaded),
    getFeed(db, userId),
    calendarAccess(db, userId, now),
    db.select({ id: pushDevices.id }).from(pushDevices).where(and(eq(pushDevices.userId, userId), isNotNull(pushDevices.token))).limit(1),
    db.select({ claimedAt: showPasses.claimedAt }).from(showPasses).where(eq(showPasses.userId, userId)),
  ]);
  const covered = covers(access, { showId });

  let card = null;
  if (shown) {
    const rooms = shown.fromVenueId !== shown.toVenueId;
    const ids = [shown.fromVenueId, shown.toVenueId].filter((id): id is string => id !== null);
    const places = rooms
      ? await db.select({ id: venues.id, name: venues.name, city: venues.city }).from(venues).where(inArray(venues.id, ids))
      : [];
    const names = rooms ? await loadVenueNameOverrides(db, userId, ids) : new Map<string, string>();
    const place = (id: string | null, withCity = false) => {
      const found = places.find((v) => v.id === id);
      return found ? [names.get(found.id) ?? found.name, withCity && found.city].filter(Boolean).join(' · ') : null;
    };
    const zone = shown.timeZone;
    const before = shown.fromStatus === 'scheduled' ? whenLabel(shown.fromDate, shown.fromTime, zone) : shown.fromStatus === 'postponed' ? 'Date pending' : 'Cancelled';
    const after = whenLabel(shown.toDate, shown.toTime, zone);
    const both = (when: string, where: string | null) => [shown.kind === 'venue' ? null : when, where].filter(Boolean).join(' · ') || when;
    card = {
      id: shown.id,
      kind: shown.kind,
      ...CHANGE_WORDS[shown.kind],
      ...(show.state === 'watching' && shown.kind !== 'postponed' && {
        detail: shown.kind === 'cancelled' ? 'The issuer confirmed this cancellation. Your notes stay with this show.' : 'Your private notes stay with this show.',
      }),
      ...(shown.source === 'email' && shown.kind === 'cancelled' && { detail: 'Your original purchase stays in your logbook.' }),
      previously: both(before, rooms ? (place(shown.fromVenueId) ?? shown.fromVenueName) : null),
      now: shown.kind === 'cancelled' ? null : both(after, place(shown.toVenueId, true)),
      directionsUrl:
        rooms && shown.kind !== 'cancelled'
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((place(shown.toVenueId, true) ?? '').replace(' · ', ', '))}`
          : null,
      checked:
        shown.source === 'seller'
          ? `Official seller · Checked ${momentLabel(shown.checkedAt, zone ?? venue.timeZone, now)}`
          : `From an email you forwarded ${momentLabel(shown.checkedAt, zone ?? venue.timeZone, now)}`,
      /** Given back for this, and still there to use. Pro has no use for one. */
      passRestored: shown.passRestored && access.tier === 'free' && !pass?.claimedAt,
      passUsedSince: shown.passRestored && Boolean(pass?.claimedAt),
      canAcknowledge: shown.kind === 'moved' || shown.kind === 'venue',
    };
  }

  const deadlineOpen = schedule?.refundDate && (schedule.refundAt ? schedule.refundAt > now : schedule.refundDate >= now.toISOString().slice(0, 10));
  const reminderAt = schedule && refundReminderAt(schedule);
  const refund =
    show.state !== 'watching' && (card || deadlineOpen)
      ? {
          deadline: deadlineOpen
            ? `${schedule!.refundReplaced ? 'New deadline ·' : 'Request by'} ${formatPerformanceDay(schedule!.refundDate!, '').replace(/^\w+, /, '').replace(/, \d{4}$/, '')}${
                schedule!.refundTime ? ` · ${formatClockTime(schedule!.refundTime)} ${schedule!.refundZone ?? zoneName(venue.timeZone, now)}`.trimEnd() : ''
              }`
            : null,
          detail: deadlineOpen
            ? `${schedule!.refundDate!.slice(0, 4)} · Ask the seller for it yourself. Eligibility depends on their terms.`
            : 'The seller has not provided a deadline. Check the current terms.',
          url: officialUrl(schedule?.refundUrl ?? null, show.ticketUrl ?? performance?.ticketUrl ?? null),
          reminder: schedule?.refundReminder ?? false,
          canRemind: Boolean(deadlineOpen && pushConfigured() && covered && reminderAt && reminderAt > now),
        }
      : null;

  const ticketed = show.state === 'ticketed' && night.status === 'scheduled';
  const canCheckDelivery = ticketed && pushConfigured() && covered && show.date !== null && show.date > now.toISOString().slice(0, 10);
  const delivery =
    canCheckDelivery || (ticketed && schedule?.deliveryDate)
      ? {
          date: schedule?.deliveryDate ?? null,
          label: schedule?.deliveryDate ? `Check delivery · ${formatPerformanceDay(schedule.deliveryDate, now.toISOString().slice(0, 4))}` : 'Waiting for delivery?',
          lastDay: show.date,
        }
      : null;

  return {
    status: night.status !== 'scheduled' ? night.status : card ? ('rescheduled' as const) : null,
    startTime: night.time,
    change: card,
    conflict,
    refund,
    delivery,
    /** Reminders reach the iPhone app only, so say so to somebody without one. */
    hasPhone: phones.length > 0,
    calendar: upcoming && show.date ? { label: feed && covered ? 'Feed updated · Check sync' : 'Check conflicts or subscribe' } : null,
  };
}

/** The private calendar page, opened from a show or from Settings. */
export async function calendarPage(db: Database, userId: string, showId: string | undefined, now: Date = new Date()) {
  const [access, url] = await Promise.all([calendarAccess(db, userId, now), getFeed(db, userId)]);
  const passShow = access.tier === 'pass' ? access.showId : null;
  const about = showId ?? passShow;
  let show = null;
  if (about) {
    const loaded = await ownNight(db, userId, about);
    const { night } = loaded;
    show = {
      id: about,
      title: (await titlesOf(db, [about])).get(about)!,
      line:
        night.status === 'cancelled'
          ? 'Cancelled · Original calendar entry updated'
          : night.status === 'postponed'
            ? 'Postponed · Alarms paused'
            : whenLabel(night.date, night.time, night.timeZone),
      conflict: await conflictOf(db, userId, loaded),
    };
  }
  const tier = access.tier === 'pro' ? ('pro' as const) : passShow && (!showId || showId === passShow) ? ('pass' as const) : ('none' as const);
  return { tier, url, show };
}
