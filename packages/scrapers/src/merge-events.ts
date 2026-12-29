import type { ExtractedEvent } from './llm';

/** Nights of one show this many days apart or fewer are one run (dark nights). */
const MAX_GAP_DAYS = 3;

const endOf = (e: ExtractedEvent) => (e.endDate && e.endDate > e.startDate ? e.endDate : e.startDate);
const isRun = (e: ExtractedEvent) => endOf(e) > e.startDate;
const dayNumber = (iso: string) => Date.parse(iso) / 86_400_000;

function touches(a: ExtractedEvent, b: ExtractedEvent): boolean {
  return (
    dayNumber(a.startDate) - dayNumber(endOf(b)) <= MAX_GAP_DAYS &&
    dayNumber(b.startDate) - dayNumber(endOf(a)) <= MAX_GAP_DAYS
  );
}

/**
 * Join the entries that are one show. A page lists a run many ways at once: a
 * poster with its range, a grid with every night, and pieces of either when a
 * long page was read in parts.
 *
 * Entries need the same title and dates that touch. Two ranges with different
 * links stay apart: sites do put one show's title on another's poster, and
 * the link is then all that tells them apart. A single night's link is often
 * that night's ticket page, so it doesn't count.
 */
export function mergeEvents(events: ExtractedEvent[]): ExtractedEvent[] {
  const merged: ExtractedEvent[] = [];
  const byStart = (a: ExtractedEvent, b: ExtractedEvent) => a.startDate.localeCompare(b.startDate);
  for (const event of [
    ...events.filter(isRun).sort(byStart),
    ...events.filter((e) => !isRun(e)).sort(byStart),
  ]) {
    const matches = merged.filter(
      (m) =>
        m.title.trim().toLowerCase() === event.title.trim().toLowerCase() &&
        touches(m, event) &&
        !(isRun(event) && m.url && event.url && m.url !== event.url),
    );
    const into = matches.find((m) => m.url === event.url) ?? matches[0];
    if (!into) {
      merged.push({ ...event });
      continue;
    }
    const end = endOf(into) > endOf(event) ? endOf(into) : endOf(event);
    if (event.startDate < into.startDate) into.startDate = event.startDate;
    into.endDate = end > into.startDate ? end : null;
    into.url ??= event.url;
    if (!into.supportActs?.length) into.supportActs = event.supportActs;
  }
  return merged;
}
