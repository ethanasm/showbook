/**
 * Formatting for the Datebook Home screen: the Next up ticket stub and
 * the month labels on the Recently list.
 */

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Splits a countdown label from `useLiveCountdown` into the large figure
 * and the caption under it on the ticket stub.
 *
 *   "in 45 days" → 45 / days to go
 *   "tomorrow"   → 1 / day to go
 *   "tonight"    → Tonight (or Today), with nothing under it: no start
 *                  time is stored, so there is none to show
 */
export function stubCountdown(label: string): { figure: string; caption: string } {
  const days = /^in (\d+) days?$/.exec(label);
  if (days) {
    const n = Number(days[1]);
    return { figure: String(n), caption: n === 1 ? "day to go" : "days to go" };
  }
  if (label === "tomorrow") return { figure: "1", caption: "day to go" };
  if (label === "tonight") return { figure: "Tonight", caption: "" };
  if (label === "today") return { figure: "Today", caption: "" };
  if (label === "on now") return { figure: "Now", caption: "under way" };
  if (label === "date TBD") return { figure: "TBD", caption: "date to be set" };
  return { figure: label, caption: "" };
}

/**
 * The month label for a Recently row: the full month name, plus the year
 * when it is not the current year. Returns null for an unparseable date.
 */
export function recentMonthLabel(
  date: string | null | undefined,
  currentYear: number,
): { month: string; year: string | null } | null {
  const m = /^(\d{4})-(\d{2})/.exec(date ?? "");
  if (!m) return null;
  const month = MONTH_NAMES[Number(m[2]) - 1];
  if (!month) return null;
  return { month, year: Number(m[1]) === currentYear ? null : m[1] };
}

/**
 * Month labels for a list of rows sorted by date: each row shows its
 * month only when it differs from the row above (the mockup's grouping).
 */
export function groupMonthLabels(
  dates: Array<string | null | undefined>,
  currentYear: number,
): Array<{ month: string; year: string | null } | null> {
  let previous = "";
  return dates.map((d) => {
    const label = recentMonthLabel(d, currentYear);
    const key = label ? `${label.month} ${label.year ?? ""}` : "";
    if (!label || key === previous) return null;
    previous = key;
    return label;
  });
}
