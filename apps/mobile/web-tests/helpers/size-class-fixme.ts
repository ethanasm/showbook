// (route, viewport) pairs that fail the size-class audit
// (size-classes.spec.ts) until their Phase 4 screen lands. Each Phase 4 task
// deletes its own entries; the count goes to zero by the end of Phase 4.
// Never add an entry for a pair that passes.
//
// As of Task 3.4 every entry is the same assertion: the screen has no
// ContentColumn yet, so a capped route fails the column check on medium and
// tablet. Converting a screen means wrapping its main column in
// `<ContentColumn kind=...>` (components/design-system/ContentColumn.tsx,
// whose default testID `content-column` the check looks for), then deleting
// the entry. `narrow` routes (sign-in, first run, offline, over quota) take
// `kind="form"` with `style={{ maxWidth: 480 }}`. On a split layout (Shows,
// Discover, show detail in the tablet pane) the primary column is the one to
// wrap. Phone pairs pass today and have no entries: the overflow and shell
// checks hold on every route at every size.
//
// Rows are grouped by task, one contiguous block each, with the reason
// inlined: a task deletes its own block and nothing else. To find a task's
// work: `grep 'Task 4.3' web-tests/helpers/size-class-fixme.ts`, or run just
// its tests with `pnpm web:test size-classes --grep 'Task 4.3'`.

import { SIZE_CLASS_VIEWPORTS, sizeClassFor, viewportKey } from './viewports';

export interface FixmeEntry {
  /** SIZE_CLASS_ROUTES name, or a long-content / rotation case name. */
  route: string;
  /** Phase 4 task and screen that remove the entry, e.g. 'Task 4.3 (M5)'. */
  task: string;
  /** The failing assertion, for the record. */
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
export function sizeClassFixme(route: string, viewport: string): string | null {
  const hit = SIZE_CLASS_FIXMES.find(
    (e) => e.route === route && (!e.viewports || e.viewports.includes(viewport)),
  );
  return hit ? `${hit.task} rebuilds ${route}: ${hit.why}` : null;
}
