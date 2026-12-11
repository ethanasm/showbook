// Routes that fail the responsive checks until their Phase 2 screen lands.
// Each Phase 2 task deletes its entries; the count goes to zero at the end
// of Phase 2. Never add an entry for a route that passes.

export interface FixmeEntry {
  /** AUDIT_ROUTES name. */
  route: string;
  /** Phase 2 task and screens that remove the entry, e.g. 'Task 2.5 (W13)'. */
  task: string;
  /** The failing assertion, for the record. */
  why: string;
  /** Widths that fail; omit for all. */
  widths?: readonly number[];
  /** Only on this platform (font metrics differ); omit for all. */
  os?: NodeJS.Platform;
}

const NO_H1 = '<main> has no <h1> at any width';

export const AUDIT_FIXMES: FixmeEntry[] = [
  { route: 'add', task: 'Task 2.5 (W13)', why: NO_H1 },
  { route: 'map', task: 'Task 2.6 (W14)', why: NO_H1 },
  { route: 'venues', task: 'Task 2.7 (W15)', why: NO_H1 },
  { route: 'venue-detail', task: 'Task 2.7 (W15)', why: NO_H1 },
  { route: 'no-city-venue-detail', task: 'Task 2.7 (W15)', why: NO_H1 },
  { route: 'artists', task: 'Task 2.7 (W16)', why: NO_H1 },
  { route: 'artist-detail', task: 'Task 2.7 (W16)', why: NO_H1 },
  { route: 'admin', task: 'Task 2.8 (W18)', why: NO_H1 },
  { route: 'admin-eval', task: 'Task 2.8 (W18)', why: NO_H1 },
  { route: 'not-found', task: 'Task 2.9 (W22)', why: NO_H1 },
];
export const SWEEP_FIXMES: FixmeEntry[] = [];
export const STICKY_FIXMES: FixmeEntry[] = [];

// Found by the corrected overflow detector and the pinned-chrome check in
// the Phase 1 final-review fix wave. Kept apart from the lists above so the
// Phase 2 branches that delete rows there merge cleanly.
//
// A route can have one row per owning task. Rows are grouped by task, one
// contiguous block each, with the reason inlined: a task deletes its own
// block and nothing else (a shared constant would go unused and fail
// noUnusedLocals once its last row is gone).
export const OVERFLOW_AUDIT_FIXMES: FixmeEntry[] = [
  // Task 2.3
  { route: 'shows-upcoming', task: 'Task 2.3 (W4)', why: 'kind div.segmented-filter runs past the viewport (right 394)', widths: [320, 390] },
  { route: 'shows-past', task: 'Task 2.3 (W4)', why: 'div[data-testid="logbook-year-filter"] (right 408) and the kind div.segmented-filter run past the viewport', widths: [320, 390] },
  { route: 'shows-calendar', task: 'Task 2.3 (W5)', why: 'div[data-testid="logbook-year-filter"] (right 408) and the kind div.segmented-filter run past the viewport', widths: [320, 390] },
  { route: 'shows-stats', task: 'Task 2.3 (W6)', why: 'div[data-testid="logbook-year-filter"] (right 408) and the kind div.segmented-filter run past the viewport', widths: [320, 390] },
  { route: 'shows-import', task: 'Task 2.3 (W7)', why: 'div[data-testid="logbook-year-filter"] (right 408) and the kind div.segmented-filter run past the viewport', widths: [320, 390] },

  // Task 2.4
  {
    route: 'long-concert-detail',
    task: 'Task 2.4 (W8)',
    why: 'text of h1.display-title in [data-testid="show-tabs-header"]: the unbroken headliner token spills out (right 1326 to 1348)',
    widths: [320, 390, 599, 600, 744, 820, 899, 900, 1024, 1180, 1199, 1200],
  },

  // Task 2.10
  { route: 'signin', task: 'Task 2.10 (W23)', why: 'section.signin__panel is 435 wide', widths: [320, 390] },
  { route: 'signin', task: 'Task 2.10 (W23)', why: 'old sign-in hero italic em.gradient-emphasis overhangs 2px on Linux fonts (CI only)', widths: [1180, 1199, 1200], os: 'linux' },
];

export const OVERFLOW_SWEEP_FIXMES: FixmeEntry[] = [
  // Task 2.3
  { route: 'shows-upcoming', task: 'Task 2.3 (W4)', why: 'kind div.segmented-filter runs past the viewport at 390 (right 394)' },
  { route: 'shows-past', task: 'Task 2.3 (W4)', why: 'div[data-testid="logbook-year-filter"] runs past the viewport at 390 (right 408)' },
  { route: 'shows-calendar', task: 'Task 2.3 (W5)', why: 'div[data-testid="logbook-year-filter"] runs past the viewport at 390 (right 408)' },
  { route: 'shows-stats', task: 'Task 2.3 (W6)', why: 'div[data-testid="logbook-year-filter"] runs past the viewport at 390 (right 408)' },
  { route: 'shows-import', task: 'Task 2.3 (W7)', why: 'div[data-testid="logbook-year-filter"] runs past the viewport at 390 (right 408)' },

  // Task 2.4
  { route: 'long-concert-detail', task: 'Task 2.4 (W8)', why: 'text of h1.display-title in [data-testid="show-tabs-header"]: the unbroken headliner token spills out' },

  // Task 2.9
  { route: 'shows-upcoming', task: 'Task 2.9 (W20)', why: 'div[data-testid="context-menu"] opened at 1440 keeps its spot and runs past the viewport at 820 (right 891)' },
  { route: 'shows-past', task: 'Task 2.9 (W20)', why: 'div[data-testid="context-menu"] opened at 1440 keeps its spot and runs past the viewport at 820 (right 891)' },

  // Task 2.10
  { route: 'signin', task: 'Task 2.10 (W23)', why: 'section.signin__panel is 435 wide at 390' },
];

export const PINNED_FIXMES: FixmeEntry[] = [
  // Task 2.5
  { route: 'add', task: 'Task 2.5 (W13)', why: 'aside.add-assist is sticky, 101px of 390 (plus the 2px progress bar)', widths: [844] },
];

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
