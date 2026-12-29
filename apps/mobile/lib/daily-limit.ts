/**
 * Client side of the per-user daily cost cap.
 *
 * When a user hits a daily cap the server refuses with TOO_MANY_REQUESTS
 * and a typed `data.dailyLimit` on the tRPC error (see
 * `packages/api/src/daily-limit.ts`); the REST Gmail scan answers 429 with
 * the same object in its JSON body. Everything here reads that one shape,
 * so no caller matches on message text.
 *
 * Plain per-minute rate limits also use TOO_MANY_REQUESTS but carry
 * `dailyLimit: null`. `getDailyLimit` returns null for those.
 *
 * Pure (no RN/Expo imports) so it runs under node:test.
 */

export type DailyLimitKind =
  | 'spend'
  | 'places'
  | 'ai'
  | 'ticketmaster'
  | 'setlistfm'
  | 'deployment';

export interface DailyLimitInfo {
  limit: DailyLimitKind;
  /** ISO timestamp of the reset (the next UTC midnight). */
  resetsAt: string;
}

const KINDS: readonly DailyLimitKind[] = [
  'spend',
  'places',
  'ai',
  'ticketmaster',
  'setlistfm',
  'deployment',
];

/** Validate a `{ limit, resetsAt }` value from an error or a JSON body. */
export function parseDailyLimit(value: unknown): DailyLimitInfo | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as { limit?: unknown; resetsAt?: unknown };
  if (typeof v.limit !== 'string' || typeof v.resetsAt !== 'string') return null;
  if (!KINDS.includes(v.limit as DailyLimitKind)) return null;
  return { limit: v.limit as DailyLimitKind, resetsAt: v.resetsAt };
}

/**
 * The daily limit a failed call ran into, or null for every other error.
 * Accepts a TRPCClientError, a `DailyLimitReachedError`, or anything
 * shaped like one.
 */
export function getDailyLimit(err: unknown): DailyLimitInfo | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { data?: unknown; dailyLimit?: unknown };
  if (e.data && typeof e.data === 'object') {
    const fromData = parseDailyLimit((e.data as { dailyLimit?: unknown }).dailyLimit);
    if (fromData) return fromData;
  }
  return parseDailyLimit(e.dailyLimit);
}

/**
 * A daily-limit refusal from a non-tRPC call (the REST Gmail scan). Carries
 * the same info a TRPCClientError does, so `getDailyLimit` reads both.
 */
export class DailyLimitReachedError extends Error {
  readonly dailyLimit: DailyLimitInfo;

  constructor(info: DailyLimitInfo, now: Date = new Date()) {
    super(dailyLimitCopy(info, now).body);
    this.name = 'DailyLimitReachedError';
    this.dailyLimit = info;
  }
}

export interface ResetTimeFormat {
  locale?: string;
  timeZone?: string;
}

/** "7:00 PM" from the device clock, for a runtime without Intl support. */
function plainClockTime(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function zonedDayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(date);
}

/**
 * The reset as the user reads a clock: "7:00 PM", or "11:00 AM tomorrow"
 * when the next UTC midnight falls on their next calendar day. Null when
 * `resetsAt` isn't a date.
 */
export function formatResetTime(
  resetsAt: string,
  now: Date = new Date(),
  fmt: ResetTimeFormat = {},
): string | null {
  const reset = new Date(resetsAt);
  if (Number.isNaN(reset.getTime())) return null;
  let time: string;
  let sameDay: boolean;
  try {
    time = new Intl.DateTimeFormat(fmt.locale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: fmt.timeZone,
    }).format(reset);
    sameDay = fmt.timeZone
      ? zonedDayKey(reset, fmt.timeZone) === zonedDayKey(now, fmt.timeZone)
      : localDayKey(reset) === localDayKey(now);
  } catch {
    // Hermes without full Intl data, or an unknown zone: device clock.
    time = plainClockTime(reset);
    sameDay = localDayKey(reset) === localDayKey(now);
  }
  const laterDay = reset.getTime() > now.getTime() && !sameDay;
  return laterDay ? `${time} tomorrow` : time;
}

export const DAILY_LIMIT_TITLE = 'Daily limit reached';

/** What is paused, in plain words, and when it comes back in local time. */
export function dailyLimitCopy(
  info: DailyLimitInfo,
  now: Date = new Date(),
  fmt: ResetTimeFormat = {},
): { title: string; body: string } {
  const at = formatResetTime(info.resetsAt, now, fmt) ?? 'midnight UTC';
  let body: string;
  switch (info.limit) {
    case 'spend':
      body = `You've used today's allowance for venue search and AI features. It resets at ${at}.`;
      break;
    case 'places':
      body = `Venue search is paused until ${at}.`;
      break;
    case 'ai':
      body = `AI-assisted features are paused until ${at}.`;
      break;
    case 'ticketmaster':
      body = `Ticketmaster lookups are paused until ${at}.`;
      break;
    case 'setlistfm':
      body = `Setlist lookups are paused until ${at}.`;
      break;
    case 'deployment':
      body = `Showbook has hit its daily limit for paid lookups. It resets at ${at}.`;
      break;
  }
  return { title: DAILY_LIMIT_TITLE, body };
}

/** One line for a toast: the title and the body together. */
export function dailyLimitToastText(
  info: DailyLimitInfo,
  now: Date = new Date(),
  fmt: ResetTimeFormat = {},
): string {
  const { title, body } = dailyLimitCopy(info, now, fmt);
  return `${title}. ${body}`;
}

/**
 * Dedupe for the global daily-limit toast: `allow(kind)` is true at most
 * once per limit kind per window, so a burst of refused mutations reads as
 * one notice.
 */
export function createDailyLimitToastGate(
  windowMs = 60_000,
  now: () => number = Date.now,
): (kind: DailyLimitKind) => boolean {
  const lastShown = new Map<DailyLimitKind, number>();
  return (kind) => {
    const t = now();
    const prev = lastShown.get(kind);
    if (prev !== undefined && t - prev < windowMs) return false;
    lastShown.set(kind, t);
    return true;
  };
}
