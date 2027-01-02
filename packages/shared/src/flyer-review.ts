/**
 * The words and checks of a flyer scan, for the website and the phone. What
 * the person has saved for it is decided in `packages/api/src/flyer.ts`.
 */

import { parseClockTime, reviewDay, reviewTime, showWhen, type ImportHeader, type ReviewedShow } from './import-review';
import { isRealCalendarDate } from './show-validation';
import { parseLocalDate } from './utils/dates';

export interface FlyerStopShown {
  monthDay: string | null;
  year: number | null;
  time: string | null;
  venue: string | null;
  city: string | null;
}

/** What the form holds, as typed. */
export interface FlyerForm {
  title: string;
  /** Empty until it is known. */
  kind: FlyerKind | '';
  /** "03/06" */
  monthDay: string;
  year: string;
  time: string;
  venue: string;
  city: string;
  link: string;
}

export type FlyerKind = 'concert' | 'theatre' | 'comedy' | 'festival';

export interface CheckedFlyer {
  title: string;
  kind: FlyerKind;
  link: string | null;
  date: string;
  time: string | null;
  venue: string;
  city: string;
}

export const FLYER_WORDS = {
  scanTitle: 'Scan a flyer',
  scanIntro: 'Use a poster or playbill to start a watch.',
  chooseTitle: 'Choose a clear image',
  chooseText: 'Include the venue, city and full date. You check the details before anything is saved.',
  aiNote: 'Groq reads your image with your permission.',
  choose: 'Choose a photo',
  byHand: 'Enter details by hand',
  reading: 'Reading your flyer…',
  readingText: 'You’ll review the details first. Nothing is saved yet.',
  unread: 'We couldn’t read this one',
  unreadText: 'Try a sharper photo with the title and date in it, or enter the details by hand.',
  passUnreadText: 'Your pass can read this same photo again, but not another one. You can also enter the details by hand.',
  badFile: 'This photo can’t be used. Choose a JPEG or PNG, or enter the details by hand.',
  which: 'Which saved show do you mean?',
  failed: 'The reader didn’t answer. Your photo is still here, and nothing was saved.',
  checkTitle: 'Check the flyer',
  watchOnly: 'Watch only',
  watchOnlyText: 'This flyer doesn’t confirm a purchase.',
  stop: 'City and date',
  pickStop: 'Select a stop',
  review: 'Review watch',
  cancel: 'Cancel',
  byHandText: 'You can still enter the details by hand.',
  used: 'Flyer scan used',
  usedText: 'Your pass includes one scan. You can still enter the details by hand.',
  checking: 'Checking your shows…',
  notChecked: 'We couldn’t check your shows.',
  recheck: 'Check for a listing again',
  room: 'Keep the actual room',
  noLink: 'No ticket link supplied',
  noLinkText: 'You can add an official link later.',
  saveFailed: 'That didn’t save. Nothing changed. Try again.',
  unsure: 'We couldn’t tell whether that saved. Try again: it won’t be added twice.',
  changed: 'Your show or the listing changed since you opened this. Check it again.',
} as const;

/** An address that opens safely: https, and no name or password hidden in it. */
export function isHttpsLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** "Mar 6". 2028 has every day there is. */
const shortDay = (monthDay: string): string =>
  parseLocalDate(`2028-${monthDay}`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function stopLabel(stop: FlyerStopShown): string {
  return [stop.city ?? stop.venue, stop.monthDay && shortDay(stop.monthDay)].filter(Boolean).join(', ') || 'No place or date';
}

/** The form for one stop. What the flyer doesn't say stays empty. */
export function flyerForm(flyer: { title: string | null; kind: FlyerKind | null; link: string | null }, stop: FlyerStopShown | undefined): FlyerForm {
  return {
    title: flyer.title ?? '',
    kind: flyer.kind ?? '',
    monthDay: stop?.monthDay?.replace('-', '/') ?? '',
    year: stop?.year ? String(stop.year) : '',
    time: stop?.time ? reviewTime(stop.time, null) : '',
    venue: stop?.venue ?? '',
    city: stop?.city ?? '',
    link: flyer.link ?? '',
  };
}

/** The form for another stop. The name, kind, link and a year the person typed stay; a year printed for the last stop doesn't. */
export function moveToStop(form: FlyerForm, from: FlyerStopShown | undefined, to: FlyerStopShown | undefined): FlyerForm {
  const next = flyerForm({ title: form.title, kind: form.kind || null, link: form.link }, to);
  const typed = form.year !== String(from?.year ?? '');
  return { ...next, year: next.year || (typed ? form.year : '') };
}

/** "Fill in the missing year." */
export function flyerIntro(stops: FlyerStopShown[], form: FlyerForm): string {
  const missing = [!form.title && 'name', !form.kind && 'kind', !form.year && 'year', !form.venue && 'venue', !form.city && 'city', !form.monthDay && 'date'].filter(Boolean) as string[];
  const list = [missing.slice(0, -1).join(', '), missing.at(-1)].filter(Boolean).join(' and ');
  const fill = list ? `fill in the missing ${list}` : 'check the details';
  return stops.length > 1 ? `Choose a stop and ${fill}.` : `${fill[0]!.toUpperCase()}${fill.slice(1)}.`;
}

export type FlyerProblems = Partial<Record<keyof FlyerForm, string>>;

/** The checked details, or what is wrong with each field. */
export function checkFlyer(form: FlyerForm, today: string): { ok: CheckedFlyer } | { problems: FlyerProblems } {
  const problems: FlyerProblems = {};
  const title = form.title.trim();
  if (!title) problems.title = 'Enter the name of the show.';
  if (!form.kind) problems.kind = 'Choose what kind of show it is.';
  const [, month, day] = /^\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*$/.exec(form.monthDay) ?? [];
  const year = form.year.trim();
  const date = `${year}-${month?.padStart(2, '0')}-${day?.padStart(2, '0')}`;
  if (!/^(19|20|21)\d{2}$/.test(year)) problems.year = 'Enter a four-digit year.';
  if (!month) problems.monthDay = 'Use month and day, like 03/06.';
  else if (!problems.year && !isRealCalendarDate(date)) problems.monthDay = 'Check the month and day.';
  else if (!problems.year && date < today) problems.year = 'This date has passed. Check the year.';
  const time = parseClockTime(form.time);
  if (form.time.trim() && !time) problems.time = 'Enter a time like 7:30 PM, or clear it.';
  const venue = form.venue.trim();
  if (!venue) problems.venue = 'Confirm the room where the show takes place.';
  if (!form.city.trim()) problems.city = 'Enter the city.';
  const link = form.link.trim();
  if (link && !isHttpsLink(link)) problems.link = 'Use an official https link, or leave this empty.';
  if (Object.keys(problems).length > 0 || !form.kind) return { problems };
  return { ok: { title, kind: form.kind, date, time, venue, city: form.city.trim(), link: link || null } };
}

export interface FlyerReview {
  step: 'saved' | 'run' | 'new';
  certain: boolean;
  shows: ReviewedShow[];
  listings: { id: string; time: string; timeZone: string | null; date: string; venueName: string }[];
}

export function flyerHeader(flyer: CheckedFlyer, listing?: FlyerReview['listings'][number]): ImportHeader {
  const time = listing?.time ?? flyer.time;
  return {
    badge: FLYER_WORDS.watchOnly,
    title: flyer.title,
    venue: listing?.venueName ?? flyer.venue,
    city: flyer.city,
    day: reviewDay(flyer.date),
    time: time ? reviewTime(time, listing?.timeZone ?? null) : 'Time not given',
  };
}

export interface FlyerCopy {
  title: string;
  intro: string;
  /** The heading and text over the actions. */
  lead: string;
  text: string;
  /** Leaves the saved show as it is. */
  keep: string | null;
  /** Puts the performance on the saved show. */
  link: string | null;
  /** Adds a watch of its own. Null where that would only be a copy. */
  add: string | null;
}

/** `picked` is the saved show it is for. Undefined while there are several and the person hasn't said. */
export function flyerCopy(review: FlyerReview, picked: ReviewedShow | undefined): FlyerCopy {
  const show = picked ?? review.shows[0];
  const where = [show?.venueName, show?.venueCity].filter(Boolean).join(', ');
  if (review.step === 'saved' && show) {
    const has = show.state === 'watching' ? 'watching' : 'ticket';
    return {
      title: review.certain ? 'You have this show' : 'Is this the same show?',
      intro: picked ? `${showWhen(show)}${where ? `, ${where}` : ''}` : FLYER_WORDS.which,
      lead: !picked ? 'Saved for that day' : has === 'watching' ? 'Already watching' : 'Already ticketed',
      text: 'A flyer doesn’t confirm a purchase, so your plans stay as they are.',
      keep: !picked ? 'Keep as it is' : has === 'watching' ? 'Keep watching' : 'Keep ticket',
      link: null,
      add: review.certain ? null : 'Save separately',
    };
  }
  if (review.step === 'run' && show) {
    const listed = review.listings.length > 0;
    return {
      title: listed ? 'Link this performance?' : 'Review watch',
      intro: listed ? 'A listing gives this performance a confirmed start.' : 'Check the room and date before saving.',
      lead: listed ? 'Performance listing' : 'Wait for a confirmed time?',
      text: listed
        ? 'Link only if this is the performance you meant. Your note stays.'
        : 'Keep your saved run undated until a listing confirms the start, or create a separate watch for this date.',
      keep: listed ? 'Keep undated' : 'Keep saved run',
      link: listed ? 'Link to saved run' : null,
      add: 'Save separately',
    };
  }
  return {
    title: 'Review watch',
    intro: 'Check the room and date before saving.',
    lead: 'Create a new watch',
    text: 'You’ll see it under Shows. Nothing is marked as bought.',
    keep: null,
    link: null,
    add: 'Save new watch',
  };
}

/** The `shows.create` input for a watch of its own. The same id sent twice makes one show. */
export function flyerWatch(flyer: CheckedFlyer, id: string, clientToday: string) {
  return {
    id,
    kind: flyer.kind,
    headliner: { name: flyer.title },
    ...(flyer.kind === 'theatre' || flyer.kind === 'festival' ? { productionName: flyer.title } : {}),
    venue: { name: flyer.venue, city: flyer.city },
    date: flyer.date,
    hasTickets: false,
    clientToday,
    ...(flyer.link ? { ticketUrl: flyer.link } : {}),
    sourceRefs: { flyer: true, ...(flyer.time ? { startTime: flyer.time } : {}) },
  };
}
