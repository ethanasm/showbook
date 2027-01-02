import { PRESALE_PROGRAMS } from './show-alerts';
import { programsFrom } from './sale-words';

/** The "Show alerts" screen on the website and the phone: its words, and what it saves. */

export const ALERT_WORDS = {
  title: 'Show alerts',
  /** The row in Settings that opens it. */
  rowDetail: 'Reminders, daily email and quiet hours',
  dailyEmail: 'Daily email · 8 AM',
  follows: 'Followed artists and venues',
  seenArtists: 'Artists I’ve seen before',
  presales: 'Member presales',
  programs: 'Your programs',
  programsExample: 'Card or club names, with commas',
  programsHint: 'We store program names only. Eligibility is checked by the issuer.',
  programsMissing: 'Name at least one program, or turn off member presales.',
  programsTooMany: `Name up to ${PRESALE_PROGRAMS.max} programs, each up to ${PRESALE_PROGRAMS.maxLength} letters.`,
  mute: 'Mute this show',
  quiet: 'Quiet hours',
  quietText: 'Overlapping matches arrive once.',
  quietMissing: 'Enter both quiet hours. Use the same time twice for none.',
  noPhone: 'Notifications are off',
  noPhoneText: 'Open Showbook on your iPhone and allow notifications. Until then, check changes here.',
  save: 'Save preferences',
  saved: 'Preferences saved',
  muteFailed: 'Your preferences are saved, but this show’s setting isn’t. Try again.',
  failed: 'That didn’t save. Check your connection and try again.',
} as const;

/** Under the reminder popup when no phone can get it. */
export const NO_PHONE_WORDS =
  'Reminders arrive on your iPhone. Open Showbook there and allow notifications.';

/** In the reminder popup, when its sale opened or disappeared while it was up. */
export const SALE_GONE_WORDS = 'This sale has opened or is no longer listed, so there is nothing to be reminded of.';

export interface AlertFacts {
  push: boolean;
  dailyEmail: boolean;
  follows: boolean;
  seenArtists: boolean;
  presalePrograms: readonly string[];
  quietStart: string;
  quietEnd: string;
  tier: 'free' | 'pass' | 'pro';
  passShowId: string | null;
  show: { id: string; title: string; muted: boolean } | null;
}

export interface AlertDraft {
  push: boolean;
  dailyEmail: boolean;
  follows: boolean;
  seenArtists: boolean;
  presales: boolean;
  /** As typed, names split by commas. */
  programs: string;
  muted: boolean;
  quietStart: string;
  quietEnd: string;
}

export const alertDraft = (s: AlertFacts): AlertDraft => ({
  push: s.push,
  dailyEmail: s.dailyEmail,
  follows: s.follows,
  seenArtists: s.seenArtists,
  presales: s.presalePrograms.length > 0,
  programs: s.presalePrograms.join(', '),
  muted: s.show?.muted ?? false,
  quietStart: s.quietStart,
  quietEnd: s.quietEnd,
});

/** What their plan covers, as the heading and line over the choices. */
export function alertPlan(s: AlertFacts): { title: string; text: string | null; everything: boolean } {
  if (s.tier === 'pro') return { title: 'What to send', text: null, everything: true };
  if (s.tier === 'pass' && s.show && s.show.id === s.passShowId) {
    return { title: 'This performance', text: `${s.show.title} · Only this performance. Daily email requires Pro.`, everything: false };
  }
  if (s.tier === 'pass') return { title: 'What to send', text: 'Your pass covers another show. Daily email requires Pro.', everything: false };
  return { title: s.show ? 'This performance' : 'What to send', text: 'Free Logbook includes browsing in Discover.', everything: false };
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Why it can't be saved yet, or null. */
export function alertProblem(draft: AlertDraft): string | null {
  if (!CLOCK.test(draft.quietStart) || !CLOCK.test(draft.quietEnd)) return ALERT_WORDS.quietMissing;
  if (!draft.presales) return null;
  const programs = programsFrom(draft.programs);
  if (programs.length === 0) return ALERT_WORDS.programsMissing;
  const fits = programs.length <= PRESALE_PROGRAMS.max && programs.every((p) => p.length <= PRESALE_PROGRAMS.maxLength);
  return fits ? null : ALERT_WORDS.programsTooMany;
}

/**
 * What was changed, for the server: only that, because the rest may have been
 * changed elsewhere since the screen was opened. Null when it is nothing.
 * Muting a show is saved by itself.
 */
export function alertSave(changes: Partial<AlertDraft>, draft: AlertDraft) {
  const { presales, programs, muted: _, ...plain } = changes;
  const named = presales !== undefined || programs !== undefined;
  const input = { ...plain, ...(named && { presalePrograms: draft.presales ? programsFrom(draft.programs) : [] }) };
  return Object.keys(input).length > 0 ? input : null;
}

/** What is left to save once `saved` is: anything changed again in the meantime. */
export function alertsLeft(changes: Partial<AlertDraft>, saved: Partial<AlertDraft>): Partial<AlertDraft> {
  const keys = Object.keys(changes) as (keyof AlertDraft)[];
  return Object.fromEntries(keys.filter((key) => changes[key] !== saved[key]).map((key) => [key, changes[key]]));
}
