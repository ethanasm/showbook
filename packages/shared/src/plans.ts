/**
 * Free Logbook, the free pass for one show and Showbook Pro: the shapes and
 * words both clients share. Off on the live site. The rules are in
 * `packages/api/src/access-policy.ts` and `show-pass.ts`.
 */

import type { SubscriptionStatus } from './subscription';

/** A show the free pass could go on, or is on. */
export interface PassShow {
  id: string;
  title: string;
  /** "Sat, Feb 20" */
  day: string;
  venue: string;
  kind: string;
  /** "7 PM PST on Sat, Feb 20". Null while a postponed show has no new date. */
  until: string | null;
  /** The same once a ticket is added. Null when it has one. */
  untilWithTicket: string | null;
}

export interface PlanStatus {
  tier: 'free' | 'pass' | 'pro';
  passAvailable: boolean;
  /** The show a running pass is on. */
  pass: PassShow | null;
  /** Whether tickets can be forwarded by email on this server. */
  emailImport: boolean;
  subscription: SubscriptionStatus;
}

/** How many forwarded emails are read for one pass. */
export const PASS_EMAILS = 5;

export const PLAN_WORDS = {
  title: 'From presale to encore.',
  subtitle: 'Every show in one place.',
  free: 'keeps every show you add, with your photos, notes, stats and map.',
  passTitle: 'Free Pro Show Pass',
  passIntro: 'Try Pro on one show.',
  noShows: 'Save a show with a date first. Then you can use your pass on it.',
  nothingExtra: 'Pro adds nothing to this show yet. Keep your pass for another one.',
  once: "You get one pass, and it can't be moved to another show.",
  ended: 'Your subscription has ended. Your shows are still here, and Free Logbook keeps working.',
  stay: 'Continue with Free Logbook',
} as const;

/**
 * What Pro does today. Add a line when a feature works for everybody, on the
 * website and the phone, and not before: people pay for this list.
 */
export function proBenefits({ emailImport }: Pick<PlanStatus, 'emailImport'>): string[] {
  return [
    ...(emailImport ? ['Tickets read from emails you forward'] : []),
    'Predicted setlists, and the real ones afterwards',
    'Shows added from a chat message, poster or playbill',
    'A daily email about the artists and venues you follow',
  ];
}

/** What a pass would do for this show. Empty when it would do nothing. */
export function passBenefits(show: Pick<PassShow, 'kind'>, { emailImport }: Pick<PlanStatus, 'emailImport'>): string[] {
  return [
    ...(emailImport ? [`Tickets read from up to ${PASS_EMAILS} emails you forward about it`] : []),
    ...(show.kind === 'concert' || show.kind === 'festival'
      ? ['A predicted setlist, and the real one if it is posted in time']
      : []),
  ];
}

/** When the pass stops, said before it is used and while it runs. */
export function passCutoff({ until, untilWithTicket }: Pick<PassShow, 'until' | 'untilWithTicket'>): string {
  if (!until) return 'It runs until the show has a new date and that date has passed.';
  const more = untilWithTicket ? ` Add your ticket before then and it lasts until ${untilWithTicket}.` : '';
  return `It lasts until ${until}.${more}`;
}

/** The Settings row. */
export function planSummary({ tier, pass }: Pick<PlanStatus, 'tier' | 'pass'>): string {
  if (tier === 'pass' && pass) return `Free pass on ${pass.title}`;
  return tier === 'pro' ? 'Showbook Pro' : 'Free Logbook';
}
