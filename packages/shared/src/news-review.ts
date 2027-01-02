/**
 * The words for news from a forwarded email (a presale, a venue's message, a
 * change of plans), for the website and the phone. What each step means is
 * decided in `packages/api/src/show-news.ts`.
 */

import { formatClockTime } from './utils/performance-label';
import { parseClockTime, reviewDay, reviewTime, showWhen, type ImportHeader, type ReviewedShow } from './import-review';

export interface NewsMoment {
  date: string;
  time: string | null;
  zone: string | null;
}

interface About {
  headliner: string;
  production_name: string | null;
  venue_name: string | null;
  venue_city: string | null;
  date: string | null;
  time: string | null;
  link: string | null;
  from?: string;
}

export type ShownNews = About &
  (
    | { kind: 'sale'; program: string | null; hasCode: boolean; opens: NewsMoment | null; closes: NewsMoment | null }
    | { kind: 'info'; instructions: string[]; doors?: string | null; entrance?: string | null }
    | {
        kind: 'change';
        change: 'cancelled' | 'postponed' | 'date' | 'time' | 'venue';
        new_date: string | null;
        new_time: string | null;
        new_venue: string | null;
        refund_by: NewsMoment | null;
      }
  );

export interface NewsReview {
  saved: boolean;
  step: 'which' | 'none' | 'bought' | 'ended' | 'save';
  update: ShownNews;
  show: ReviewedShow | null;
  choices: ReviewedShow[];
  current: { doors: string | null; entrance: string | null };
  /** The change is clear enough to put on the show. Left out while shows don't follow changes. */
  applies?: boolean;
}

export const NEWS_WORDS = {
  private: 'For your account only',
  privateText: 'The code stays out of links, shared plans and notifications.',
  hidden: '••••••',
  reveal: 'Reveal',
  hide: 'Hide',
  codeShown: 'The code is shown',
  entrance: 'Entrance',
  ownDoors: 'Doors, venue time',
  badDoors: 'Enter a time like 6:15 PM.',
  gone: 'This email was taken care of somewhere else, or your show changed. Check it again.',
  lost: 'We couldn’t tell whether that saved. Check it and try again.',
} as const;

/** In a list: "Presale", "Ticket sale", "Venue message" or "Change of plans". */
export function newsLabel(news: Pick<ShownNews, 'kind'> & { hasCode?: boolean; program?: string | null }): string {
  const { kind } = news;
  if (kind === 'sale') return news.hasCode || /pre-?sale/i.test(news.program ?? '') ? 'Presale' : 'Ticket sale';
  return kind === 'info' ? 'Venue message' : 'Change of plans';
}

/** "Wed, Mar 3, 2027, 10 AM PT", with the zone only where the email named it. */
export function newsMoment({ date, time, zone }: NewsMoment): string {
  return [reviewDay(date), time && [formatClockTime(time), zone].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

export function newsHeader({ show, step, update }: NewsReview): ImportHeader {
  const date = show?.date ?? update.date;
  const time = show?.time ?? update.time;
  return {
    badge: !show
      ? step === 'which' ? 'Check the show' : 'Not in your shows'
      : show.state === 'watching' ? 'Watching' : show.state === 'past' ? 'Attended' : 'Have tickets',
    title: show?.title ?? update.production_name ?? update.headliner,
    venue: show?.venueName ?? update.venue_name ?? 'Venue not given',
    city: show?.venueCity ?? update.venue_city,
    day: date ? reviewDay(date) : 'No date given',
    time: time ? reviewTime(time, show?.timeZone ?? null) : 'Time not given',
  };
}

/** The email gives other doors than the ones on the show, so the person picks. Once it is saved they have: the plan may be edited since. */
export function doorsToChoose({ update, current, saved }: NewsReview): { fresh: string; kept: string } | null {
  if (saved || update.kind !== 'info' || !update.doors || !current.doors || update.doors === current.doors) return null;
  return { fresh: update.doors, kept: current.doors };
}

const CHANGE = {
  cancelled: 'This show is cancelled',
  postponed: 'This show is postponed',
  date: 'This show has a new date',
  time: 'This show has a new time',
  venue: 'This show has a new venue',
} as const;

/** The heading, a word of warning where one is due, and the button. Null `save`: nothing to put on the show. */
export function newsCopy(review: NewsReview): { title: string; intro: string; save: string | null } {
  const { step, update, show, saved } = review;
  if (step === 'which' && review.choices.length === 1) {
    return { title: 'Is this the show?', intro: 'The email doesn’t match your saved show exactly, so check that it is the one.', save: null };
  }
  if (step === 'which') return { title: 'Which show is this about?', intro: 'The email fits more than one show you saved, or doesn’t say which.', save: null };
  if (step === 'none') return { title: 'You haven’t saved this show', intro: 'Add the show first. This email waits for it.', save: null };
  if (step === 'bought') return { title: 'You already have tickets', intro: 'This announcement is for a sale you don’t need. Your ticket stays as it is.', save: null };
  if (step === 'ended') return { title: 'This sale is over', intro: 'There is nothing left to save from this email.', save: null };
  if (update.kind === 'sale') {
    return {
      title: update.hasCode ? 'Private presale' : newsLabel(update),
      intro: 'This email isn’t proof of a purchase. You keep watching the show.',
      save: saved ? null : update.hasCode ? 'Save privately' : 'Save to my show',
    };
  }
  if (update.kind === 'change') {
    return review.applies
      ? { title: CHANGE[update.change], intro: 'Check it before your show changes. Your ticket, seat and notes stay.', save: 'Update my show' }
      : { title: CHANGE[update.change], intro: 'Your saved show stays as it is until you change it.', save: null };
  }
  const entry = doorsToChoose(review) !== null || savedEntrance(review) !== undefined;
  return entry
    ? { title: 'Your entry has changed', intro: 'Review the venue’s latest message before updating your plan.', save: 'Update plan' }
    : {
        title: saved ? 'From the venue' : 'New venue email',
        intro: show?.state === 'watching' ? 'This email isn’t proof of a purchase. You keep watching the show.' : 'Your seat and payment stay the same.',
        save: saved ? null : 'Save instructions',
      };
}

/** "Doors open earlier", and that the show itself hasn't moved. */
export function doorsCopy({ fresh, kept }: { fresh: string; kept: string }, show: ReviewedShow | null): { title: string; text: string } {
  return {
    title: fresh < kept ? 'Doors open earlier' : 'Doors open later',
    text: show?.time ? `The show still starts at ${reviewTime(show.time, show.timeZone)}.` : 'Nothing else about the show changes.',
  };
}

/** The saved entrance, where the email names another one. */
export function savedEntrance({ update, current, saved }: NewsReview): string | undefined {
  return !saved && update.kind === 'info' && update.entrance && current.entrance && current.entrance !== update.entrance
    ? `You saved: ${current.entrance}`
    : undefined;
}

/** What the email says, line by line. */
export function newsDetails({ update, show }: Pick<NewsReview, 'update' | 'show'>): [string, string][] {
  const rows: [string, string | null | undefined][] =
    update.kind === 'sale'
      ? [
          ['Starts', update.opens && newsMoment(update.opens)],
          ['Ends', update.closes && newsMoment(update.closes)],
        ]
      : update.kind === 'info'
        ? [
            ['Doors', update.doors && reviewTime(update.doors, show?.timeZone ?? null)],
            [NEWS_WORDS.entrance, update.entrance],
          ]
        : [
            ['New date', update.new_date && reviewDay(update.new_date)],
            ['New start', update.new_time && reviewTime(update.new_time, show?.timeZone ?? null)],
            ['New venue', update.new_venue],
            ['Ask for a refund by', update.refund_by && newsMoment(update.refund_by)],
          ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/** "Presale page on hall.test": the link is the email's own, so its site is named. */
export function newsLink({ link, ...news }: Parameters<typeof newsLabel>[0] & Pick<ShownNews, 'link'>): string | null {
  const host = /^https:\/\/([^/?#:@]+)(?=[/?#:]|$)/i.exec(link ?? '')?.[1]?.replace(/^www\./, '');
  return host ? `${news.kind === 'sale' ? `${newsLabel(news)} page` : 'Details'} on ${host}` : null;
}

/** The doors to keep for a choice: `own` is typed. Undefined where it can't be read as a time. */
export function doorsPicked(pick: 'fresh' | 'kept' | 'own' | null, choice: { fresh: string; kept: string }, own: string): string | undefined {
  return pick === 'own' ? (parseClockTime(own) ?? undefined) : pick ? choice[pick] : undefined;
}

export const newsShowLabel = (show: ReviewedShow): { label: string; detail: string } => ({
  label: showWhen(show),
  detail: [show.title, show.venueName].filter(Boolean).join(', '),
});
