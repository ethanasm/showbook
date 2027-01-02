import { formatClockTime } from './performance-label';
import type { ShowClock } from './show-night';

/**
 * Saving "Doors and entry" without undoing what was changed elsewhere since the
 * form opened. A save says what the form showed then (`was`), so only what the
 * person edited counts.
 */

export const PLAN_FIELDS = ['doors', 'start', 'ends', 'entrance', 'entryNotes'] as const;
export type PlanField = (typeof PLAN_FIELDS)[number];
/** Times as HH:MM. Null is an empty field. */
export type PlanValues = Record<PlanField, string | null>;

export const PLAN_LABELS: Record<PlanField, string> = {
  doors: 'Doors',
  start: 'Start',
  ends: 'Ends',
  entrance: 'Entrance',
  entryNotes: 'Entry notes',
};

const isTime = (field: PlanField): boolean => field !== 'entrance' && field !== 'entryNotes';

/** What the form shows for a show. */
export function planValues(show: {
  clock?: Pick<ShowClock, 'start'> | null;
  plan?: Omit<PlanValues, 'start'> | null;
}): PlanValues {
  const { clock, plan } = show;
  return {
    doors: plan?.doors || null,
    start: clock?.start || null,
    ends: plan?.ends || null,
    entrance: plan?.entrance || null,
    entryNotes: plan?.entryNotes || null,
  };
}

/**
 * What to store for one save. A field left as it was keeps what is stored; one
 * that somebody else changed too, to something else, is in `conflicts`. Without
 * `was`, from an older app, everything sent is taken: only for a first plan.
 */
export function mergePlan(
  stored: PlanValues,
  sent: Partial<PlanValues>,
  was: Partial<PlanValues> | null | undefined,
): { values: PlanValues; conflicts: PlanField[] } {
  const values = { ...stored };
  const conflicts: PlanField[] = [];
  for (const field of PLAN_FIELDS) {
    const mine = sent[field];
    if (mine === undefined) continue;
    const before = was?.[field];
    if (mine === before) continue;
    values[field] = mine;
    // Already stored is a save whose answer got lost.
    if (before !== undefined && stored[field] !== before && stored[field] !== mine) conflicts.push(field);
  }
  return { values, conflicts };
}

/** Whether a save would change anything that is stored. */
export const replacesPlan = (stored: PlanValues, sent: Partial<PlanValues>): boolean =>
  PLAN_FIELDS.some((field) => sent[field] !== undefined && sent[field] !== stored[field]);

export interface PlanCatchUp {
  draft: PlanValues;
  was: PlanValues;
  /** The newer value of each field that both sides changed. */
  changed: Partial<PlanValues>;
}

/** A form after the show was read again: fields left alone follow it, and typed ones stay. */
export function catchUpPlan({ draft, was }: { draft: PlanValues; was: PlanValues }, latest: PlanValues): PlanCatchUp {
  const next: PlanCatchUp = { draft: { ...draft }, was: { ...latest }, changed: {} };
  for (const field of PLAN_FIELDS) {
    if (draft[field] === was[field]) next.draft[field] = latest[field];
    else if (latest[field] !== was[field] && latest[field] !== draft[field]) next.changed[field] = latest[field];
  }
  return next;
}

/** The fields to show a newer value beside. A move clears the old times, which is no change to ask about. */
export const newerFields = (changed: Partial<PlanValues>, draft: PlanValues, moved: boolean): PlanField[] =>
  PLAN_FIELDS.filter(
    (field) => changed[field] !== undefined && changed[field] !== draft[field] && !(moved && isTime(field) && changed[field] === null),
  );

/** Whether a save edited a time. Those are for one date. */
export const editsTimes = (sent: Partial<PlanValues>, was: Partial<PlanValues>): boolean =>
  PLAN_FIELDS.some((field) => isTime(field) && sent[field] !== undefined && sent[field] !== was[field]);

/**
 * A form for changes the server turned down, in the order they were made.
 * `latest` may be the phone's own copy, which still shows them as saved.
 */
export function unsavedPlan(
  refused: readonly (Partial<PlanValues> & { forDate?: string | null; was?: Partial<PlanValues> })[],
  latest: PlanValues,
  date: string | null,
): PlanCatchUp & { moved: boolean } {
  const form = { draft: { ...latest }, was: { ...latest }, changed: {} as Partial<PlanValues>, moved: false };
  const elsewhere = (plan: (typeof refused)[number]) => plan.forDate !== undefined && plan.forDate !== date;
  for (const field of PLAN_FIELDS) {
    const edits = refused.filter(
      (plan) =>
        plan[field] !== undefined &&
        plan[field] !== plan.was?.[field] &&
        // An older app doesn't say which times were edited, so only those for this date count.
        !(isTime(field) && !plan.was && elsewhere(plan)),
    );
    const first = edits[0];
    if (!first) continue;
    const before = first.was?.[field];
    form.draft[field] = edits.at(-1)![field]!;
    if (isTime(field) && edits.some(elsewhere)) form.moved = true;
    if (edits.some((plan) => plan[field] === latest[field])) {
      // Perhaps only our own copy says so. Compared with what was there before, the save goes through or asks.
      form.was[field] = before ?? null;
    } else if (latest[field] !== before && latest[field] !== form.draft[field]) {
      form.changed[field] = latest[field];
    }
  }
  return form;
}

/** "Entrance changed elsewhere to South gate." */
export function changedElsewhere(field: PlanField, value: string | null): string {
  const label = PLAN_LABELS[field];
  if (!value) return `${label} cleared elsewhere.`;
  return `${label} changed elsewhere to ${isTime(field) ? formatClockTime(value) : value}${/[.!?]$/.test(value) ? '' : '.'}`;
}

/** The server's answer to a save that would undo a newer change. */
export function planConflict(fields: readonly PlanField[]): string {
  return `Changed elsewhere too: ${fields.map((f) => PLAN_LABELS[f].toLowerCase()).join(', ')}. Open Doors and entry to choose.`;
}

/** The server's answer to times for a date the show has left. */
export const PLAN_MOVED_ERROR = "The show's date changed. Open Doors and entry to check the times.";

/** The server's answer to an older app that would replace a saved plan. */
export const PLAN_OLDER_APP_ERROR =
  'Not saved, because it could undo a newer change. Close and reopen the app, or refresh the page, then open Doors and entry again.';

/** Over the form, once it has caught up. */
export const PLAN_CATCH_UP = 'This was changed elsewhere while you were editing. Check the fields below, then save again.';
/** Over the form, when times were typed for a date the show has left. */
export const PLAN_MOVED = "The show's date changed. Check the times, then save again.";
/** Over a form that opens with changes a phone couldn't save. */
export const PLAN_UNSAVED = "These changes haven't been saved yet. Check them, then save again.";
