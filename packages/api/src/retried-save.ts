/**
 * Saving again after an answer that never came (`shows.update` with `sent`).
 *
 * The first try may have been saved, and then changed on another device. The
 * form still holds what was typed here, so writing all of it would undo that
 * change. This works out, part by part, what may be written: only what was
 * changed here since, and only where the stored show still is what this form
 * sent. Anything else stays as stored, and the person is told when that means
 * their own change was left out.
 */

import type { shows } from '@showbook/db';
import { deriveShowState } from './show-state';

/** The columns each part of the form writes. `shows.update` writes the rest itself. */
const COLUMNS = {
  lineup: ['kind', 'productionName'],
  setlists: [],
  venue: ['venueId'],
  date: ['date', 'endDate', 'sourceRefs'],
  tickets: [],
  seat: ['seat'],
  price: ['pricePaid'],
  ticketCount: ['ticketCount'],
  tour: ['tourName'],
  notes: ['notes'],
} as const satisfies Record<string, readonly (keyof typeof shows.$inferSelect)[]>;

export type ShowPart = keyof typeof COLUMNS;
const PARTS = Object.keys(COLUMNS) as ShowPart[];

interface SentPerformer {
  name: string;
  tmAttractionId?: string;
  setlist?: unknown;
}

export interface SentShow {
  kind: string;
  headliner: SentPerformer;
  performers?: Array<SentPerformer & { role: string; characterName?: string; sortOrder: number }>;
  productionName?: string;
  venue: { name: string; city?: string; googlePlaceId?: string };
  date: string | null;
  endDate?: string;
  seat?: string;
  pricePaid?: string;
  ticketCount: number;
  tourName?: string;
  notes?: string | null;
  hasTickets?: boolean;
  sourceRefs?: unknown;
  clientToday?: string;
}

type StoredShow = typeof shows.$inferSelect;

/** The start time typed on the form, which is filed with the show's sources. */
export function startTimeOf(sourceRefs: unknown): string | null {
  const time = (sourceRefs as { startTime?: unknown } | null | undefined)?.startTime;
  return typeof time === 'string' ? time : null;
}

const price = (value: string | null | undefined) => (value ? Number(value) : null);

/** Each part as text, so that two versions of the form can be compared. */
function asSent(v: SentShow): Record<ShowPart, string> {
  const acts = [v.headliner, ...(v.performers ?? [])];
  return {
    lineup: JSON.stringify([
      v.kind,
      v.productionName ?? null,
      v.headliner.name,
      v.headliner.tmAttractionId,
      (v.performers ?? []).map((p) => [p.name, p.tmAttractionId, p.role, p.characterName, p.sortOrder]),
    ]),
    setlists: JSON.stringify(acts.filter((act) => act.setlist).map((act) => [act.name, act.setlist])),
    // Coordinates can arrive between two tries without anyone changing the venue.
    venue: JSON.stringify([v.venue.name, v.venue.city, v.venue.googlePlaceId]),
    date: JSON.stringify([v.date, v.kind === 'festival' ? v.endDate || null : null, startTimeOf(v.sourceRefs)]),
    tickets: String(v.hasTickets ?? false),
    seat: v.seat ?? '',
    price: String(price(v.pricePaid)),
    ticketCount: String(v.ticketCount),
    tour: v.tourName ?? '',
    notes: v.notes ?? '',
  };
}

export interface RetryPlan {
  /** Parts to leave as stored. */
  keep: Set<ShowPart>;
  /** Of those, the ones that were changed here but already had something newer. */
  newer: ShowPart[];
}

/**
 * `sameLineup` and `sameVenue` look names up, so they are asked only about a
 * part that was changed here. Setlists belong to one act each, so
 * `shows.update` settles those itself.
 */
export async function planRetry(args: {
  stored: StoredShow;
  sent: SentShow[];
  now: SentShow;
  sameLineup: (sent: SentShow) => Promise<boolean>;
  sameVenue: (sent: SentShow) => Promise<boolean>;
}): Promise<RetryPlan> {
  const { stored, sent, now } = args;
  const current = asSent(now);
  const versions = sent.map((show) => ({ show, parts: asSent(show) }));
  const latest = { show: now, parts: current };
  const storedParts: Partial<Record<ShowPart, string>> = {
    date: JSON.stringify([stored.date, stored.endDate, startTimeOf(stored.sourceRefs)]),
    seat: stored.seat ?? '',
    price: String(price(stored.pricePaid)),
    ticketCount: String(stored.ticketCount),
    tour: stored.tourName ?? '',
    notes: stored.notes ?? '',
  };
  const isStored = async (part: ShowPart, { show, parts }: (typeof versions)[number]) => {
    if (part === 'lineup') return args.sameLineup(show);
    if (part === 'venue') return args.sameVenue(show);
    if (part === 'tour' && stored.updatedAt.getTime() === stored.createdAt.getTime()) {
      // Nobody has edited it; the first save found the tour on setlist.fm.
      return true;
    }
    if (part === 'tickets') {
      return stored.state === (show.date ? deriveShowState({ ...show, date: show.date }) : 'watching');
    }
    return storedParts[part] === parts[part];
  };

  const keep = new Set<ShowPart>();
  const newer: ShowPart[] = [];
  for (const part of PARTS) {
    if (versions.every((v) => v.parts[part] === current[part])) {
      keep.add(part);
      continue;
    }
    if (part === 'setlists') continue;
    // The one saved may have been this very version.
    let ours = false;
    for (const version of [latest, ...versions]) ours ||= await isStored(part, version);
    if (!ours) {
      keep.add(part);
      newer.push(part);
    }
  }

  // A show without a date can't have tickets, so newer ones keep the date.
  const ticketsStay =
    (keep.has('tickets') && stored.state === 'ticketed') ||
    (keep.has('seat') && stored.seat) ||
    (keep.has('price') && stored.pricePaid);
  if (!now.date && ticketsStay && !keep.has('date')) {
    for (const part of ['date', 'tickets'] as const) keep.add(part);
    newer.push('date');
  }
  return { keep, newer };
}

/** `values` without the columns of the parts that stay as stored. */
export function withoutKept<T extends Partial<typeof shows.$inferInsert>>(values: T, keep: ReadonlySet<ShowPart>): Partial<T> {
  const left: Partial<T> = { ...values };
  for (const part of keep) for (const column of COLUMNS[part]) delete left[column as keyof T];
  return left;
}
