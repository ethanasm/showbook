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

function lookup(list: FixmeEntry[], route: string, width?: number): string | null {
  const hit = list.find(
    (e) => e.route === route && (!e.widths || width === undefined || e.widths.includes(width)),
  );
  return hit ? `${hit.task} rebuilds ${route}: ${hit.why}` : null;
}

export const AUDIT_FIXME = {
  audit: (route: string, width: number) => lookup([...AUDIT_FIXMES, ...OVERFLOW_AUDIT_FIXMES], route, width),
  sweep: (route: string) => lookup([...SWEEP_FIXMES, ...OVERFLOW_SWEEP_FIXMES], route),
  /** `width` is the short viewport's width (720 or 844). */
  sticky: (route: string, width?: number) => lookup([...STICKY_FIXMES, ...PINNED_FIXMES], route, width),
};
