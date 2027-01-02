import { SHOW_DAY_ROLLOVER_HOUR } from './dates';

/**
 * Show times where the show is. Each function takes `now` or an instant, so
 * nothing here depends on the server's zone, the reader's or Postgres's.
 */

const WALL = new Map<string, Intl.DateTimeFormat>();

function wallClock(timeZone: string): Intl.DateTimeFormat {
  let format = WALL.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    WALL.set(timeZone, format);
  }
  return format;
}

export function isTimeZone(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    wallClock(value);
    return true;
  } catch {
    return false;
  }
}

/** What a clock on the wall in that zone shows, as if it were UTC. */
function wallMs(instantMs: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of wallClock(timeZone).formatToParts(instantMs)) p[type] = Number(value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/**
 * The instant a venue's clock shows `time` on `date`. A time the clock skips
 * in spring moves on by the hour it skipped; one it shows twice in autumn is
 * the first of the two.
 */
export function instantInZone(date: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T${time.slice(0, 5)}:00Z`);
  // The zone's offset a day either side covers any clock change in between.
  const before = wall - (wallMs(wall - 86_400_000, timeZone) - (wall - 86_400_000));
  const after = wall - (wallMs(wall + 86_400_000, timeZone) - (wall + 86_400_000));
  for (const instant of [Math.min(before, after), Math.max(before, after)]) {
    if (wallMs(instant, timeZone) === wall) return new Date(instant);
  }
  return new Date(before);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** What a venue's clock says, when the venue's zone isn't known. */
export const LAST_ZONE_ON_EARTH = 'Etc/GMT+12';

export interface ShowSpan {
  /** The show's last day where it is played (YYYY-MM-DD). */
  lastDay: string;
  /** Null or unknown: the day is taken to end when it has ended everywhere. */
  timeZone?: string | null;
  /** The published or confirmed end, if there is one. */
  endsAt?: Date | null;
}

/**
 * When a show stops being tonight's: 4 AM at the venue on the morning after,
 * or its known end if that is later. The start time plays no part, so a show
 * with only a date is never given one.
 */
export function showOverAt({ lastDay, timeZone, endsAt }: ShowSpan): Date {
  const zone = isTimeZone(timeZone) ? timeZone : LAST_ZONE_ON_EARTH;
  const rollover = instantInZone(addDays(lastDay, 1), `0${SHOW_DAY_ROLLOVER_HOUR}:00`, zone);
  return endsAt && endsAt > rollover ? endsAt : rollover;
}

export const isShowOver = (span: ShowSpan, now: Date): boolean => now >= showOverAt(span);
