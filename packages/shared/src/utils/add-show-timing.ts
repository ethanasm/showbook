// Date-driven copy for the Add a show form. The date alone decides
// whether a show is past (→ Logbook) or upcoming (→ Upcoming); the
// server applies the same rule in `deriveShowState`.

export type ShowTiming = "past" | "upcoming";

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole calendar days from `now` to `date` (YYYY-MM-DD), or null if unparseable. */
export function daysFromToday(date: string, now: Date = new Date()): number | null {
  const m = YMD.exec(date);
  if (!m) return null;
  const target = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / DAY_MS);
}

/** Local calendar date of `now` as YYYY-MM-DD. */
export function localIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Where a client says which time zone it is in, so the server's "today" is
 * the visitor's. The header rides on every tRPC request; the cookie covers
 * pages rendered on the server, before any request script runs.
 */
export const TIME_ZONE_HEADER = "x-showbook-time-zone";
export const TIME_ZONE_COOKIE = "showbook-tz";

/** The device's IANA time zone, or null where the runtime can't say. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The calendar day (YYYY-MM-DD) in a time zone. A missing or unknown zone
 * falls back to the UTC day, which is what the server used for everyone
 * before clients sent one.
 */
export function todayInTimeZone(
  timeZone: string | null | undefined,
  now: Date = new Date(),
): string {
  if (timeZone && timeZone.length <= 64) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(now);
      const get = (type: string) => parts.find((p) => p.type === type)?.value;
      return `${get("year")}-${get("month")}-${get("day")}`;
    } catch {
      // Not a time zone: use the UTC day.
    }
  }
  return now.toISOString().slice(0, 10);
}

/**
 * The calendar day the server should treat as "today" for a request.
 * The client's own local date wins when it is within one day of the
 * server's UTC date (every time zone is), so a show dated today lands
 * where the form said it would. Anything else, including no client date
 * from an older app, falls back to the server's local date.
 */
export function resolveRequestToday(clientToday: string | null | undefined, now: Date = new Date()): string {
  if (clientToday && YMD.test(clientToday)) {
    const utcDay = now.toISOString().slice(0, 10);
    const skew = daysFromToday(clientToday, new Date(`${utcDay}T12:00:00`));
    if (skew !== null && Math.abs(skew) <= 1) return clientToday;
  }
  return localIsoDate(now);
}

const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_DAY = new RegExp(
  `\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`,
  "i",
);
const EXPLICIT_YEAR = /\b(?:19|20)\d{2}\b/;
const PAST_CUE = /\b(?:saw|seen|went|gone|attended|caught|watched)\b/i;

/**
 * Pick the year for a month and day the user typed without one ("Feb 7").
 * The chat parser is asked to do this but doesn't always, so the server
 * applies the rule itself: the next occurrence on or after `today`, or the
 * most recent one on or before it when the text says they saw or went.
 * Anything else (an explicit year, "tomorrow", "last Friday") is left
 * as parsed.
 */
export function resolveYearlessDate(
  date: string | null | undefined,
  text: string,
  today: string,
): string | null {
  if (!date) return date ?? null;
  const m = YMD.exec(date);
  const t = YMD.exec(today);
  if (!m || !t || EXPLICIT_YEAR.test(text) || !MONTH_DAY.test(text)) return date;
  const month = Number(m[2]);
  const day = Number(m[3]);
  const past = PAST_CUE.test(text);
  let year = Number(t[1]);
  const candidate = (y: number) =>
    `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (past ? candidate(year) > today : candidate(year) < today) year += past ? -1 : 1;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return date;
  return candidate(year);
}

/** The last day a show runs: a festival's end date, else its only date. */
export function lastShowDay(date: string, endDate?: string | null): string {
  return endDate && YMD.test(endDate) && endDate > date ? endDate : date;
}

/**
 * Today counts as upcoming, and so does a festival that has started but not
 * finished. The server applies the same rule via `resolveRequestToday`.
 */
export function classifyShowDate(
  date: string,
  now: Date = new Date(),
  endDate?: string | null,
): ShowTiming | null {
  if (daysFromToday(date, now) === null) return null;
  const days = daysFromToday(lastShowDay(date, endDate), now);
  if (days === null) return null;
  return days < 0 ? "past" : "upcoming";
}

/** True on the days after a multi-day show's first, up to its last. */
export function isShowUnderWay(
  date: string | null | undefined,
  endDate: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!date || !endDate) return false;
  const start = daysFromToday(date, now);
  return start !== null && start < 0 && classifyShowDate(date, now, endDate) === "upcoming";
}

/**
 * "today", "tomorrow", "in 60 days", "yesterday", "3 days ago", "in 2 years",
 * "4 years ago"; "on now" for a festival that has started but not finished.
 */
export function relativeDayLabel(
  date: string,
  now: Date = new Date(),
  endDate?: string | null,
): string {
  const days = daysFromToday(date, now);
  if (days === null) return "";
  if (isShowUnderWay(date, endDate, now)) return "on now";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  const abs = Math.abs(days);
  const amount =
    abs < 365
      ? `${abs} days`
      : (() => {
          const years = Math.floor(abs / 365);
          return years === 1 ? "1 year" : `${years} years`;
        })();
  return days > 0 ? `in ${amount}` : `${amount} ago`;
}

/** Where a saved show lands, for the status line: "Logbook" or "Upcoming". */
export function destinationName(timing: ShowTiming): string {
  return timing === "past" ? "Logbook" : "Upcoming";
}

/** The save button's label. */
export function saveLabel(
  date: string,
  isEditMode: boolean,
  now: Date = new Date(),
  endDate?: string | null,
): string {
  if (isEditMode) return "Save changes";
  const timing = classifyShowDate(date, now, endDate);
  if (!timing) return "Add show";
  return `Add to ${destinationName(timing)}`;
}

/**
 * What chat wrote into the Add form. A field is set only when chat
 * filled it; `date` is the YYYY-MM-DD that landed in the form.
 */
export interface ChatFillSummary {
  headliner?: string;
  venue?: string;
  date?: string;
  seat?: string;
}

/**
 * The chat's reply after a parse, shared by web and mobile: what went
 * into the form, where the date sends the show, and what is left.
 */
export function describeChatFill(fill: ChatFillSummary, now: Date = new Date()): string {
  if (!fill.headliner) {
    return "Who's playing? Tell me the artist or show name and I'll fill in the rest.";
  }
  const parts = [fill.headliner];
  if (fill.venue) parts.push(fill.venue);
  if (fill.date) parts.push(fill.date);
  if (fill.seat) parts.push(`seat ${fill.seat}`);
  const lines = [`Filled in the form: ${parts.join(" · ")}.`];
  // Say where it lands, so a wrong year ("Feb 7" read as last February)
  // is caught before saving.
  const timing = fill.date ? classifyShowDate(fill.date, now) : null;
  if (timing && fill.date) {
    lines.push(`That's ${relativeDayLabel(fill.date, now)}, so it goes to ${destinationName(timing)}.`);
  }
  if (fill.venue) lines.push("Pick the matching venue in the form.");
  if (!fill.date) lines.push("I didn't catch a date, so add that too.");
  lines.push("Check the rest, then save.");
  return lines.join(" ");
}
