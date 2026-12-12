import { test, expect, type Locator, type Page } from '@playwright/test';
import { overflowFailures } from './helpers/overflow';
import { ROTATION_CASES, runRotationCase } from './helpers/rotation';
import {
  columnFailures,
  openRoute,
  SCREEN_TASK,
  scrollFailures,
  settle,
  shellFailures,
  showTab,
  SIZE_CLASS_ROUTES,
  taskLabel,
  type SizeClassRoute,
} from './helpers/size-class';
import {
  KNOWN_CASE_FAILURES,
  MEDIUM_AND_TABLET,
  SIZE_CLASS_FIXMES,
  sizeClassFixme,
} from './helpers/size-class-fixme';
import {
  FESTIVAL_NAME,
  LONG_CONCERT,
  LONG_FESTIVAL,
  LONG_HEADLINER,
  LONG_IDS,
  NO_CITY_VENUE_NAME,
  UNBROKEN_TOKEN,
  longArtistStubs,
  longContentStubs,
  longListStubs,
} from './helpers/long-content';
import { SIZE_CLASS_VIEWPORTS, viewportKey } from './helpers/viewports';

// Size-class audit (plan Task 3.4). Every screen M2 to M19 at the ten iPhone
// and iPad sizes in helpers/viewports.ts. Per (route, viewport):
//   - no horizontal overflow (helpers/overflow.ts);
//   - the tab shell for the class: bottom tabs on phone and medium (cells
//     inside the centred 560 cap on medium), the left rail on tablet;
//   - on medium and tablet, a capped route's content-column is no wider
//     than its cap (640 form, 720 list, 480 narrow).
// Plus rotation cases (a sheet open across 820x1180 -> 1180x820,
// helpers/rotation.ts), list-scroll cases (each list-capped route's scroller
// scrolls with a long list) and long-content cases (the web Task 1.5
// records) at 320 and 390.
//
// Overflow and shell always run and must pass. Pairs whose column check
// fails until their Phase 4 screen lands are listed in
// helpers/size-class-fixme.ts: for those, the column assertion runs as an
// expected failure (`test.fail`), so the pair turns red ("expected to fail,
// but passed") the moment the screen is converted and its entry must go.
// Every title carries its task, so a Phase 4 session runs its own work with
// `--grep 'Task 4.3'`.

/**
 * Mark the column assertion that follows as an expected failure when the
 * registry lists the pair. Called after the overflow and shell assertions, so
 * a failure in those still fails the test as a plain failure: under
 * `test.fail`, a test that fails passes, so the call must come only once
 * everything that has to pass has passed.
 */
function expectColumnFailureIfListed(name: string, key: string): void {
  const reason = sizeClassFixme(name, key);
  if (reason === null) return;
  test.info().annotations.push({ type: 'expected failure', description: reason });
  test.fail(true, reason);
}

test.describe('size classes', () => {
  for (const route of SIZE_CLASS_ROUTES) {
    test.describe(`${route.name} ${taskLabel(route.screen)}`, () => {
      for (const viewport of SIZE_CLASS_VIEWPORTS) {
        const key = viewportKey(viewport);
        test(key, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await openRoute(page, route);
          const label = `${route.name} at ${key} (${viewport.device})`;
          const layout = [
            ...(await overflowFailures(page)).map((f) => `overflow: ${f}`),
            ...(await shellFailures(page, route, viewport)).map((f) => `shell: ${f}`),
          ];
          expect(layout, label).toEqual([]);
          expectColumnFailureIfListed(route.name, key);
          const column = (await columnFailures(page, route, viewport)).map((f) => `column: ${f}`);
          expect(column, label).toEqual([]);
        });
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Rotation: a sheet open on an 11 inch iPad in portrait stays up, centred
// and 540 wide when the window turns to landscape (no reload). Cases live in
// helpers/rotation.ts; a split or two-column screen adds one line there.
// ---------------------------------------------------------------------------

for (const c of ROTATION_CASES) {
  test(`rotation: ${c.name} 820x1180 -> 1180x820 ${taskLabel(c.screen)}`, async ({ page }) => {
    await runRotationCase(page, c);
  });
}

// ---------------------------------------------------------------------------
// List scroll: with a long list, each list-capped route's scroller can
// scroll. Wrapping a FlatList in a ContentColumn (a View with no flex) makes
// the list grow to its content instead, so it can't; this is where that
// mistake fails (see components/design-system/ContentColumn.tsx). One
// viewport per class, the tablet one the tallest window in the audit.
// ---------------------------------------------------------------------------

/** List-capped routes with a long fixture, and an element inside each one's main scroller. */
const SCROLL_CASES: { route: string; content: (page: Page) => Locator }[] = [
  { route: 'shows', content: (page) => page.getByTestId('show-card-row-0') },
  { route: 'discover', content: (page) => page.getByText('Long Feed Artist 2').first() },
  { route: 'show-detail-setlist', content: (page) => page.getByTestId('actual-setlist-grid') },
];
const SCROLL_VIEWPORTS = SIZE_CLASS_VIEWPORTS.filter((v) =>
  ['390x844', '820x1180', '1024x1366'].includes(viewportKey(v)),
);

test.describe('list scroll', () => {
  for (const { route: name, content } of SCROLL_CASES) {
    const route = SIZE_CLASS_ROUTES.find((r) => r.name === name)!;
    for (const viewport of SCROLL_VIEWPORTS) {
      const key = viewportKey(viewport);
      test(`${name} ${key} ${taskLabel(route.screen)}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await openRoute(page, { ...route, stubs: { ...route.stubs, ...longListStubs() } });
        expect(await scrollFailures(content(page)), `${name} at ${key}`).toEqual([]);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Long content: the web Task 1.5 records (helpers/long-content.ts) at the
// two phone widths, where they are most likely to overflow.
// ---------------------------------------------------------------------------

interface LongCase extends Pick<SizeClassRoute, 'path' | 'stubs' | 'ready' | 'after' | 'screen'> {
  name: string;
}

const LONG_CONTENT_CASES: LongCase[] = [
  {
    name: 'long-shows',
    path: '/shows',
    screen: 'M3',
    stubs: longContentStubs(null),
    ready: (page) => page.getByText(FESTIVAL_NAME).first(),
  },
  {
    name: 'long-concert-overview',
    path: `/show/${LONG_IDS.concert}`,
    screen: 'M5',
    stubs: longContentStubs(LONG_CONCERT),
    ready: (page) => page.getByTestId('show-tab-overview').first(),
  },
  {
    name: 'long-concert-setlist',
    path: `/show/${LONG_IDS.concert}`,
    screen: 'M5',
    stubs: longContentStubs(LONG_CONCERT),
    ready: (page) => page.getByTestId('show-tab-setlist').first(),
    after: showTab('setlist'),
  },
  {
    name: 'long-festival-detail',
    path: `/show/${LONG_IDS.festival}`,
    screen: 'M5',
    stubs: longContentStubs(LONG_FESTIVAL),
    ready: (page) => page.getByTestId('show-tab-overview').first(),
  },
  {
    name: 'long-venue-detail',
    path: `/venues/${LONG_IDS.venue}`,
    screen: 'M16',
    stubs: longContentStubs(null),
    ready: (page) => page.getByText(NO_CITY_VENUE_NAME).first(),
  },
  {
    name: 'long-artist-detail',
    path: `/artists/${LONG_IDS.headliner}`,
    screen: 'M16',
    stubs: longArtistStubs(),
    ready: (page) => page.getByText(LONG_HEADLINER).first(),
  },
];

const LONG_VIEWPORTS = SIZE_CLASS_VIEWPORTS.filter((v) => v.width === 320 || v.width === 390);

test.describe('long content', () => {
  for (const c of LONG_CONTENT_CASES) {
    for (const viewport of LONG_VIEWPORTS) {
      const key = viewportKey(viewport);
      test(`${c.name} ${key} ${taskLabel(c.screen)}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await openRoute(page, c);
        expect(await overflowFailures(page), `${c.name} at ${key}`).toEqual([]);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// The harness itself.
// ---------------------------------------------------------------------------

test.describe('size-class harness', () => {
  test('the overflow detector catches what the page scroll width misses', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openRoute(page, SIZE_CLASS_ROUTES.find((r) => r.name === 'shows')!);
    expect(await overflowFailures(page), 'clean before injection').toEqual([]);

    // 1. A block 200px wider than the window inside the screen's content.
    await page.evaluate(() => {
      const host = document.querySelector('[data-testid="show-card-row-0"]')!.parentElement!;
      const wide = document.createElement('div');
      wide.id = 'neg-wide';
      wide.setAttribute('data-testid', 'negative-control-wide');
      wide.style.cssText = `width:${window.innerWidth + 200}px;height:20px;flex-shrink:0`;
      host.appendChild(wide);
    });
    // The naive check sees nothing: Expo's template sets body { overflow: hidden }.
    const naive = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(naive, 'documentElement.scrollWidth stays at the viewport').toBe(0);
    const wide = await overflowFailures(page);
    test.info().annotations.push({ type: 'detector (wide block)', description: wide.join('; ') });
    expect(wide.join('\n')).toContain('negative-control-wide');

    // 2. The same block inside a horizontal scroller is excused.
    await page.evaluate(() => {
      const wide = document.getElementById('neg-wide')!;
      const rail = document.createElement('div');
      rail.style.cssText = 'overflow-x:auto;overflow-y:hidden;width:100%';
      wide.replaceWith(rail);
      rail.appendChild(wide);
    });
    expect(await overflowFailures(page), 'inside a horizontal scroller').toEqual([]);

    // 3. An unbroken word that spills out of a narrow box is caught as text.
    await page.evaluate((token) => {
      document.getElementById('neg-wide')!.parentElement!.remove();
      const host = document.querySelector('[data-testid="show-card-row-0"]')!.parentElement!;
      const box = document.createElement('div');
      box.setAttribute('data-testid', 'negative-control-text');
      box.style.cssText = 'width:120px;white-space:nowrap';
      box.textContent = token;
      host.appendChild(box);
    }, UNBROKEN_TOKEN);
    const textFailures = await overflowFailures(page);
    test.info().annotations.push({ type: 'detector (unbroken text)', description: textFailures.join('; ') });
    expect(textFailures.join('\n')).toContain('text of div[data-testid="negative-control-text"]');
  });

  test('the list-scroll check fails a list wrapped in a View with no flex', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const shows = SIZE_CLASS_ROUTES.find((r) => r.name === 'shows')!;
    await openRoute(page, { ...shows, stubs: { ...shows.stubs, ...longListStubs() } });
    const row = page.getByTestId('show-card-row-0');
    expect(await scrollFailures(row), 'clean before the wrap').toEqual([]);

    // Re-parent the list's scroller into what a ContentColumn renders: a
    // full-width, centred, capped column with no flex.
    await row.evaluate((el) => {
      let sc: HTMLElement | null = el.parentElement;
      while (sc && !['auto', 'scroll'].includes(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
      const column = document.createElement('div');
      column.setAttribute('data-testid', 'negative-control-column');
      column.style.cssText =
        'display:flex;flex-direction:column;width:100%;max-width:720px;align-self:center';
      sc!.parentElement!.insertBefore(column, sc!);
      column.appendChild(sc!);
    });
    await settle(page);
    const failures = await scrollFailures(row);
    test.info().annotations.push({ type: 'detector (wrapped list)', description: failures.join('; ') });
    expect(failures.join('\n')).toContain("can't scroll");
  });

  test('the route list accounts for every screen M2 to M19, each with its Phase 4 task', () => {
    const expected = Array.from({ length: 18 }, (_, i) => `M${i + 2}`);
    // SCREEN_TASK is the plan §4.2 Task column, and nothing else.
    expect(Object.keys(SCREEN_TASK).sort()).toEqual([...expected].sort());
    const byTask: Record<string, string[]> = {};
    for (const [m, task] of Object.entries(SCREEN_TASK)) (byTask[task] ??= []).push(m);
    expect(byTask).toEqual({
      '4.1': ['M2'],
      '4.2': ['M3', 'M4'],
      '4.3': ['M5', 'M6', 'M7', 'M8'],
      '4.4': ['M9'],
      '4.5': ['M10'],
      '4.6': ['M11', 'M12'],
      '4.7': ['M13', 'M14', 'M15'],
      '4.8': ['M16', 'M17'],
      '4.9': ['M18', 'M19'],
    });
    const screens = new Set<string>(SIZE_CLASS_ROUTES.map((r) => r.screen));
    expect(expected.filter((m) => !screens.has(m))).toEqual([]);
  });

  test('every fixme names a capped route, its own task and a medium or tablet viewport', () => {
    const known = new Map<string, SizeClassRoute>(SIZE_CLASS_ROUTES.map((r) => [r.name, r]));
    const keys = new Set(SIZE_CLASS_VIEWPORTS.map(viewportKey));
    const problems: string[] = [];
    for (const e of SIZE_CLASS_FIXMES) {
      const route = known.get(e.route);
      if (!route) problems.push(`${e.route}: unknown route`);
      else if (taskLabel(route.screen) !== e.task)
        problems.push(`${e.route}: task ${e.task}, route says ${taskLabel(route.screen)}`);
      // Only the column check can be an expected failure, and it only runs
      // on capped routes off phone.
      else if (!route.cap) problems.push(`${e.route}: no cap, so no column check to fail`);
      for (const v of e.viewports ?? MEDIUM_AND_TABLET) {
        if (!keys.has(v)) problems.push(`${e.route}: unknown viewport ${v}`);
        else if (!MEDIUM_AND_TABLET.includes(v)) problems.push(`${e.route}: ${v} is phone, no column check`);
      }
    }
    const cases = new Map<string, string>(ROTATION_CASES.map((c) => [c.name, taskLabel(c.screen)]));
    for (const e of KNOWN_CASE_FAILURES) {
      const task = cases.get(e.case);
      if (!task) problems.push(`${e.case}: unknown case`);
      else if (task !== e.task) problems.push(`${e.case}: task ${e.task}, case says ${task}`);
    }
    expect(problems).toEqual([]);
  });
});
