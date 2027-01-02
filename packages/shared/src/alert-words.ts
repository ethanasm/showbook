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
  failed: 'That didn’t save. Check your connection and try again.',
} as const;

/** Under the reminder popup when no phone can get it. */
export const NO_PHONE_WORDS =
  'Reminders arrive on your iPhone. Open Showbook there and allow notifications.';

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
  return { title: 'This performance', text: 'Free Logbook includes browsing in Discover.', everything: false };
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

export const alertSave = (draft: AlertDraft) => ({
  push: draft.push,
  dailyEmail: draft.dailyEmail,
  follows: draft.follows,
  seenArtists: draft.seenArtists,
  presalePrograms: draft.presales ? programsFrom(draft.programs) : [],
  quietStart: draft.quietStart,
  quietEnd: draft.quietEnd,
});
