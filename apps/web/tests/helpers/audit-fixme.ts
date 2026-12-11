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

function lookup(list: FixmeEntry[], route: string, width?: number): string | null {
  const hit = list.find(
    (e) => e.route === route && (!e.widths || width === undefined || e.widths.includes(width)),
  );
  return hit ? `${hit.task} rebuilds ${route}: ${hit.why}` : null;
}

export const AUDIT_FIXME = {
  audit: (route: string, width: number) => lookup(AUDIT_FIXMES, route, width),
  sweep: (route: string) => lookup(SWEEP_FIXMES, route),
  sticky: (route: string) => lookup(STICKY_FIXMES, route),
};
