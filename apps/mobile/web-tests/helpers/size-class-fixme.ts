// (route, viewport) pairs whose content-column check fails in the size-class
// audit (size-classes.spec.ts) until their Phase 4 screen lands. Each Phase 4
// task deletes its own entries; the count goes to zero by the end of Phase 4.
// Never add an entry for a pair that passes.
//
// An entry covers the column check and nothing else. Overflow and the tab
// shell are asserted on every pair, listed or not, and must pass. For a
// listed pair the column assertion runs as an expected failure
// (`test.fail`): while the screen is unconverted the pair reports as
// expected-to-fail, and once the column holds Playwright fails the pair with
// "expected to fail, but passed", which is the signal to delete the entry.
//
// As of Task 3.4 every entry is the same failure: the screen has no
// ContentColumn yet, so a capped route has no column on medium and tablet.
// Converting a screen means wrapping its main column in
// `<ContentColumn kind=...>` (components/design-system/ContentColumn.tsx,
// whose default testID `content-column` the check looks for), then deleting
// the entry. ContentColumn applies no cap on phone, and that must stay true
// for every kind. `narrow` routes (sign-in, first run, offline, over quota)
// need a 480 cap on medium and tablet only, so a bare
// `style={{ maxWidth: 480 }}` is wrong: it would cap the phone column too.
// Pass the cap through only off phone, e.g.
// `style={breakpoint === 'phone' ? undefined : { maxWidth: 480 }}` with
// `breakpoint` from `useLayout()`, or give ContentColumn a `narrow` kind that
// `contentMaxWidth` resolves to 480 off phone and undefined on phone. On a
// split layout (Shows, Discover, show detail in the tablet pane) the primary
// column is the one to wrap. Phone pairs pass today and have no entries.
//
// Rows are grouped by task, one contiguous block each, with the reason
// inlined: a task deletes its own block and nothing else. To find a task's
// work: `grep 'Task 4.3' web-tests/helpers/size-class-fixme.ts`, or run just
// its tests with `pnpm web:test size-classes --grep 'Task 4.3'`.

import { SIZE_CLASS_VIEWPORTS, sizeClassFor, viewportKey } from './viewports';

export interface FixmeEntry {
  /** SIZE_CLASS_ROUTES name. */
  route: string;
  /** Phase 4 task and screen that remove the entry, e.g. 'Task 4.3 (M5)'. */
  task: string;
  /** Why the column check fails, for the record. */
  why: string;
  /** Viewports that fail, as `WIDTHxHEIGHT`; omit for all. */
  viewports?: readonly string[];
}

/** Every medium and tablet viewport: where the column check applies. */
export const MEDIUM_AND_TABLET: readonly string[] = SIZE_CLASS_VIEWPORTS.filter(
  (v) => sizeClassFor(v.width) !== 'phone',
).map(viewportKey);

export const SIZE_CLASS_FIXMES: FixmeEntry[] = [
  // Task 4.2
  { route: 'shows', task: 'Task 4.2 (M3)', why: 'no content-column on a list-capped (720) route', viewports: MEDIUM_AND_TABLET },
  { route: 'shows-calendar', task: 'Task 4.2 (M4)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'shows-stats', task: 'Task 4.2 (M4)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },

  // Task 4.3
  { route: 'show-detail', task: 'Task 4.3 (M5)', why: 'no content-column on a list-capped (720) route', viewports: MEDIUM_AND_TABLET },
  { route: 'show-detail-setlist', task: 'Task 4.3 (M5)', why: 'no content-column on a list-capped (720) route', viewports: MEDIUM_AND_TABLET },
  { route: 'show-detail-media', task: 'Task 4.3 (M5)', why: 'no content-column on a list-capped (720) route', viewports: MEDIUM_AND_TABLET },
  { route: 'show-detail-notes', task: 'Task 4.3 (M5)', why: 'no content-column on a list-capped (720) route', viewports: MEDIUM_AND_TABLET },
  { route: 'show-edit', task: 'Task 4.3 (M6)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'setlist-editor', task: 'Task 4.3 (M7)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'media-upload', task: 'Task 4.3 (M8)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'media-tag', task: 'Task 4.3 (M8)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },

  // Task 4.4
  { route: 'discover', task: 'Task 4.4 (M9)', why: 'no content-column on a list-capped (720) route', viewports: MEDIUM_AND_TABLET },

  // Task 4.6
  { route: 'add', task: 'Task 4.6 (M11)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'add-form', task: 'Task 4.6 (M11)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'festival-poster', task: 'Task 4.6 (M12)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },

  // Task 4.7
  { route: 'me', task: 'Task 4.7 (M13)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'regions', task: 'Task 4.7 (M14)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'integration-gmail', task: 'Task 4.7 (M15)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'integration-spotify', task: 'Task 4.7 (M15)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },
  { route: 'integration-detail', task: 'Task 4.7 (M15)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },

  // Task 4.8
  { route: 'search', task: 'Task 4.8 (M17)', why: 'no content-column on a form-capped (640) route', viewports: MEDIUM_AND_TABLET },

  // Task 4.9
  { route: 'signin', task: 'Task 4.9 (M18)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'first-run-welcome', task: 'Task 4.9 (M18)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'first-run-location', task: 'Task 4.9 (M18)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'first-run-notifications', task: 'Task 4.9 (M18)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'first-run-region', task: 'Task 4.9 (M18)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'first-run-gmail', task: 'Task 4.9 (M18)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'offline', task: 'Task 4.9 (M19)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
  { route: 'over-quota', task: 'Task 4.9 (M19)', why: 'no content-column on a narrow-capped (480) route', viewports: MEDIUM_AND_TABLET },
];

/** The fixme reason for a (route, viewport) pair, or null when it must pass. */
/**
 * Whole cases (not a route's column check) that fail until their Phase 4
 * task lands, run as expected failures (`test.fail`) like the entries above.
 * Same rules: the owning task deletes its entry, and the list is empty by the
 * end of Phase 4.
 */
export interface KnownCaseFailure {
  /** The case name in size-classes.spec.ts. */
  case: string;
  task: string;
  why: string;
}

export const KNOWN_CASE_FAILURES: KnownCaseFailure[] = [
  {
    case: 'rotation-show-action-sheet',
    task: 'Task 4.2 (M3)',
    why:
      'crossing medium to tablet swaps ShowsScreen from <ShowsListPane/> to ' +
      '<SplitViewLayout list={<ShowsListPane/>}/> (app/(tabs)/shows.tsx), which remounts ' +
      'the list and drops its actionSheetFor state, so the open sheet closes',
  },
];

/** The expected-failure reason for a whole case, or null when it must pass. */
export function knownCaseFailure(name: string): string | null {
  const hit = KNOWN_CASE_FAILURES.find((e) => e.case === name);
  return hit ? `${hit.task}: ${hit.why}` : null;
}

/** The expected-failure reason for a pair's column check, or null when it must pass. */
export function sizeClassFixme(route: string, viewport: string): string | null {
  const hit = SIZE_CLASS_FIXMES.find(
    (e) => e.route === route && (!e.viewports || e.viewports.includes(viewport)),
  );
  return hit ? `${hit.task} rebuilds ${route}: ${hit.why}` : null;
}
