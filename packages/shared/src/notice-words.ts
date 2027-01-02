import { saleClock, saleDay, saleMoment, saleName, type SaleFacts } from './sale-words';
import { addDays } from './utils/venue-time';

/**
 * What a notice says: that an artist or venue somebody follows has a new
 * night, a longer run or a new show. Made on the server for the page, the
 * website and the daily email, so all three say the same.
 */

export type NoticeKind = 'added_night' | 'extension' | 'support' | 'festival' | 'new_show';
export type NoticeReason = 'artist' | 'venue' | 'seen';

export interface NoticeFacts {
  kind: NoticeKind;
  reasons: readonly NoticeReason[];
  /** The headliner, the production or the festival. */
  act: string;
  /** Followed artists on the bill, for support acts and festivals. */
  artists: readonly string[];
  venue: string;
  city: string | null;
  /** Where it plays, when that isn't the venue itself. */
  room: string | null;
  /** The new nights, in order, as YYYY-MM-DD. */
  dates: readonly string[];
  /** The whole run, for one that goes on longer. */
  runStart: string | null;
  /** Its last day, when the venue says only from when to when it runs. */
  runEnd?: string | null;
  /** The start, when there is one new night and its time is known. */
  startsAt: Date | null;
  timeZone: string | null;
  /** The same act was already listed that day, at another time. */
  sameDay: boolean;
  /** The next sale to open. */
  sale: Pick<SaleFacts, 'kind' | 'name' | 'startsAt'> | null;
  /** Another night of the same act here that they saved. */
  otherNight: { date: string; state: 'watching' | 'ticketed' } | null;
  /** Today at the venue. */
  today: string;
  /** The day the notice was made, there. */
  madeOn: string;
}

export interface NoticeWords {
  kicker: string;
  title: string;
  /** A sentence about what is new. */
  text: string | null;
  /** When and where. */
  where: string;
  note: { title: string; text: string } | null;
  /** Null where the text says it. */
  why: string | null;
  action: string;
  email: { headline: string; text: string; lines: { label: string; value: string }[] };
}

const day = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
const weekday = (date: string) => day(date, { weekday: 'long' });
const short = (date: string) => day(date, { month: 'short', day: 'numeric' });
const year = (date: string) => date.slice(0, 4);

function joinAnd(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

const NUMBERS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

function whyWords(reasons: readonly NoticeReason[]): string {
  const artist = reasons.includes('artist');
  const venue = reasons.includes('venue');
  if (artist && venue) return 'You follow the artist and venue.';
  if (artist) return 'You follow the artist.';
  if (reasons.includes('seen')) return venue ? 'You follow the venue and have seen the artist.' : 'You’ve seen this artist before.';
  return 'You follow the venue.';
}

export function noticeWords(f: NoticeFacts): NoticeWords {
  const first = f.dates[0]!;
  const last = f.dates.at(-1)!;
  const one = f.dates.length === 1;
  const soon = last <= addDays(f.today, 180);
  const dayWord = soon ? weekday(first) : short(first);
  const clock = f.startsAt && one ? saleClock(f.startsAt, f.timeZone) : null;
  const age = f.madeOn === f.today ? 'Just now' : f.madeOn === addDays(f.today, -1) ? 'Yesterday' : short(f.madeOn);
  const newIn = f.city ? `New in ${f.city}` : 'New for you';
  const range = one && f.runEnd
    ? `${short(first)} – ${short(f.runEnd)}, ${year(f.runEnd)}`
    : one
    ? `${day(first, { weekday: 'short', month: 'short', day: 'numeric' })}, ${year(first)}`
    : `${short(f.runStart ?? first)} – ${short(last)}, ${year(last)}`;
  const place = [range, clock, f.room ?? f.venue, f.city].filter(Boolean).join(' · ');

  // The artist can have been removed since.
  const kind = (f.kind === 'support' || f.kind === 'festival') && f.artists.length === 0 ? 'new_show' : f.kind;
  const body = ((): Pick<NoticeWords, 'kicker' | 'title' | 'text' | 'where' | 'action'> & { headline: string } => {
    const city = f.city ? ` in ${f.city}` : '';
    switch (kind) {
      case 'added_night':
        return {
          kicker: `New ${one ? 'date' : 'dates'} · ${age}`,
          title: one ? (f.sameDay ? `${f.act} added another ${dayWord} show` : `${f.act} added ${dayWord}`) : `${f.act} added ${f.dates.length} nights`,
          text: null,
          where: one
            ? [short(first), clock, f.venue].filter(Boolean).join(' · ')
            : [f.dates.length <= 4 ? joinAnd(f.dates.map(short)) : `${short(first)} – ${short(last)}`, f.venue].join(' · '),
          action: one ? `See ${dayWord}` : 'See the new dates',
          headline: one ? `A new night${city}` : `New nights${city}`,
        };
      case 'extension':
        return {
          kicker: newIn,
          title: `${f.act} extended`,
          text: `${f.venue} added performances through ${day(last, { month: 'long', day: 'numeric' })}.`,
          where: place,
          action: 'Check new dates',
          headline: `A longer run${city}`,
        };
      case 'support':
        return {
          kicker: newIn,
          title: `${joinAnd(f.artists)} ${f.artists.length > 1 ? 'join' : 'joins'} ${f.act}`,
          text: `${f.artists.length > 1 ? 'Artists' : 'An artist'} you ${f.reasons.includes('artist') ? 'follow' : 'have seen'} ${f.artists.length > 1 ? 'are' : 'is'} opening at ${f.venue}.`,
          where: place,
          action: 'See the lineup',
          headline: `A new name on the bill${city}`,
        };
      case 'festival':
        return {
          kicker: newIn,
          title: f.artists.length > 1 ? `${NUMBERS[f.artists.length] ?? f.artists.length} favorites at ${f.act}` : `${f.artists[0]} at ${f.act}`,
          text: f.artists.length > 4
            ? `${joinAnd([...f.artists.slice(0, 3), `${f.artists.length - 3} more`])} are on the lineup.`
            : `${joinAnd(f.artists)} ${f.artists.length === 1 ? 'is' : f.artists.length === 2 ? 'are both' : 'are all'} on the lineup.`,
          where: place,
          action: 'See the festival',
          headline: `A festival for you${city}`,
        };
      case 'new_show':
        return {
          kicker: newIn,
          title: `${f.act} at ${f.venue}`,
          text: null,
          where: place,
          action: one && !f.runEnd ? 'See the show' : 'See the dates',
          headline: `A new show${city}`,
        };
    }
  })();

  const saleAt = f.sale?.startsAt ? new Date(f.sale.startsAt) : null;
  const saleOn = saleAt && new Intl.DateTimeFormat('en-CA', { timeZone: f.timeZone ?? undefined }).format(saleAt);
  const other = f.otherNight && `Your ${f.otherNight.date <= addDays(f.today, 180) ? weekday(f.otherNight.date) : short(f.otherNight.date)} ${f.otherNight.state === 'watching' ? 'watch' : 'ticket'} stays separate.`;
  const note = f.sale && saleAt
    ? {
        title: `${saleName(f.sale)} ${saleOn === f.today ? 'today' : saleOn === addDays(f.today, 1) ? 'tomorrow' : `on ${saleDay(saleAt, f.timeZone)}`}`,
        text: [`${saleMoment(saleAt, f.timeZone)}.`, other].filter(Boolean).join(' '),
      }
    : other ? { title: 'Your other night is unchanged', text: other } : null;

  const { headline, ...words } = body;
  const said = kind === 'support' || kind === 'festival';
  const why = whyWords(f.reasons);
  const both = why === 'You follow the artist and venue.';
  return {
    ...words,
    note,
    why: said ? null : both && f.kind === 'added_night' ? `One match · ${why}` : why,
    email: {
      headline,
      text: [
        body.text ?? `${body.title}${f.kind === 'added_night' ? ` at ${f.venue}` : ''}.`,
        said ? null : both ? 'You follow both the artist and the venue.' : why,
      ].filter(Boolean).join(' '),
      lines: [
        {
          label: one && f.runEnd ? 'Dates' : one ? `${weekday(first)}, ${short(first)}` : f.kind === 'extension' ? 'Now playing' : 'Dates',
          value: clock ?? (one && f.runEnd ? `${short(first)} – ${short(f.runEnd)}` : one ? year(first) : `${short(f.runStart ?? first)} – ${short(last)}`),
        },
        ...(f.sale && saleAt ? [{ label: saleName(f.sale), value: saleMoment(saleAt, f.timeZone) }] : []),
      ],
    },
  };
}

export const NOTICE_PAGE = {
  title: 'Show alert',
  manage: 'Manage alerts',
  gone: 'This alert isn’t available.',
  goneText: 'It may belong to another account.',
  loading: 'Loading your alert…',
  failed: 'Couldn’t load this alert.',
  /** Said under the name of something that was called off or taken down. */
  off: 'This is no longer listed. Check with the venue.',
  discover: 'Open Discover',
  /** Over the listing in Discover that an alert led to. */
  fromAlert: 'From your alert',
  finding: 'Loading the show…',
  findFailed: 'Couldn’t load the show from your alert.',
  retry: 'Try again',
} as const;
