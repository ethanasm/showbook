import { newsDetails, newsLabel, type ShownNews } from '../news-review';
import { isVenuePlaceholder } from './format';
import { venueStamp } from './show-night';

/** News somebody kept on a show, as `shows.detail` returns it. */
export interface KeptNews {
  id: string;
  savedAt: Date | string | null;
  update: ShownNews;
  /** A venue's email: which of the two it put in the plan. */
  gave?: { doors: boolean; entrance: boolean };
  /** Saved for a date or venue the show has moved from, so its rules may not hold. */
  otherNight?: boolean;
}

export interface VenueInfo {
  address: string | null;
  /** HH:MM, only from a message about this very show. */
  curfew: string | null;
  /** `text` fits the card, `full` is all of it. */
  rules: { text: string; full: string; from: 'email' | 'guide'; checkedAt: string } | null;
}

const MINORS = /\b(minors?|under|ages?d?|child(ren)?|kids|teens?|youth|juvenile)\b/i;
const TIME = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?\s?m\b|\b(midnight)\b/gi;

/** Without the full stop at its end. */
function unstopped(text: string): string {
  let end = text.length;
  while (end > 0 && /[.\s]/.test(text[end - 1]!)) end--;
  return text.slice(0, end);
}

const sentencesOf = (line: string) => line.split(/\n|;|(?<=[.!?])\s+(?=[A-Z])/);

/** The one curfew a message names. Two different ones, or one for minors, is no answer. */
export function curfewIn(lines: readonly string[]): string | null {
  const sentences = lines.flatMap(sentencesOf).filter((s) => /\bcurfew\b/i.test(s) && !MINORS.test(s));
  const times = sentences.flatMap((s) =>
    [...s.matchAll(TIME)].map(([, hour, minute = '00', half, midnight]) =>
      midnight ? '00:00' : `${String((Number(hour) % 12) + (/p/i.test(half!) ? 12 : 0)).padStart(2, '0')}:${minute}`,
    ),
  );
  return new Set(times).size === 1 ? times[0]! : null;
}

const SHORT = 150;

const clip = (text: string) => (text.length <= SHORT ? text : `${text.slice(0, SHORT).replace(/\s+\S*$/, '')}…`);

/** As many whole sentences as fit a card, or the first one cut at a word. */
export function shortRules(full: string): string {
  const sentences = full.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=\S)/);
  let text = '';
  for (const sentence of sentences) {
    const next = text ? `${text} ${sentence}` : sentence;
    if (next.length > SHORT) break;
    text = next;
  }
  return text || clip(sentences[0]!);
}

/** Where the venue is and what it lets in: this show's own email first, then the venue's guide. */
export function venueInfo(
  venue: { address?: string | null; entryGuide?: string | null; guideCheckedAt?: Date | string | null },
  news: readonly KeptNews[],
): VenueInfo {
  const email = news.find((n) => n.update.kind === 'info' && !n.otherNight);
  const lines = email?.update.kind === 'info' ? email.update.instructions.map((l) => l.trim()).filter(Boolean) : [];
  const guide = venue.entryGuide?.trim();
  // The curfew has its own line on the card, so its sentence goes and the rest of what was said with it stays.
  const rule = lines
    .map((l) => unstopped(curfewIn([l]) === null ? l : sentencesOf(l).map((s) => s.trim()).filter((s) => s && curfewIn([s]) === null).join(' ')))
    .filter(Boolean);
  return {
    address: venue.address?.trim() || null,
    curfew: curfewIn(lines),
    rules:
      rule.length > 0 && email?.savedAt
        ? { text: clip(rule.join(' · ')), full: lines.join('\n'), from: 'email', checkedAt: new Date(email.savedAt).toISOString() }
        : guide && venue.guideCheckedAt
          ? { text: shortRules(guide), full: guide, from: 'guide', checkedAt: new Date(venue.guideCheckedAt).toISOString() }
          : null,
  };
}

/** When to ask for the forecast again: as the one shown runs out, or later when there is none. */
export const forecastWait = (query: { state: { data?: { validUntil: string } | null } }): number => {
  const until = query.state.data?.validUntil;
  return until ? Math.min(Math.max(Date.parse(until) - Date.now() + 1_000, 60_000), 60 * 60_000) : 15 * 60_000;
};

type Evening = Parameters<typeof venueStamp>[1];

/** The rules on the card, with who says so: "No glass. Venue guide checked Feb 19, 5:45 AM PT." */
export function rulesLine(rules: NonNullable<VenueInfo['rules']>, show: Evening, now: number = Date.now()): string {
  const text = /[.!?…]$/.test(rules.text) ? rules.text : `${rules.text}.`;
  return rules.from === 'email' ? `${text} From the venue's email.` : `${text} Venue guide checked ${venueStamp(rules.checkedAt, show, now)}.`;
}

/** What goes behind "Source" for the curfew and the rules. */
export function venueInfoSources({ curfew, rules }: VenueInfo, show: Evening, now: number = Date.now()): { label: string; text: string }[] {
  const from = rules && `${rules.from === 'email' ? 'Venue email · Saved' : 'Ticketmaster venue guide · Checked'} ${venueStamp(rules.checkedAt, show, now)}`;
  return [
    ...(curfew ? [{ label: 'Curfew', text: 'The venue’s email' }] : []),
    ...(rules ? [{ label: 'Rules', text: [from, ...(rules.full.length > rules.text.length ? [rules.full] : [])].join('\n') }] : []),
  ];
}

/** "2001 Gayley Rd · Berkeley", or the venue's name without a street. */
export function venueLine(venue: { name: string; city: string | null; stateRegion?: string | null }, address: string | null): string {
  const city = isVenuePlaceholder(venue.city) ? null : venue.city;
  return [address ?? venue.name, address ? city : [city, venue.stateRegion].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
}

/** A row on the show page for news somebody kept. */
export function newsRow({ update }: KeptNews): { title: string; sub: string } {
  const [detail] = newsDetails({ update, show: null });
  const sub = detail
    ? `${detail[0]} ${detail[1]}`
    : update.kind === 'info'
      ? clip(update.instructions[0] ?? 'Read what it says')
      : update.kind === 'sale'
        ? (update.program ?? 'See the details')
        : 'See what changed';
  return { title: newsLabel(update), sub };
}
