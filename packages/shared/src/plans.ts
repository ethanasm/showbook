/**
 * Free Logbook, the free pass for one show and Showbook Pro: the shapes and
 * words both clients share. Off on the live site. The rules are in
 * `packages/api/src/access-policy.ts` and `show-pass.ts`.
 */

import {
  subscriptionDay,
  subscriptionPrice,
  trialEnd,
  type SubscriptionOffer,
  type SubscriptionPeriod,
  type SubscriptionStatus,
} from './subscription';

/** A show the free pass could go on, or is on. */
export interface PassShow {
  id: string;
  title: string;
  /** "Sat, Feb 20, 2027", or a festival's "Sat, Feb 20 to Mon, Feb 22, 2027". Empty without a date. */
  day: string;
  /** When it starts there, "7 PM PT". Null while that isn't known, and for a festival. */
  start: string | null;
  seat: string | null;
  /** "Greek Theatre · Berkeley" */
  place: string;
  /** Whether it has an artist whose setlist can be predicted. */
  setlist: boolean;
  /**
   * Whether another saved show reads exactly the same and neither start is
   * known, so nobody could tell which one the pass goes on. It can't be used
   * on either until a start is confirmed.
   */
  lookalike: boolean;
  /** Whether its owner typed that start, so they can correct it. */
  typed: boolean;
  /** The owner's own note, which may say which one it is. Only on the pass's own screens. */
  note: string | null;
  /** "Sat, Feb 20, 2027 · 7 PM PT". Null while a postponed show has no new date. */
  until: string | null;
  /** Whether a ticket is known, which makes the pass last until the next day. */
  ticketed: boolean;
}

/** A ticket opened to confirm its start, or to correct one typed before. */
export interface PassTicket {
  show: PassShow;
  /** "Pacific Time", the venue's clock. Null while its zone isn't known. */
  zone: string | null;
  /** The start typed before, "19:00". */
  time: string | null;
  /** The next one that looks the same. */
  other: string | null;
}

export interface PlanStatus {
  tier: 'free' | 'pass' | 'pro';
  passAvailable: boolean;
  /** The show a running pass is on. */
  pass: PassShow | null;
  /** How many of its forwarded emails the pass has read. */
  passEmails: number;
  /** Whether tickets can be forwarded by email on this server. */
  emailImport: boolean;
  subscription: SubscriptionStatus;
}

/** How many forwarded emails are read for one pass. */
export const PASS_EMAILS = 5;

export const PLAN_WORDS = {
  title: 'Make plans with Pro',
  free: 'Unlimited manual entries, notes, photos and history.',
  passTitle: 'Free Pro Show Pass',
  passRules: 'One show per account · No card or renewal',
  passAny: 'Try Pro on one show you saved.',
  passPreview: 'Preview my free pass',
  proTitle: 'Pro for all your shows',
  renews: 'Renews automatically until cancelled. Review before paying.',
  stay: 'Continue with Free Logbook',

  pickTitle: 'Choose one show',
  pickIntro: 'Previewing keeps your pass unused. All times are local to the venue.',
  lookalikeTitle: 'Your pass is safe',
  lookalike: 'Two tickets have the same details. Open either ticket and confirm the start time before using your pass.',
  noShowsTitle: 'No dated shows yet',
  noShows: 'Pick a performance in Discover or add a date by hand. Your pass will wait.',
  findShow: 'Find a show',
  keepFree: 'Keep using Free Logbook',

  checkTitle: 'Check saved ticket',
  checkNote: 'Only use a confirmed time. This edits your logbook and leaves your pass unused.',
  checkTwice: 'Saved the same ticket twice? Open the show and delete the extra one.',
  checkSaved: 'Updated. Your pass is still unused.',
  checkAgain: 'Change start time',
  checkMissing: 'Check the start on your ticket.',

  activeTitle: 'Your Show Pass',
  extend: 'Confirm a ticket before then to extend through at least noon the next day.',
  extended: 'Through local noon the next day or actual end, whichever is later.',
  noDate: 'Covers the show until it has a new date and that date has passed.',
  once: 'One performance per account. No card, charge or automatic subscription.',
  nothingExtra: 'Pro adds nothing to this show yet. Keep your pass for another one.',
  activate: 'Activate for this show',
  another: 'Save my pass for another show',

  takenTitle: 'Pass already active',
  takenElsewhere: 'Activated on another device',
  taken: 'Your original choice stays covered. No extra pass was used.',
  endedTitle: 'Pass ended',
  endedLead: 'Your logbook is still free',
  ended: 'No subscription started. Your saved shows, notes and photos are here.',
} as const;

/**
 * What Pro does today, under "Pro for all your shows". Name a feature once it
 * works for everybody, on the website and the phone, and not before: people
 * pay for this line.
 */
export function proLine({ emailImport }: Pick<PlanStatus, 'emailImport'>): string {
  return `${emailImport ? 'Ticket imports by email, setlists' : 'Setlists'}, shows added from a message or poster, and a daily email.`;
}

/** One line of what a pass covers. `included` is false for what it leaves out. */
export interface PassLine {
  title: string;
  detail: string;
  included: boolean;
}

/**
 * What a pass does for this show. Like `proLine`, only what works today.
 * `worthIt` is false when it would do nothing, and then it can't be used there.
 */
export function passCoverage(
  show: Pick<PassShow, 'setlist'>,
  { emailImport, passEmails }: Pick<PlanStatus, 'emailImport' | 'passEmails'>,
  active: boolean,
): { lines: PassLine[]; worthIt: boolean } {
  const does = [
    ...(emailImport
      ? [
          active
            ? { title: 'Import allowance', detail: `${passEmails} of ${PASS_EMAILS} emails used. Apple Wallet uses none.` }
            : { title: 'Add your ticket', detail: `Forward up to ${PASS_EMAILS} emails about this show. Apple Wallet uses none.` },
        ]
      : []),
    ...(show.setlist
      ? [{ title: 'Predicted setlist', detail: "From the artist's recent shows, once they are posted." }]
      : []),
  ].map((line) => ({ ...line, included: true }));
  return {
    worthIt: does.length > 0,
    lines: [...does, { title: 'Coverage varies', detail: 'Only published times. Daily email requires Pro.', included: false }],
  };
}

type PassLabel = Pick<PassShow, 'day' | 'start' | 'seat'>;

/** "7 PM PT · Sat, Feb 20, 2027". The seat stands in for a start that isn't known. */
export function passLead({ day, start, seat }: PassLabel): string {
  const many = day.includes(' to ');
  return [start ?? seat ?? (many ? null : 'Time pending'), day].filter(Boolean).join(' · ');
}

/** "Sat, Feb 20, 2027 · 7 PM PT" */
export function passWhen({ day, start }: Omit<PassLabel, 'seat'>): string {
  return [day, start ?? (day.includes(' to ') ? null : 'Time pending')].filter(Boolean).join(' · ');
}

/** "Greek Theatre · Berkeley · Row F", the seat only where the lead doesn't say it. */
export function passPlace({ place, start, seat }: Pick<PassShow, 'place' | 'start' | 'seat'>): string {
  return [place, start ? seat : null].filter(Boolean).join(' · ');
}

/** When the pass stops and why, before it is used and while it runs. */
export function passCutoff({ until, ticketed }: Pick<PassShow, 'until' | 'ticketed'>, active: boolean): { title: string; detail: string } {
  return {
    title: until ? `${active ? 'Active' : 'Would cover'} through ${until}` : 'Waiting for a new date',
    detail: !until ? PLAN_WORDS.noDate : ticketed ? PLAN_WORDS.extended : PLAN_WORDS.extend,
  };
}

/** One price to choose: "$24.99 / year", and how it is billed. */
export function planChoice(offer: SubscriptionOffer, period: SubscriptionPeriod): { price: string; billed: string } {
  const often = period === 'yearly' ? 'annually' : 'monthly';
  return {
    price: subscriptionPrice(offer, period).replace(/ a (month|year)$/, ' / $1'),
    billed:
      offer.trialDays > 0
        ? `Free for ${offer.trialDays} days, then billed ${often}`
        : // Apple's price names its own currency. Ours only picks the legal terms there.
          `Billed ${often}${offer.storePrice ? '' : ` · ${offer.currency.toUpperCase()}`}`,
  };
}

/** "Review $24.99 yearly". It leads to the review, which says what is charged and when. */
export function reviewLabel(offer: SubscriptionOffer, period: SubscriptionPeriod): string {
  return `Review ${subscriptionPrice(offer, period).replace(/ a (month|year)$/, '')} ${period}`;
}

/** The rows of the review: what is charged today, and after that. */
export function reviewLines(
  offer: SubscriptionOffer,
  period: SubscriptionPeriod,
  boughtOn: 'web' | 'iphone',
  now: Date,
): { label: string; value: string }[] {
  const taxed = boughtOn === 'web' && offer.currency === 'usd';
  const price = subscriptionPrice(offer, period).replace(/ a (month|year)$/, taxed ? ' plus tax' : '');
  return [
    ...(offer.trialDays > 0
      ? [
          { label: 'Due today', value: 'Nothing' },
          { label: `Due ${subscriptionDay(trialEnd(offer.trialDays, now).toISOString())}`, value: price },
        ]
      : [{ label: 'Due today', value: price }]),
    { label: 'Renews', value: period === 'yearly' ? 'Every year' : 'Every month' },
  ];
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
