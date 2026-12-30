import { showDaysAway, showDayWord } from "@showbook/shared";

// Calendar-day countdown label used by the home page hero and upcoming rail.
// `dateStr` is a zone-less calendar date (YYYY-MM-DD) or full ISO timestamp.
export function countdownText(dateStr: string | null): string {
  if (!dateStr) return "date TBD";
  const days = showDaysAway(dateStr);
  if (days === null) return "date TBD";
  if (days < 0) return `${Math.abs(days)} days ago`;
  if (days === 0) return showDayWord().toLowerCase();
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}
