import { REMIND_BEFORE, REMIND_BEFORE_DEFAULT, type RemindBefore } from './show-alerts';

/**
 * What the sale card on a show page says, the same on the website and the
 * phone. Times are the venue's. Dates may arrive as text from a phone's saved
 * copy.
 */

type Moment = Date | string;

export interface SaleFacts {
  id: string;
  kind: 'public' | 'presale';
  name: string | null;
  startsAt: Moment | null;
  endsAt: Moment | null;
  state: 'unknown' | 'upcoming' | 'open' | 'ended';
  localTime: string | null;
  timeZone: string | null;
  url: string | null;
  movedFrom: Moment | null;
  ownProgram: boolean;
  reminder: boolean;
  minutesBefore: number | null;
}

export interface SalesFacts {
  sales: readonly SaleFacts[];
  nextId: string | null;
  checkedAt: Moment | null;
  delayed: boolean;
  offSale: boolean;
  officialUrl: string | null;
  canRemind: boolean;
}

export interface SaleNote {
  kind: 'delayed' | 'moved';
  title: string;
  text: string;
}

export interface SaleCard {
  title: string;
  /** The big line: when the next sale opens. */
  when: string | null;
  lines: string[];
  notes: SaleNote[];
  /** The yellow button. Null when there is nothing to press. */
  main: 'remind' | 'edit' | 'official' | null;
  mainLabel: string;
  /** Every other sale, folded away. */
  windows: { id: string; label: string; value: string; url: string | null }[];
  /** Said once under them when all fall in one year. */
  windowsNote: string | null;
}

const at = (moment: Moment) => new Date(moment);

function part(moment: Date, timeZone: string | null, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timeZone ?? undefined }).format(moment);
  } catch {
    return new Intl.DateTimeFormat('en-US', options).format(moment);
  }
}

/** "PT" for PST and PDT: people say when it is, not which half of the year. */
export function zoneLetters(moment: Date, timeZone: string | null): string {
  const long = part(moment, timeZone, { timeZoneName: 'short', hour: 'numeric' }).split(/\s/).pop() ?? '';
  return long.replace(/^([ACEMP])[SD]T$/, '$1T');
}

/** "Pacific time", for a line that explains whose clock it is. */
export function zoneWords(timeZone: string | null, now: Date = new Date()): string {
  const long = part(now, timeZone, { timeZoneName: 'long', hour: 'numeric' }).replace(/^\d+\s*[AP]M\s*/, '');
  return long.replace(/ (Standard|Daylight) Time$/, ' time');
}

export const saleDay = (moment: Moment, timeZone: string | null) =>
  part(at(moment), timeZone, { month: 'short', day: 'numeric' });

/** "10 AM PT", or "10:30 AM PT". */
export function saleClock(moment: Moment, timeZone: string | null): string {
  const clock = part(at(moment), timeZone, { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s/g, ' ');
  return `${clock} ${zoneLetters(at(moment), timeZone)}`;
}

/** "Mar 3 · 10 AM PT" */
export const saleMoment = (moment: Moment, timeZone: string | null) =>
  `${saleDay(moment, timeZone)} · ${saleClock(moment, timeZone)}`;

const yearOf = (moment: Moment, timeZone: string | null) => part(at(moment), timeZone, { year: 'numeric' });

export function saleName(sale: Pick<SaleFacts, 'kind' | 'name'>): string {
  return sale.kind === 'public' ? 'General sale' : (sale.name ?? 'Presale');
}

/** The sales a reminder can be set for: they haven't opened, or nobody knows when they do. */
export const remindableSales = <S extends Pick<SaleFacts, 'state'>>(sales: readonly S[]): S[] =>
  sales.filter((sale) => sale.state === 'upcoming' || sale.state === 'unknown');

/** Null when there is nothing worth a card. */
export function saleCard(facts: SalesFacts): SaleCard | null {
  const next = facts.sales.find((sale) => sale.id === facts.nextId) ?? null;
  if (!next && !facts.officialUrl && !facts.offSale) return null;

  const notes: SaleNote[] = [];
  if (facts.delayed && facts.checkedAt) {
    const zone = next?.timeZone ?? facts.sales[0]?.timeZone ?? null;
    notes.push({
      kind: 'delayed',
      title: 'Updates delayed',
      text: `Last successful check · ${saleDay(facts.checkedAt, zone)}, ${saleClock(facts.checkedAt, zone)}. Your watch stays in place.`,
    });
  }
  if (next?.movedFrom) {
    notes.push({
      kind: 'moved',
      title: `Sale moved from ${saleMoment(next.movedFrom, next.timeZone)}`,
      text: next.reminder ? 'Your reminder now follows the new time.' : 'The time below is the new one.',
    });
  }

  const others = facts.sales.filter((sale) => sale.id !== next?.id && sale.state !== 'ended');
  const windows = others.map((sale) => ({
    id: sale.id,
    label: saleName(sale),
    value: sale.state === 'open'
      ? sale.endsAt ? `Open until ${saleMoment(sale.endsAt, sale.timeZone)}` : 'Open now'
      : sale.startsAt ? saleMoment(sale.startsAt, sale.timeZone) : 'Time not announced',
    url: sale.url,
  }));
  const years = new Set(
    others.flatMap((sale) => [sale.startsAt, sale.state === 'open' ? sale.endsAt : null]
      .flatMap((moment) => (moment ? [yearOf(moment, sale.timeZone)] : []))),
  );
  const rest = { notes, windows, windowsNote: years.size === 1 ? `All dates in ${[...years][0]}.` : null };
  const official = { main: facts.officialUrl ? ('official' as const) : null, mainLabel: 'Official booking' };

  if (!next) {
    if (!facts.offSale) return { title: 'Your watch', when: null, lines: [], ...official, ...rest };
    return {
      title: 'Currently off sale',
      when: null,
      lines: ['The official listing has no purchase option right now.'],
      ...rest,
      ...official,
      mainLabel: 'Check official seller',
    };
  }

  const ends = next.endsAt ? `Ends ${saleDay(next.endsAt, next.timeZone)} at ${saleClock(next.endsAt, next.timeZone)}` : null;
  const lines: string[] = [];
  if (next.state === 'open') lines.push([`${saleName(next)} open`, ends].filter(Boolean).join(' · '));
  else if (next.startsAt) lines.push(`${saleName(next)} · ${ends ?? yearOf(next.startsAt, next.timeZone)}`);
  else lines.push(`${saleName(next)} · Time not announced`);
  if (next.ownProgram) lines.push('Possible member match. The issuer checks eligibility.');

  const upcoming = next.state === 'upcoming' && next.startsAt !== null;
  const remind = facts.canRemind && next.state !== 'open';
  // One set for another of the sales counts: the same button opens both.
  const set = facts.sales.some((sale) => sale.reminder && sale.state !== 'ended');
  return {
    title: next.state === 'open' ? 'Your watch' : 'Next sale',
    when: upcoming ? saleMoment(next.startsAt!, next.timeZone) : null,
    lines,
    ...rest,
    ...(remind
      ? { main: set ? ('edit' as const) : ('remind' as const), mainLabel: set ? 'Reminder on · Edit' : 'Remind me' }
      : official),
  };
}

export const REMIND_BEFORE_WORDS: Record<RemindBefore, string> = {
  15: '15 minutes',
  60: '1 hour',
  1440: '1 day',
};

/** How far ahead a reminder can still be set, and which one to start with. */
export function reminderChoices(
  sale: Pick<SaleFacts, 'startsAt' | 'minutesBefore'>,
  now: Date = new Date(),
): { options: { value: RemindBefore; label: string }[]; selected: RemindBefore } {
  const open = REMIND_BEFORE.filter(
    (minutes) => !sale.startsAt || minutes === sale.minutesBefore || at(sale.startsAt).getTime() - minutes * 60_000 > now.getTime(),
  );
  const options = (open.length > 0 ? open : [REMIND_BEFORE[0]]).map((value) => ({ value, label: REMIND_BEFORE_WORDS[value] }));
  const wanted = sale.minutesBefore ?? REMIND_BEFORE_DEFAULT;
  return { options, selected: options.find((o) => o.value === wanted)?.value ?? options[options.length - 1]!.value };
}

/** Program names typed in one field, split at commas. */
export function programsFrom(text: string): string[] {
  const seen = new Set<string>();
  return text.split(',').flatMap((raw) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    return [name];
  });
}
