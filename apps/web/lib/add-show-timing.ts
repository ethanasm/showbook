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

/** Today counts as upcoming, matching the server. */
export function classifyShowDate(date: string, now: Date = new Date()): ShowTiming | null {
  const days = daysFromToday(date, now);
  if (days === null) return null;
  return days < 0 ? "past" : "upcoming";
}

/** "today", "tomorrow", "in 60 days", "yesterday", "3 days ago", "in 2 years", "4 years ago". */
export function relativeDayLabel(date: string, now: Date = new Date()): string {
  const days = daysFromToday(date, now);
  if (days === null) return "";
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
export function saveLabel(date: string, isEditMode: boolean, now: Date = new Date()): string {
  if (isEditMode) return "Save changes";
  const timing = classifyShowDate(date, now);
  if (!timing) return "Add show";
  return `Add to ${destinationName(timing)}`;
}
