// Excuses for routes that fail the responsive checks. Phase 2 of the
// Datebook redesign emptied every table here, and they are meant to stay
// empty: a route that regresses should be fixed, not listed. The mechanism
// stays so a known failure can be recorded with an owner while its fix is in
// flight, and so a fixed route fails until its row is deleted. Never add an
// entry for a route that passes.

export interface FixmeEntry {
  /** AUDIT_ROUTES name. */
  route: string;
  /** Task that removes the entry, e.g. 'Task 2.5 (W13)'. */
  task: string;
  /** The failing assertion, for the record. */
  why: string;
  /** Widths that fail; omit for all. */
  widths?: readonly number[];
  /** Only on this platform (font metrics differ); omit for all. */
  os?: NodeJS.Platform;
}

export const AUDIT_FIXMES: FixmeEntry[] = [];
export const SWEEP_FIXMES: FixmeEntry[] = [];
export const STICKY_FIXMES: FixmeEntry[] = [];

// Overflow and pinned-chrome rows, kept apart from the lists above.
//
// A route can have one row per owning task. Rows are grouped by task, one
// contiguous block each, with the reason inlined: a task deletes its own
// block and nothing else (a shared constant would go unused and fail
// noUnusedLocals once its last row is gone).
export const OVERFLOW_AUDIT_FIXMES: FixmeEntry[] = [];

export const OVERFLOW_SWEEP_FIXMES: FixmeEntry[] = [];

export const PINNED_FIXMES: FixmeEntry[] = [];

// The touch pass of the audit (hasTouch, widths under 900): rows for
// overflow that only the touch layout (More buttons, row padding) shows.
export const TOUCH_OVERFLOW_FIXMES: FixmeEntry[] = [];

/**
 * The check each list excuses. A row excuses only its own check: the other
 * checks still run on that route and width.
 *   h1        AUDIT_FIXMES (every row there is a missing <h1>)
 *   overflow  OVERFLOW_AUDIT_FIXMES, plus TOUCH_OVERFLOW_FIXMES in the touch pass
 *   sweep     overflow during the resize sweep: SWEEP_FIXMES, OVERFLOW_SWEEP_FIXMES
 *   pinned    pinned chrome in short windows: STICKY_FIXMES, PINNED_FIXMES
 */
export type AuditCheck = 'h1' | 'overflow' | 'zero-width' | 'sweep' | 'pinned';

interface Where {
  width?: number;
  touch?: boolean;
}

function rowsFor(check: AuditCheck, touch: boolean): { excuse: FixmeEntry[]; stale: FixmeEntry[] } {
  switch (check) {
    case 'h1':
      return { excuse: AUDIT_FIXMES, stale: AUDIT_FIXMES };
    case 'overflow':
      // The touch pass also honours the mouse rows, but only its own rows can
      // go stale there: a mouse row that passes on touch is still needed.
      return touch
        ? { excuse: [...OVERFLOW_AUDIT_FIXMES, ...TOUCH_OVERFLOW_FIXMES], stale: TOUCH_OVERFLOW_FIXMES }
        : { excuse: OVERFLOW_AUDIT_FIXMES, stale: OVERFLOW_AUDIT_FIXMES };
    case 'sweep':
      return { excuse: [...SWEEP_FIXMES, ...OVERFLOW_SWEEP_FIXMES], stale: [...SWEEP_FIXMES, ...OVERFLOW_SWEEP_FIXMES] };
    case 'pinned':
      return { excuse: [...STICKY_FIXMES, ...PINNED_FIXMES], stale: [...STICKY_FIXMES, ...PINNED_FIXMES] };
    default:
      return { excuse: [], stale: [] };
  }
}

function matches(e: FixmeEntry, route: string, width: number | undefined): boolean {
  return (
    e.route === route &&
    (!e.widths || width === undefined || e.widths.includes(width)) &&
    (!e.os || e.os === process.platform)
  );
}

/**
 * Settle one check against the table. `failures` are the check's messages
 * (empty means it passed). Returns the messages the test must fail on:
 *   - no row and failures: the failures;
 *   - a row and failures: nothing (excused; the row is returned for the
 *     test's annotations);
 *   - a row and no failures: one stale-row message, so a fixed route fails
 *     until its row is deleted (as test.fail reports an unexpected pass).
 */
export function settle(
  check: AuditCheck,
  route: string,
  failures: string[],
  where: Where = {},
): { report: string[]; excusedBy: FixmeEntry | null } {
  const { excuse, stale } = rowsFor(check, where.touch ?? false);
  const row = excuse.find((e) => matches(e, route, where.width)) ?? null;
  if (!row) return { report: failures, excusedBy: null };
  if (failures.length > 0) return { report: [], excusedBy: row };
  const staleRow = stale.find((e) => matches(e, route, where.width));
  if (!staleRow) return { report: [], excusedBy: row };
  const at = where.width === undefined ? '' : ` at ${where.width}`;
  return {
    report: [`stale fixme: ${check} now passes on ${route}${at}; delete the ${staleRow.task} row ("${staleRow.why}")`],
    excusedBy: row,
  };
}
