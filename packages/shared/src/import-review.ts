/**
 * The words of the ticket review, for the website and the phone: an email that
 * was forwarded, or a pass shared from Apple Wallet.
 * What each step means is decided in `packages/api/src/import-review.ts`.
 */

import { formatClockTime } from './utils/performance-label';
import { parseValidTicketCount, validatePricePaid, validateShowDate, validateTicketCount } from './show-validation';
import { localIsoDate } from './utils/add-show-timing';
import { parseLocalDate } from './utils/dates';

export interface ReviewedShow {
  id: string;
  state: 'watching' | 'ticketed' | 'past';
  kind?: string;
  title: string;
  venueName: string | null;
  venueCity: string | null;
  timeZone: string | null;
  date: string | null;
  time: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  notes: string | null;
  saleReminder: boolean;
}

export interface TicketReview {
  step: 'date' | 'time' | 'which' | 'watch' | 'adds' | 'differs' | 'same' | 'new';
  ticket: {
    title: string;
    kind: string | null;
    venueName: string | null;
    venueCity: string | null;
    date: string | null;
    time: string | null;
    seat: string | null;
    price: string | null;
    ticketCount: number | null;
  };
  /** The ticket as it will be saved: what the show has already stays. */
  result: { seat: string | null; price: string | null; ticketCount: number };
  /** What of it the saved show doesn't have yet. */
  adds: { seat?: string; price?: string; ticketCount?: number };
  /** The email says something else than what stays. */
  conflicts: boolean;
  times: { time: string; timeZone: string | null }[];
  shows: ReviewedShow[];
  others: ReviewedShow[];
}

export const IMPORT_WORDS = {
  review: 'Review tickets',
  details: 'Ticket details',
  saved: 'Saved ticket',
  note: 'Your note',
  later: 'Decide later',
  edit: 'Edit',
  otherTime: 'Choose a different time',
  unlistedTime: 'Another time',
  different: 'This is a different show',
  source: 'Email you forwarded',
  wallet: 'Apple Wallet',
  walletSource: 'Read on this device',
  byHand: 'Enter details by hand',
  otherKind: 'Change the show, venue or type',
  inEmail: 'This ticket says',
  editIntro: 'Only what Showbook saves changes. Your ticket stays as issued.',
  closed: 'This ticket was already taken care of',
  badTime: 'Enter the whole time, or clear it.',
  failed: 'That didn’t save. Nothing changed. Try again.',
  /** No answer came back, so it may have been saved after all. */
  unsure: 'We couldn’t tell whether that saved. Check the ticket and try again.',
  changed: 'Your shows or this ticket changed since you opened it. Check it again.',
  keepPass: 'Keep the original ticket for entry. Showbook only saves the details.',
} as const;

/** "Sat, Feb 20, 2027". The year is always there: next year's run has the same day. */
export function reviewDay(date: string): string {
  return parseLocalDate(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** "PT". Undefined where the engine doesn't know the option, or the zone. */
function zoneName(timeZone: string): string | undefined {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value;
  } catch {
    return undefined;
  }
}

/** "7 PM PT", or "7 PM" where the venue's time zone isn't known. */
export function reviewTime(time: string, timeZone: string | null): string {
  const clock = formatClockTime(time);
  if (!timeZone) return clock;
  const zone = zoneName(timeZone);
  // Places without a short name of their own come back as "Lisbon Time".
  return zone && /^[A-Z]{2,4}$/.test(zone) ? `${clock} ${zone}` : clock;
}

export function showWhen(show: Pick<ReviewedShow, 'date' | 'time' | 'timeZone'>): string {
  if (!show.date) return 'No date yet';
  return [reviewDay(show.date), show.time && reviewTime(show.time, show.timeZone)].filter(Boolean).join(', ');
}

/** "$48.00" */
export function reviewPrice(price: string): string {
  return Number(price).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** What the ticket at the top shows. */
export interface ImportHeader {
  badge: string;
  title: string;
  venue: string;
  city: string | null;
  day: string;
  time: string;
}

/** The ticket at the top: what is known, and plainly what isn't. */
export function reviewHeader(review: TicketReview): ImportHeader {
  const { ticket, step, shows } = review;
  const saved = shows.length === 1 && step !== 'which' && step !== 'time' ? shows[0]! : null;
  const time = saved?.time ?? ticket.time;
  const zone = saved?.timeZone ?? review.times.find((t) => t.time === time)?.timeZone ?? null;
  const date = saved?.date ?? ticket.date;
  return {
    badge:
      step === 'date'
        ? 'Date missing'
        : step === 'time'
          ? 'Time missing'
          : !saved
            ? step === 'which'
              ? 'Check the show'
              : 'New show'
            : saved.state === 'watching'
              ? 'Watching'
              : saved.state === 'past'
                ? 'Attended'
                : 'Have tickets',
    title: saved?.title ?? ticket.title,
    venue: saved?.venueName ?? ticket.venueName ?? 'Venue not given',
    city: saved ? saved.venueCity : (ticket.venueCity ?? (step === 'new' ? 'City not given' : null)),
    day: date ? reviewDay(date) : 'No date given',
    time: time ? reviewTime(time, zone) : step === 'time' ? 'Check the time' : 'Time not given',
  };
}

/** Saving fills a gap in the saved show. */
export const hasAdds = ({ adds }: Pick<TicketReview, 'adds'>): boolean => Boolean(adds.seat || adds.price || adds.ticketCount);

/** Where the ticket came from. */
export type TicketSource = 'email' | 'wallet';

/** The heading, what will happen, and the button that does it. */
export function reviewCopy(review: TicketReview, source: TicketSource = 'email'): {
  title: string;
  intro: string;
  notice: { tone: 'ok' | 'check'; title: string; text: string } | null;
  /** What saving is called. Null where the person has to choose or fill in something first. */
  save: string | null;
} {
  const [show] = review.shows;
  const stays = show?.notes ? 'Your note stays. ' : '';
  const from = source === 'wallet' ? 'pass' : 'email';
  const check = source === 'wallet' ? (review.ticket.seat ? 'Check the showtime and your seat.' : 'Check the showtime.') : 'Check the showtime and the total.';
  const { adds } = review;
  const gap = adds.price ? `${reviewPrice(adds.price)} is added to your spending. ` : hasAdds(review) ? 'Only the gaps are filled in. ' : '';
  switch (review.step) {
    case 'date':
      return { title: 'When is it?', intro: `The ${from} gives no date for this show.`, notice: null, save: null };
    case 'time':
      return { title: 'Which performance?', intro: `The ${from} gives a date but no start time.`, notice: null, save: null };
    case 'which':
      return { title: 'Is it this show?', intro: `The ${from} could be for a show you already saved.`, notice: null, save: null };
    case 'watch':
      return {
        title: IMPORT_WORDS.review,
        intro: check,
        notice: {
          tone: 'ok',
          title: 'Matches the show you’re watching',
          text: `${stays}${show?.saleReminder ? 'The sale reminder stops. ' : ''}`.trim() ||
            (review.ticket.date && review.ticket.date < localIsoDate() ? 'It moves to your past shows.' : 'It changes to a show you have tickets to.'),
        },
        save: 'Update my show',
      };
    case 'adds':
      return adds.price
        ? {
            title: 'Add the missing price?',
            intro: 'You already have this ticket in your shows.',
            notice: { tone: 'ok', title: 'One show, counted once', text: `${stays}${gap}`.trim() },
            save: 'Add price',
          }
        : {
            title: 'Add the missing details?',
            intro: 'You already have this ticket in your shows.',
            notice: { tone: 'ok', title: 'One show, counted once', text: `${stays}${gap}`.trim() },
            save: 'Add details',
          };
    case 'differs':
      return {
        title: 'Keep what you saved?',
        intro: `This ${from} differs from the ticket in your shows.`,
        notice: { tone: 'check', title: 'Your saved details stay', text: `${gap}${gap ? 'The rest stays as you saved it.' : 'To change them, edit the show.'}` },
        save: adds.price ? 'Add price' : hasAdds(review) ? 'Add details' : 'Keep my details',
      };
    case 'same':
      return {
        title: 'Already in your shows',
        intro: `This ${from} adds nothing new.`,
        notice: { tone: 'ok', title: 'One show, no extra spending', text: `${stays}Nothing changes.` },
        save: 'Done',
      };
    case 'new':
      return review.others.length > 0
        ? {
            title: 'Add a separate show?',
            intro: check,
            notice: {
              tone: 'check',
              title: 'Another performance',
              text: `Your ${review.others.map((o) => (o.time ? reviewTime(o.time, o.timeZone) : showWhen(o))).join(' and ')} show stays as it is.`,
            },
            save: 'Add separate show',
          }
        : { title: IMPORT_WORDS.review, intro: 'Check the details before you add it.', notice: null, save: 'Add to my shows' };
  }
}

/** The form for correcting a ticket before it is added, as text. */
export interface TicketDraft {
  date: string;
  time: string;
  seat: string;
  ticketCount: string;
  price: string;
}

export function draftOf({ ticket }: Pick<TicketReview, 'ticket'>): TicketDraft {
  return {
    date: ticket.date ?? '',
    time: ticket.time ?? '',
    seat: ticket.seat ?? '',
    ticketCount: String(ticket.ticketCount ?? 1),
    price: ticket.price ?? '',
  };
}

export interface TicketDraftEdits {
  date?: string;
  time?: string;
  seat?: string;
  price?: string;
  ticketCount?: number;
}

/** What is wrong with the form, by field. Empty when it can be saved. */
export function draftErrors(draft: TicketDraft): Partial<Record<keyof TicketDraft, string>> {
  const time = draft.time.trim();
  const errors = {
    date: draft.date ? validateShowDate(draft.date) : 'Enter a date.',
    time: time && !parseClockTime(time) ? 'Enter a time like 7:30 PM.' : null,
    ticketCount: validateTicketCount(draft.ticketCount),
    price: validatePricePaid(draft.price),
  };
  return Object.fromEntries(Object.entries(errors).filter(([, problem]) => problem)) as Partial<Record<keyof TicketDraft, string>>;
}

/** An email that arrived and couldn't be read (`emailForwarding.unread`). */
export const UNREAD_WORDS = {
  label: 'Still waiting for details',
  title: 'Still waiting for details',
  intro: 'The email arrived, but we couldn’t read it yet.',
  again: 'Send the same email again',
  againText: 'Forward it once more. Your mail service may also try again by itself.',
  unchanged: 'Your shows are unchanged',
  unchangedText: 'No purchase or spending has been recorded.',
  check: 'Check again',
  drop: 'Dismiss',
  byHand: 'Enter details by hand',
  still: 'Nothing new yet.',
  copy: 'Copy address',
} as const;

/** Once it isn't waiting any more. A ticket and news have a page of their own. */
export function unreadDone(state: string | undefined): { title: string; intro: string } {
  return state === 'nothing'
    ? { title: 'We couldn’t find a ticket in it', intro: 'You can enter the details by hand.' }
    : { title: 'This email was already taken care of', intro: 'It isn’t waiting any more.' };
}

/** "Received Jan 2, 3:15 PM" on the reader's clock. */
export const receivedAtLine = (at: Date | string): string =>
  `Received ${new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;

/** What is left of a free pass, and that sending it again takes nothing. */
export const passEmailsLine = (used: number, limit: number): string =>
  `${used} of ${limit} emails used. Sending this one again doesn’t use another.`;

/** "7:30 PM", "7pm" or "19:30" as "19:30". Null for anything else, a bare "7" included: it could be either. */
export function parseClockTime(text: string): string | null {
  const match = /^(\d{1,2})(?::([0-5]\d))?\s*(?:([ap])\.?m?\.?)?$/i.exec(text.trim());
  if (!match) return null;
  const [, h, minutes, half] = match;
  const hour = Number(h);
  if (half ? hour < 1 || hour > 12 : !minutes || hour > 23) return null;
  const on24 = half ? (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0) : hour;
  return `${String(on24).padStart(2, '0')}:${minutes ?? '00'}`;
}

/** The seat, the count and the total, with the gaps named. */
export function reviewDetails(ticket: TicketReview['result']): [string, string][] {
  return [
    ['Seat', ticket.seat ?? 'Not given'],
    ['Tickets', String(ticket.ticketCount)],
    ['Total paid', ticket.price ? reviewPrice(ticket.price) : 'Unknown'],
  ];
}

/** What the email says, where the saved ticket says something else. */
export function emailSays({ seat, ticketCount, price }: TicketReview['ticket']): string {
  return [seat, ticketCount && `${ticketCount} ${ticketCount === 1 ? 'ticket' : 'tickets'}`, price && reviewPrice(price)]
    .filter(Boolean)
    .join(', ');
}

const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** As `fitTime` has it in `ticket-match.ts`: doors and curtain are often mixed up. */
const maybe = (show: ReviewedShow, time: string): boolean =>
  !show.date || !show.time || Math.abs(minutes(show.time) - minutes(time)) <= 90;

/** What is known about a start the person could pick. */
export function timeDetail(review: Pick<TicketReview, 'ticket' | 'shows' | 'others'>, time: string): string {
  const saved = [...review.shows, ...review.others];
  const show = saved.find((s) => s.time === time);
  if (!show) return saved.some((s) => maybe(s, time)) ? 'Could be the show you saved' : 'A separate show';
  return show.state === 'watching' ? 'The show you’re watching' : 'Already in your shows';
}

/** For a ticket that isn't waiting any more. After a save whose answer got lost, this is that answer. */
export function closedCopy(status: string | undefined): { title: string; intro: string } {
  return status === 'imported'
    ? { title: 'This ticket is in your shows', intro: 'It was added, here or on another device.' }
    : { title: IMPORT_WORDS.closed, intro: 'It isn’t waiting any more.' };
}

/** A start or a day decides which shows it can be for, so the answer to that is asked again. */
export const movesShow = (edits: TicketDraftEdits): boolean => edits.date !== undefined || edits.time !== undefined;

/** What of the form differs from the review it was opened with. Only that is sent. */
export function editsOf(review: Pick<TicketReview, 'ticket'>, draft: TicketDraft): TicketDraftEdits {
  const was = draftOf(review);
  const time = parseClockTime(draft.time);
  return {
    ...(draft.date && draft.date !== was.date && { date: draft.date }),
    ...(time && time !== was.time && { time }),
    ...(!draft.time.trim() && was.time && { time: '' }),
    ...(draft.seat.trim() !== was.seat && { seat: draft.seat.trim() }),
    ...(draft.price.trim() !== was.price && { price: draft.price.trim() }),
    ...(draft.ticketCount.trim() !== was.ticketCount && { ticketCount: parseValidTicketCount(draft.ticketCount) }),
  };
}
