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
  /** Alerts for this show are muted. */
  muted: boolean;
  /** Notifications aren't switched off in their alert settings. */
  pushOn: boolean;
}

/** The card's title when it has no sale date to lead with. */
export const WATCH_TITLE = 'Your watch';

export interface SaleNote {
  kind: 'delayed' | 'moved' | 'silent';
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
  /** A way to the resale page under it. */
  resale: boolean;
  /** Every other sale, folded away. */
  windows: { id: string; label: string; value: string }[];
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

const letters = (moment: Date, timeZone: string | null) =>
  part(moment, timeZone, { timeZoneName: 'short', hour: 'numeric' }).split(/\s/).pop() ?? '';

/** Phoenix keeps MST all year, so calling it "MT" would be an hour off Denver's in summer. */
const changesClocks = (moment: Date, timeZone: string | null) => {
  const [winter, summer] = [0, 6].map((month) => letters(new Date(Date.UTC(moment.getUTCFullYear(), month, 15)), timeZone));
  return winter !== summer;
};

/** "PT" for PST and PDT: people say when it is, not which half of the year. */
export function zoneLetters(moment: Date, timeZone: string | null): string {
  const short = letters(moment, timeZone);
  return changesClocks(moment, timeZone) ? short.replace(/^([ACEMP])[SD]T$/, '$1T') : short;
}

/** "Pacific time", for a line that explains whose clock it is. */
export function zoneWords(timeZone: string | null, now: Date = new Date()): string {
  const long = part(now, timeZone, { timeZoneName: 'long', hour: 'numeric' }).replace(/^\d+\s*[AP]M\s*/, '');
  return changesClocks(now, timeZone) ? long.replace(/ (Standard|Daylight) Time$/, ' time') : long;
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

/** The sales as they are now: what was read a while ago can have opened or ended since. */
function salesNow(facts: SalesFacts, now: Date): Pick<SalesFacts, 'nextId'> & { sales: SaleFacts[] } {
  const passed = (moment: Moment | null) => moment !== null && at(moment) <= now;
  const sales = facts.sales.map((sale) => ({
    ...sale,
    state: sale.state === 'ended' || passed(sale.endsAt) ? ('ended' as const)
      : sale.state === 'upcoming' && passed(sale.startsAt) ? ('open' as const) : sale.state,
  }));
  const next = sales.find((sale) => sale.id === facts.nextId);
  if (next?.state === facts.sales.find((sale) => sale.id === facts.nextId)?.state) return { sales, nextId: facts.nextId };
  // In the order the server picks it.
  const lead = (['upcoming', 'open', 'unknown'] as const).flatMap((state) => sales.filter((sale) => sale.state === state))[0];
  return { sales, nextId: lead?.id ?? null };
}

/** How long until what the card says changes, a day at most, to ask again then. False when nothing will. */
export function saleCardStaysFor(facts: SalesFacts | null | undefined, now: Date = new Date()): number | false {
  const ahead = (facts?.sales ?? [])
    .flatMap((sale) => [sale.startsAt, sale.endsAt])
    .flatMap((moment) => (moment ? [at(moment).getTime() - now.getTime()] : []))
    .filter((ms) => ms > 0);
  return ahead.length > 0 && Math.min(...ahead, 86_400_000) + 1000;
}

/** Null when there is nothing worth a card. */
export function saleCard(read: SalesFacts, now: Date = new Date()): SaleCard | null {
  const facts = { ...read, ...salesNow(read, now) };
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
  // A reminder on any sale still ahead: the same button opens them all.
  const set = remindableSales(facts.sales).some((sale) => sale.reminder);
  const silent = facts.muted ? 'This show is muted.' : facts.pushOn ? null : 'Notifications are off in your alert preferences.';
  if (next?.state === 'upcoming' && next.movedFrom) {
    notes.push({
      kind: 'moved',
      title: `Sale moved from ${saleMoment(next.movedFrom, next.timeZone)}`,
      text: next.reminder && !silent ? 'Your reminder now follows the new time.' : 'The time below is the new one.',
    });
  }

  if (set && silent) notes.push({ kind: 'silent', title: 'Your reminder won’t arrive', text: silent });

  const others = facts.sales.filter((sale) => sale.id !== next?.id && sale.state !== 'ended');
  const windows = others.map((sale) => ({
    id: sale.id,
    label: saleName(sale),
    value: sale.state === 'open'
      ? sale.endsAt ? `Open until ${saleMoment(sale.endsAt, sale.timeZone)}` : 'Open now'
      : sale.startsAt ? saleMoment(sale.startsAt, sale.timeZone) : 'Time not announced',
  }));
  const years = new Set(
    others.flatMap((sale) => [sale.startsAt, sale.state === 'open' ? sale.endsAt : null]
      .flatMap((moment) => (moment ? [yearOf(moment, sale.timeZone)] : []))),
  );
  const rest = { notes, windows, windowsNote: years.size === 1 ? `All dates in ${[...years][0]}.` : null };
  const official = { main: facts.officialUrl ? ('official' as const) : null, mainLabel: 'Official booking', resale: false };

  // Its published times can still say a sale is open. The listing knows better.
  if (!next || (facts.offSale && next.state !== 'upcoming')) {
    if (!facts.offSale) return { title: WATCH_TITLE, when: null, lines: [], ...official, ...rest };
    return {
      title: 'Currently off sale',
      when: null,
      lines: ['The official listing has no purchase option right now.'],
      notes,
      windows: [],
      windowsNote: null,
      ...official,
      mainLabel: 'Check official seller',
      // A listing can also be off sale because it hasn't opened yet.
      resale: facts.sales.some((sale) => sale.state === 'open' || sale.state === 'ended'),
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
  return {
    title: next.state === 'open' ? WATCH_TITLE : 'Next sale',
    when: upcoming ? saleMoment(next.startsAt!, next.timeZone) : null,
    lines,
    ...rest,
    ...(remind
      ? { main: set ? ('edit' as const) : ('remind' as const), mainLabel: set ? 'Reminder on · Edit' : 'Remind me', resale: false }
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
