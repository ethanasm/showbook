/**
 * Free Logbook, the free pass for one show and Showbook Pro: the shapes and
 * words both clients share. Off on the live site. The rules are in
 * `packages/api/src/access-policy.ts` and `show-pass.ts`.
 */

import { subscriptionDay, type SubscriptionStatus } from './subscription';

/** A show the free pass could go on, or is on. */
export interface PassShow {
  id: string;
  title: string;
  /** "Sat, Feb 20", or a festival's "Sat, Feb 20 to Mon, Feb 22" */
  day: string;
  /** When it starts there, "7 PM", or else the seat. Tells a matinee from the evening show. */
  detail: string | null;
  venue: string;
  /** Whether it has an artist whose setlist can be predicted. */
  setlist: boolean;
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
  stay: 'Continue with Free Logbook',
} as const;

/**
 * What Pro does today. Add a line when a feature works for everybody, on the
 * website and the phone, and not before: people pay for this list.
 */
export function proBenefits({ emailImport }: Pick<PlanStatus, 'emailImport'>): string[] {
  return [
    ...(emailImport ? ['Tickets read from emails you forward'] : []),
    'Setlists looked up before and after your shows',
    'Shows added from a chat message, poster or playbill',
    'A daily email about the artists and venues you follow',
  ];
}

/** What a pass would do for this show. Empty when it would do nothing. */
export function passBenefits(show: Pick<PassShow, 'setlist'>, { emailImport }: Pick<PlanStatus, 'emailImport'>): string[] {
  return [
    ...(emailImport ? [`Tickets read from up to ${PASS_EMAILS} emails you forward about it`] : []),
    ...(show.setlist ? ["A predicted setlist, if the artist's past ones are posted"] : []),
  ];
}

type PassLabel = Pick<PassShow, 'title' | 'day' | 'detail' | 'venue'>;

/** "Sat, Feb 20, 7 PM, Fox Theater" */
export function passWhen({ day, detail, venue }: Omit<PassLabel, 'title'>): string {
  return [day, detail, venue].filter(Boolean).join(', ');
}

/** One show to choose. The day and time come first, so a narrow picker cuts off the title and not them. */
export function passChoice({ title, day, detail, venue }: PassLabel): string {
  return `${[day, detail].filter(Boolean).join(', ')}: ${title}, ${venue}`;
}

/** Said before the pass is used, when another choice reads exactly the same. */
export function passLookalike(show: PassShow, all: readonly PassShow[]): string | null {
  if (!all.some((each) => each.id !== show.id && passChoice(each) === passChoice(show))) return null;
  const tellApart = show.detail ? '' : ', or add a seat to tell them apart';
  return `You saved another show that looks the same. Delete it if it's a duplicate${tellApart}.`;
}

/** When the pass stops, said before it is used and while it runs. */
export function passCutoff({ until, untilWithTicket }: Pick<PassShow, 'until' | 'untilWithTicket'>): string {
  if (!until) return 'It runs until the show has a new date and that date has passed.';
  const more = untilWithTicket ? ` Add your ticket before then and it lasts until ${untilWithTicket}.` : '';
  return `It lasts until ${until}.${more}`;
}

/** `subscriptionNotice` while plans apply: losing Pro leaves Free Logbook. */
export function planNotice({ state, endsAt }: Pick<SubscriptionStatus, 'state' | 'endsAt'>): string | null {
  const day = endsAt ? subscriptionDay(endsAt) : '';
  switch (state) {
    case 'included':
      return 'Your account has Showbook Pro free for good.';
    case 'cancelled':
      return `You have Pro until ${day}. Free Logbook keeps working after that.`;
    case 'payment_problem':
      return `The last payment didn't go through. Update your payment method to keep Pro after ${day}.`;
    case 'unpaid':
      return 'Update your payment method to get Pro back. Free Logbook keeps working, with all your shows.';
    case 'ended':
      return 'Your subscription has ended. Free Logbook keeps working, with all your shows.';
    default:
      return null;
  }
}

/** The Settings row. */
export function planSummary({ tier, pass }: Pick<PlanStatus, 'tier' | 'pass'>): string {
  if (tier === 'pass' && pass) return `Free pass on ${pass.title}`;
  return tier === 'pro' ? 'Showbook Pro' : 'Free Logbook';
}
