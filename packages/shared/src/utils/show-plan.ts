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
 * `was`, from an older app, everything sent is taken.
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

export interface PlanCatchUp {
  draft: PlanValues;
  was: PlanValues;
  /** The newer value of each field that both sides changed. */
  changed: Partial<PlanValues>;
}

/**
 * A form after the show was read again: fields left alone follow it, and typed
 * ones stay. `moved` is for a show that has another date by now, whose times
 * say nothing about the ones typed.
 */
export function catchUpPlan(
  { draft, was }: { draft: PlanValues; was: Partial<PlanValues> },
  latest: PlanValues,
  { moved = false }: { moved?: boolean } = {},
): PlanCatchUp {
  const next: PlanCatchUp = { draft: { ...draft }, was: { ...latest }, changed: {} };
  for (const field of PLAN_FIELDS) {
    if (moved && isTime(field)) next.was[field] = was[field] ?? null;
    else if (draft[field] === was[field]) next.draft[field] = latest[field];
    else if (latest[field] !== was[field] && latest[field] !== draft[field]) next.changed[field] = latest[field];
  }
  return next;
}

/** A form for changes the server turned down, in the order they were made. */
export function unsavedPlan(
  refused: readonly (Partial<PlanValues> & { forDate?: string | null; was?: Partial<PlanValues> })[],
  latest: PlanValues,
  date: string | null,
): PlanCatchUp {
  const form: PlanCatchUp = { draft: { ...latest }, was: latest, changed: {} };
  for (const plan of refused) {
    for (const field of PLAN_FIELDS) {
      const mine = plan[field];
      const before = plan.was?.[field];
      if (mine === undefined || mine === before) continue;
      if (isTime(field) && plan.forDate !== undefined && plan.forDate !== date) continue;
      form.draft[field] = mine;
      delete form.changed[field];
      if (before !== undefined && latest[field] !== before && latest[field] !== mine) form.changed[field] = latest[field];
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

/** Over the form, once it has caught up. */
export const PLAN_CATCH_UP = 'This was changed elsewhere while you were editing. Check the fields below, then save again.';
/** Over a form that opens with changes a phone couldn't save. */
export const PLAN_UNSAVED = "These changes haven't been saved yet. Check them, then save again.";
