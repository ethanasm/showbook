/**
 * The words of the forwarded-ticket review, for the website and the phone.
 * What each step means is decided in `packages/api/src/import-review.ts`.
 */

import { formatClockTime } from './utils/performance-label';
import { parseValidTicketCount, validatePricePaid, validateShowDate, validateTicketCount } from './show-validation';
import { parseLocalDate } from './utils/dates';

export interface ReviewedShow {
  id: string;
  state: 'watching' | 'ticketed' | 'past';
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
  different: 'This is a different show',
  source: 'Email you forwarded',
  closed: 'This ticket was already taken care of',
  keepPass: 'Keep the original ticket for entry. Showbook only saves the details.',
} as const;

/** "Sat, Feb 20, 2027". The year is always there: next year's run has the same day. */
export function reviewDay(date: string): string {
  return parseLocalDate(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** "7 PM PT", or "7 PM" where the venue's time zone isn't known. */
export function reviewTime(time: string, timeZone: string | null): string {
  const clock = formatClockTime(time);
  if (!timeZone) return clock;
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' })
    .formatToParts(new Date())
    .find((part) => part.type === 'timeZoneName')?.value;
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
    city: saved?.venueCity ?? ticket.venueCity,
    day: date ? reviewDay(date) : 'No date given',
    time: time ? reviewTime(time, zone) : step === 'time' ? 'Check the time' : 'Time not given',
  };
}

/** The heading, what will happen, and the button that does it. */
export function reviewCopy(review: TicketReview): {
  title: string;
  intro: string;
  notice: { tone: 'ok' | 'check'; title: string; text: string } | null;
  /** What saving is called. Null where the person has to choose or fill in something first. */
  save: string | null;
} {
  const [show] = review.shows;
  const stays = show?.notes ? 'Your note stays. ' : '';
  switch (review.step) {
    case 'date':
      return { title: 'When is it?', intro: 'The email gives no date for this show.', notice: null, save: null };
    case 'time':
      return { title: 'Which performance?', intro: 'The email gives a date but no start time.', notice: null, save: null };
    case 'which':
      return { title: 'Is it this show?', intro: 'The email could be for a show you already saved.', notice: null, save: null };
    case 'watch':
      return {
        title: IMPORT_WORDS.review,
        intro: 'Check the showtime and the total.',
        notice: {
          tone: 'ok',
          title: 'Matches the show you’re watching',
          text: `${stays}${show?.saleReminder ? 'The sale reminder stops. ' : ''}`.trim() || 'It changes to a show you have tickets to.',
        },
        save: 'Update my show',
      };
    case 'adds':
      return show && !show.pricePaid && review.ticket.price
        ? {
            title: 'Add the missing price?',
            intro: 'You already have this ticket in your shows.',
            notice: { tone: 'ok', title: 'One show, counted once', text: `${stays}${reviewPrice(review.ticket.price)} is added to your spending.` },
            save: 'Add price',
          }
        : {
            title: 'Add the missing details?',
            intro: 'You already have this ticket in your shows.',
            notice: { tone: 'ok', title: 'One show, counted once', text: `${stays}Only the gaps are filled in.` },
            save: 'Add details',
          };
    case 'differs':
      return {
        title: 'Keep what you saved?',
        intro: 'This email differs from the ticket in your shows.',
        notice: { tone: 'check', title: 'Your saved details stay', text: 'To change them, edit the show.' },
        save: 'Keep my details',
      };
    case 'same':
      return {
        title: 'Already in your shows',
        intro: 'This email adds nothing new.',
        notice: { tone: 'ok', title: 'One show, no extra spending', text: `${stays}Nothing changes.` },
        save: 'Done',
      };
    case 'new':
      return review.others.length > 0
        ? {
            title: 'Add a separate show?',
            intro: 'Check the showtime and the total.',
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
export function reviewDetails(ticket: Pick<TicketReview['ticket'], 'seat' | 'price' | 'ticketCount'>): [string, string][] {
  return [
    ['Seat', ticket.seat ?? 'Not given'],
    ['Tickets', String(ticket.ticketCount ?? 1)],
    ['Total paid', ticket.price ? reviewPrice(ticket.price) : 'Unknown'],
  ];
}

/** What the email says, where the saved ticket says something else. */
export function emailSays({ seat, ticketCount, price }: TicketReview['ticket']): string {
  return [seat, ticketCount && `${ticketCount} ${ticketCount === 1 ? 'ticket' : 'tickets'}`, price && reviewPrice(price)]
    .filter(Boolean)
    .join(', ');
}

/** What is known about a start the person could pick. */
export function timeDetail(review: Pick<TicketReview, 'shows' | 'others'>, time: string): string {
  const show = [...review.shows, ...review.others].find((s) => s.time === time);
  if (!show) return 'A separate show';
  return show.state === 'watching' ? 'The show you’re watching' : 'Already in your shows';
}

/** What of the form differs from the ticket. Only that is sent. */
export function editsOf(review: Pick<TicketReview, 'ticket'>, draft: TicketDraft): TicketDraftEdits {
  const was = draftOf(review);
  const time = parseClockTime(draft.time);
  return {
    ...(draft.date && draft.date !== was.date && { date: draft.date }),
    ...(time && time !== was.time && { time }),
    ...(draft.seat.trim() !== was.seat && { seat: draft.seat.trim() }),
    ...(draft.price.trim() !== was.price && { price: draft.price.trim() }),
    ...(draft.ticketCount.trim() !== was.ticketCount && { ticketCount: parseValidTicketCount(draft.ticketCount) }),
  };
}
