/**
 * The coverage card on a venue's page and choosing a date for a saved run:
 * the words, the same on the website and the phone. Dates may arrive as text
 * from a phone's saved copy.
 */

import { saleClock, saleDay } from './sale-words';
import { formatPerformanceDay } from './utils/performance-label';

type Moment = Date | string;

/** How many pages one person can suggest. */
export const SUGGESTIONS_PER_PERSON = 50;

export interface CoverageFacts {
  level: 'performances' | 'productions' | 'manual';
  source: 'official' | 'ticketmaster' | null;
  checkedAt: Moment | null;
  delayed: boolean;
  /** Nobody follows it, so nobody asks. */
  waiting: boolean;
  timeZone: string | null;
  places: { active: number; max: number } | null;
}

export const COVERAGE_WORDS = {
  room: 'Performance at',
  follow: 'Follow venue',
  following: 'Following · Manage',
  setAside: 'Set aside · Manage',
  setAsideTitle: 'Set aside',
  setAsideText: 'You follow this venue, but its new shows don’t come up in Discover.',
  makeActive: 'Make active',
  listings: 'Official listings',
  placesText: 'You can choose a different active venue without losing your history.',
  suggest: 'Suggest an official listing',
  suggestText: 'Private · No automatic fetching',
  suggested: 'Your suggested listing',
  suggestTitle: 'Suggest a listing',
  suggestPage: 'Official shows page',
  suggestNote: 'Private suggestion. No page is fetched automatically.',
  suggestSave: 'Save suggestion',
  suggestSaved: 'Suggestion saved privately',
  suggestInvalid: 'Enter an official https page.',
  suggestFailed: 'That didn’t save. What you typed is still here, so try again.',
  manageTitle: 'Following',
  manageText: 'New shows here come up in Discover. Shows you saved stay saved if you stop.',
  keep: 'Keep following',
  unfollow: 'Unfollow venue',
} as const;

/** "today at 8 AM PT", "yesterday at 8 AM PT" or "Mar 1, 9 AM PT". */
function checked(at: Date, timeZone: string | null, now: Date): string {
  const clock = saleClock(at, timeZone);
  const day = saleDay(at, timeZone);
  if (day === saleDay(now, timeZone)) return `today at ${clock}`;
  if (day === saleDay(new Date(now.getTime() - 86_400_000), timeZone)) return `yesterday at ${clock}`;
  return `${day}, ${clock}`;
}

/** What the card says about where the venue's shows come from. */
export function coverageCard(facts: CoverageFacts, now: Date = new Date()): { kicker: string; line: string; places: string | null } {
  const places = facts.places && facts.places.active >= facts.places.max
    ? `${facts.places.active} of ${facts.places.max} venue${facts.places.max === 1 ? '' : 's'} in use`
    : null;
  if (facts.level === 'manual') return { kicker: 'Manual tracking', line: 'No verified listing. Add show details yourself.', places };
  if (facts.waiting) return { kicker: 'Automatic updates', line: 'Ticketmaster · Starts when you follow', places };
  const at = facts.checkedAt ? new Date(facts.checkedAt) : null;
  if (at && facts.delayed) {
    return { kicker: 'Updates delayed', line: `Last good check · ${saleDay(at, facts.timeZone)}, ${saleClock(at, facts.timeZone)}`, places };
  }
  const source = facts.source === 'ticketmaster' ? 'Ticketmaster' : 'Official listing';
  return {
    kicker: facts.level === 'productions' ? 'Production listings' : 'Automatic updates',
    line: at ? `${source} · Checked ${checked(at, facts.timeZone, now)}` : `${source} · No shows listed yet`,
    places,
  };
}

/** The address as it is stored, or null when it isn't an https page anyone could open. */
export function officialPage(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > 2000) return null;
  try {
    const url = new URL(trimmed);
    // A page with a sign-in in it isn't public, and a bare word isn't a site.
    if (url.protocol !== 'https:' || url.username || url.password || !/\.[a-z][a-z\d-]+$/i.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** When somebody follows one more than their plan keeps active. */
export interface FollowLimitFacts {
  kind: 'artists' | 'venues';
  max: number;
  active: { id: string; name: string }[];
  /** What they wanted to follow. */
  wanted: string | null;
}

/** What a refused follow says about the limit, or null for any other error. */
export function followLimitOf(err: unknown): FollowLimitFacts | null {
  const facts = (err as { data?: { followLimit?: FollowLimitFacts | null } | null } | null)?.data?.followLimit;
  return facts?.active.length ? facts : null;
}

export function followLimitWords({ kind, max, active, wanted }: FollowLimitFacts) {
  const noun = kind === 'venues' ? 'venue' : 'artist';
  const Noun = kind === 'venues' ? 'Venue' : 'Artist';
  const next = wanted || `the new ${noun}`;
  const only = active.length === 1 ? active[0]!.name : null;
  return {
    title: `${Noun} limit reached`,
    text: only
      ? `Keep following ${only} or switch to ${next}. Your shows stay saved.`
      : `Free Logbook follows ${max} ${noun}s. Choose the one to set aside for ${next}. Your shows stay saved.`,
    change: `Switch ${noun}`,
    keep: only ? `Keep ${only}` : `Keep these ${noun}s`,
    changed: `Active ${noun} changed`,
    failed: 'That didn’t save. Nothing has changed, so try again.',
  };
}

/** Choosing a date for a show that was saved without one. */
export const DATE_WORDS = {
  title: 'No performance selected',
  later: 'Save now and pick a date later.',
  pick: 'Pick a performance',
  booking: 'Official booking',
  pass: 'You can use your free pass once you choose a date.',
  choose: 'Choose a performance',
  typed: 'Only run dates are available. Choose a confirmed date and time from your ticket.',
  typedAlone: 'No dates are published. Choose a confirmed date and time from your ticket.',
  confirm: 'Confirm date',
  saved: 'Date saved',
  missing: 'Enter a confirmed date and time.',
  past: 'That time has passed. Enter the date on your ticket.',
  outside: 'Choose a date inside this run.',
  gone: 'That performance is no longer listed. Pick another.',
  taken: 'This show has a date or a ticket already.',
  failed: 'That didn’t save. What you chose is still here, so try again.',
} as const;

/** "Dec 11, 2026 – Feb 6, 2027", or "Jun 4 – Jun 20, 2027" inside one year. */
export function runRange(start: string | null, end: string | null): string | null {
  if (!start) return null;
  const day = (date: string) => formatPerformanceDay(date, date.slice(0, 4)).replace(/^\w+, /, '');
  if (!end || end === start) return `${day(start)}, ${start.slice(0, 4)}`;
  return `${day(start)}${start.slice(0, 4) === end.slice(0, 4) ? '' : `, ${start.slice(0, 4)}`} – ${day(end)}, ${end.slice(0, 4)}`;
}

/** Why a typed date can't be saved, before it is sent. */
export function dateProblem(
  { date, time }: { date: string | null; time: string | null },
  run: { runStart: string | null; runEnd: string | null },
): string | null {
  if (!date || !time) return DATE_WORDS.missing;
  if ((run.runStart && date < run.runStart) || (run.runEnd && date > run.runEnd)) return DATE_WORDS.outside;
  return null;
}
