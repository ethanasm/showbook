/**
 * Pure logic for the one-screen Add a show flow (mobile twin of the
 * web Add page redesign, decision 2026-12-09).
 *
 *   - The date decides past (Logbook) vs upcoming (Upcoming). The rule
 *     and labels come from `@showbook/shared` so web, mobile and the
 *     server's `deriveShowState` agree; this module only adds the
 *     mobile form's free-text date normalization on top.
 *   - Chat fills the form instead of routing to it: `applyChatParse`
 *     overwrites the fields a parse produced and leaves the rest, and
 *     `describeFill` says what it filled. Nothing here saves.
 *   - `formPatchFromParams` decodes the `/add/form` route params
 *     (search, map, discover, wallet, festival poster, Ticketmaster
 *     picks) into form values, so a route prefill and a Ticketmaster
 *     pick in chat go through one decoder.
 *
 * Kept free of React / tRPC so it sits inside the `lib/**` coverage gate.
 */

import {
  classifyShowDate,
  destinationName,
  localIsoDate,
  relativeDayLabel,
  saveLabel,
  type ShowTiming,
} from '@showbook/shared';

import { isYmd, normalizeDateInput } from './dateInput';
import {
  emptyShowFormValues,
  type PerformerRow,
  type ShowFormKind,
  type ShowFormValues,
} from './showForm';
import { tmResultToFormParams, type TmChatMatch } from './chat-tm-match';

// ---------------------------------------------------------------------------
// Date → destination
// ---------------------------------------------------------------------------

export interface DateStatus {
  /** null until the date field holds a parseable date. */
  timing: ShowTiming | null;
  /** "in 60 days -> Upcoming", "3 years ago -> Logbook", or a prompt. */
  line: string;
}

/**
 * Status line under the date field. Accepts whatever the user typed
 * ("Aug 5, 2018", "2027-02-07") and normalizes before classifying.
 */
export function dateStatus(date: string, now: Date = new Date()): DateStatus {
  const ymd = normalizeDateInput(date, { now });
  const timing = isYmd(ymd) ? classifyShowDate(ymd, now) : null;
  if (!timing) {
    return { timing: null, line: 'Logbook or Upcoming, from the date' };
  }
  return {
    timing,
    line: `${relativeDayLabel(ymd, now)} → ${destinationName(timing)}`,
  };
}

/** Header save label for the Add form: "Add to Logbook" / "Add to Upcoming". */
export function addSaveLabel(date: string, now: Date = new Date()): string {
  const ymd = normalizeDateInput(date, { now });
  return saveLabel(isYmd(ymd) ? ymd : '', false, now);
}

/**
 * The `hasTickets` field for `shows.create`. Only an upcoming date asks
 * "Got tickets?", so a past or missing date sends nothing and the server
 * falls back to its date / seat / price rule.
 */
export function hasTicketsForCreate(
  date: string,
  hasTickets: boolean,
  now: Date = new Date(),
): boolean | undefined {
  return dateStatus(date, now).timing === 'upcoming' ? hasTickets : undefined;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ShowFormValidation {
  errors: Partial<Record<'title' | 'venue' | 'date' | 'endDate', string>>;
  /** Canonical YYYY-MM-DD when parseable, else the dash-normalized input. */
  date: string;
  endDate: string;
}

const DATE_ERROR = 'Use YYYY-MM-DD (or “Aug 5, 2018”)';

const TITLE_NOUN: Record<ShowFormKind, string> = {
  concert: 'headliner',
  comedy: 'headliner',
  theatre: 'production name',
  festival: 'festival name',
};

/** Submit-time checks shared by the Add screens. */
export function validateShowForm(
  values: ShowFormValues,
  now: Date = new Date(),
): ShowFormValidation {
  const date = normalizeDateInput(values.date, { now });
  const endDate = normalizeDateInput(values.endDate, { now });
  const errors: ShowFormValidation['errors'] = {};
  if (!values.title.trim()) errors.title = `Add a ${TITLE_NOUN[values.kind]}`;
  if (!values.venue && !values.venueQuery.trim()) errors.venue = 'Pick or enter a venue';
  if (!isYmd(date)) errors.date = DATE_ERROR;
  if (values.kind === 'festival' && values.endDate.trim() && !isYmd(endDate)) {
    errors.endDate = DATE_ERROR;
  }
  return { errors, date, endDate };
}

// ---------------------------------------------------------------------------
// Route params → form values
// ---------------------------------------------------------------------------

export type FormParams = Record<string, string | string[] | undefined>;

export function paramString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function paramKind(value: string): ShowFormKind | null {
  if (value === 'concert' || value === 'theatre' || value === 'comedy' || value === 'festival') {
    return value;
  }
  return null;
}

/**
 * Decode the `performersJson` param the festival-poster flow and the
 * Ticketmaster picker use for a lineup. Defensive: a malformed payload
 * yields an empty lineup so the form still opens.
 */
export function parsePerformersJson(raw: string, newRowId: () => string): PerformerRow[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: PerformerRow[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const name = typeof e.name === 'string' ? e.name : '';
      if (!name) continue;
      out.push({
        id: newRowId(),
        name,
        tier: e.role === 'headliner' || e.tier === 'headliner' ? 'headliner' : 'support',
        tmAttractionId: typeof e.tmAttractionId === 'string' ? e.tmAttractionId : undefined,
        musicbrainzId: typeof e.musicbrainzId === 'string' ? e.musicbrainzId : undefined,
        imageUrl: typeof e.imageUrl === 'string' ? e.imageUrl : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * The form fields a set of `/add/form` params fills. Only params that
 * carry a value appear in the patch, so spreading it over existing
 * values leaves everything else alone. A venue name plus city seeds a
 * resolved venue (the show saves with the right city instead of the
 * "Unknown" placeholder); a bare name is a typeahead query.
 */
export function formPatchFromParams(
  params: FormParams,
  newRowId: () => string,
): Partial<ShowFormValues> {
  const patch: Partial<ShowFormValues> = {};
  const kind = paramKind(paramString(params.kindHint));
  if (kind) patch.kind = kind;
  const title = paramString(params.headliner);
  if (title) patch.title = title;
  const venueHint = paramString(params.venueHint);
  if (venueHint) {
    const venueCity = paramString(params.venueCity);
    patch.venueQuery = venueHint;
    patch.venue = venueCity ? { name: venueHint, city: venueCity } : null;
  }
  // Groq is asked for ISO but doesn't always comply; normalize on the
  // way in so the field starts in a valid state when it can.
  const date = paramString(params.dateHint);
  if (date) patch.date = normalizeDateInput(date);
  const endDate = paramString(params.endDateHint);
  if (endDate) patch.endDate = normalizeDateInput(endDate);
  const seat = paramString(params.seatHint);
  if (seat) patch.seat = seat;
  const performers = parsePerformersJson(paramString(params.performersJson), newRowId);
  if (performers.length > 0) patch.performers = performers;
  return patch;
}

/** Initial Add form values for a route's params (blank form when there are none). */
export function formValuesFromParams(
  params: FormParams,
  newRowId: () => string,
): ShowFormValues {
  return emptyShowFormValues(formPatchFromParams(params, newRowId));
}

// ---------------------------------------------------------------------------
// Chat → form
// ---------------------------------------------------------------------------

/** The `enrichment.parseChat` fields the form uses. */
export interface ChatParse {
  headliner: string | null;
  venue_hint: string | null;
  date_hint: string | null;
  seat_hint: string | null;
  kind_hint: string | null;
}

export type ChatFilledField = 'kind' | 'title' | 'venue' | 'date' | 'seat';

export interface ChatFillResult {
  values: ShowFormValues;
  filled: ChatFilledField[];
}

/**
 * Write a parse into the form: overwrite each field the parse produced
 * and keep the rest. A date only lands if it normalizes to YYYY-MM-DD,
 * so a vague "next Friday" can't clobber a good date with junk.
 */
export function applyChatParse(values: ShowFormValues, parsed: ChatParse): ChatFillResult {
  const next: ShowFormValues = { ...values };
  const filled: ChatFilledField[] = [];
  const kind = paramKind(parsed.kind_hint ?? '');
  if (kind) {
    next.kind = kind;
    filled.push('kind');
  }
  const headliner = parsed.headliner?.trim();
  if (headliner) {
    next.title = headliner;
    filled.push('title');
  }
  const venue = parsed.venue_hint?.trim();
  if (venue) {
    next.venueQuery = venue;
    next.venue = null;
    filled.push('venue');
  }
  const date = parsed.date_hint ? normalizeDateInput(parsed.date_hint) : '';
  if (isYmd(date)) {
    next.date = date;
    filled.push('date');
  }
  const seat = parsed.seat_hint?.trim();
  if (seat) {
    next.seat = seat;
    filled.push('seat');
  }
  return { values: next, filled };
}

/** Assistant reply after a parse: what it filled and what's left to do. */
export function describeFill(
  parsed: ChatParse,
  fill: ChatFillResult,
  now: Date = new Date(),
): string {
  const { values, filled } = fill;
  if (!parsed.headliner?.trim()) {
    return "Who's playing? Tell me the artist or show name and I'll fill in the rest.";
  }
  const parts: string[] = [];
  if (filled.includes('title')) parts.push(values.title);
  if (filled.includes('venue')) parts.push(values.venueQuery);
  if (filled.includes('date')) parts.push(values.date);
  if (filled.includes('seat')) parts.push(`seat ${values.seat}`);
  const lines = [`Filled in the form: ${parts.join(' · ')}.`];
  // Say where it lands, so a wrong year is caught before saving.
  const timing = filled.includes('date') ? classifyShowDate(values.date, now) : null;
  if (timing) {
    lines.push(
      `That's ${relativeDayLabel(values.date, now)}, so it goes to ${destinationName(timing)}.`,
    );
  }
  if (filled.includes('venue')) lines.push('Pick the matching venue in the form.');
  if (!filled.includes('date')) lines.push("I didn't catch a date, so add that too.");
  lines.push('Check the rest, then save.');
  return lines.join(' ');
}

/** Fill the form from a picked Ticketmaster event; returns the reply text too. */
export function applyTmMatch(
  values: ShowFormValues,
  match: TmChatMatch,
  newRowId: () => string,
): { values: ShowFormValues; message: string } {
  const next = { ...values, ...formPatchFromParams(tmResultToFormParams(match), newRowId) };
  const where = [match.venueName, match.date].filter(Boolean).join(' · ');
  return {
    values: next,
    message: `Filled in ${next.title}${where ? ` · ${where}` : ''} from Ticketmaster. Check the rest, then save.`,
  };
}

/**
 * The device's calendar day, sent with saves and chat parses so the
 * server files a show dated today as upcoming, matching the form.
 */
export const clientToday = (): string => localIsoDate();

/**
 * Tallest the chat thread may grow. With the keyboard down it takes up
 * to 45% of the screen. With the keyboard up that is too much: the
 * thread would push the composer under the keyboard. So it leaves room
 * for the header, the composer and a strip of the form, and never
 * shrinks below a few lines.
 */
export function chatThreadMaxHeight(windowHeight: number, keyboardHeight: number): number {
  const cap = Math.round(windowHeight * 0.45);
  if (keyboardHeight <= 0) return cap;
  const room = Math.round(windowHeight - keyboardHeight - CHAT_THREAD_RESERVE);
  return Math.max(CHAT_THREAD_MIN, Math.min(cap, room));
}

const CHAT_THREAD_RESERVE = 300;
const CHAT_THREAD_MIN = 120;
