import { test, expect, type Page } from '@playwright/test';
import { FORM_SHEET_WIDTH } from '../lib/responsive';
import { overflowFailures } from './helpers/overflow';
import {
  columnFailures,
  openRoute,
  shellFailures,
  SIZE_CLASS_ROUTES,
  taskLabel,
  type SizeClassRoute,
} from './helpers/size-class';
import { SIZE_CLASS_FIXMES, sizeClassFixme } from './helpers/size-class-fixme';
import {
  FESTIVAL_NAME,
  LONG_CONCERT,
  LONG_FESTIVAL,
  LONG_IDS,
  NO_CITY_VENUE_NAME,
  longContentStubs,
} from './helpers/long-content';
import {
  IPAD_11_LANDSCAPE,
  IPAD_11_PORTRAIT,
  SIZE_CLASS_VIEWPORTS,
  viewportKey,
} from './helpers/viewports';

// Size-class audit (plan Task 3.4). Every screen M2 to M19 at the ten iPhone
// and iPad sizes in helpers/viewports.ts. Per (route, viewport):
//   - no horizontal overflow (helpers/overflow.ts);
//   - the tab shell for the class: bottom tabs on phone and medium (cells
//     inside the centred 560 cap on medium), the left rail on tablet;
//   - on medium and tablet, a capped route's content-column is no wider
//     than its cap (640 form, 720 list, 480 narrow).
// Plus a rotation case (a sheet open across 820x1180 -> 1180x820) and a
// long-content case (the web Task 1.5 records) at 320 and 390.
//
// Pairs that fail until their Phase 4 screen lands are listed in
// helpers/size-class-fixme.ts. Every title carries its task, so a Phase 4
// session runs its own work with `--grep 'Task 4.3'`.

const fixmeFor = (name: string, key: string) => {
  const reason = sizeClassFixme(name, key);
  test.fixme(reason !== null, reason ?? '');
};

test.describe('size classes', () => {
  for (const route of SIZE_CLASS_ROUTES) {
    test.describe(`${route.name} ${taskLabel(route)}`, () => {
      for (const viewport of SIZE_CLASS_VIEWPORTS) {
        const key = viewportKey(viewport);
        test(key, async ({ page }) => {
          test.skip(route.skip !== undefined, route.skip ?? '');
          fixmeFor(route.name, key);
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await openRoute(page, route);
          const failures = [
            ...(await overflowFailures(page)).map((f) => `overflow: ${f}`),
            ...(await shellFailures(page, route, viewport)).map((f) => `shell: ${f}`),
            ...(await columnFailures(page, route, viewport)).map((f) => `column: ${f}`),
          ];
          expect(failures, `${route.name} at ${key} (${viewport.device})`).toEqual([]);
        });
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Rotation: a sheet open on an 11 inch iPad in portrait stays up, centred
// and 540 wide when the window turns to landscape (no reload).
// ---------------------------------------------------------------------------

type Box = { x: number; y: number; width: number; height: number };

/** Poll until the box passes `check`, and return it. */
async function settledBox(page: Page, testId: string, check: (box: Box) => boolean): Promise<Box> {
  let last: Box | null = null;
  await expect
    .poll(
      async () => {
        last = await page.getByTestId(testId).boundingBox();
        return last !== null && check(last);
      },
      { timeout: 5_000 },
    )
    .toBe(true);
  return last!;
}

const centredFormSheet = (w: number, h: number) => (b: Box) =>
  Math.abs(b.width - FORM_SHEET_WIDTH) < 2 &&
  Math.abs(b.x + b.width / 2 - w / 2) < 2 &&
  Math.abs(b.y + b.height / 2 - h / 2) < 2;

const ROTATION = { name: 'rotation-show-action-sheet', task: '4.2', screen: 'M3' } as const;

test(`rotation: show action sheet 820x1180 -> 1180x820 ${taskLabel(ROTATION)}`, async ({ page }) => {
  fixmeFor(ROTATION.name, viewportKey(IPAD_11_LANDSCAPE));
  await page.setViewportSize(IPAD_11_PORTRAIT);
  const shows = SIZE_CLASS_ROUTES.find((r) => r.name === 'shows')!;
  await openRoute(page, shows);
  await page.getByRole('button', { name: 'More actions for The Midnight' }).click();
  const panel = page.getByTestId('sheet-panel');
  await expect(panel).toBeVisible({ timeout: 5_000 });
  await settledBox(page, 'sheet-panel', centredFormSheet(IPAD_11_PORTRAIT.width, IPAD_11_PORTRAIT.height));

  await page.setViewportSize(IPAD_11_LANDSCAPE);
  await expect(panel, 'the sheet survives the rotation').toBeVisible();
  await settledBox(page, 'sheet-panel', centredFormSheet(IPAD_11_LANDSCAPE.width, IPAD_11_LANDSCAPE.height));
});

// ---------------------------------------------------------------------------
// Long content: the web Task 1.5 records (helpers/long-content.ts) at the
// two phone widths, where they are most likely to overflow.
// ---------------------------------------------------------------------------

interface LongCase extends Pick<SizeClassRoute, 'path' | 'stubs' | 'ready' | 'after' | 'task' | 'screen'> {
  name: string;
}

const showTab = (key: 'setlist') => async (page: Page) => {
  await page.getByTestId(`show-tab-${key}`).first().click();
  await page.waitForTimeout(300);
};

const LONG_CONTENT_CASES: LongCase[] = [
  {
    name: 'long-shows',
    path: '/shows',
    screen: 'M3',
    task: '4.2',
    stubs: longContentStubs(null),
    ready: (page) => page.getByText(FESTIVAL_NAME).first(),
  },
  {
    name: 'long-concert-overview',
    path: `/show/${LONG_IDS.concert}`,
    screen: 'M5',
    task: '4.3',
    stubs: longContentStubs(LONG_CONCERT),
    ready: (page) => page.getByTestId('show-tab-overview').first(),
  },
  {
    name: 'long-concert-setlist',
    path: `/show/${LONG_IDS.concert}`,
    screen: 'M5',
    task: '4.3',
    stubs: longContentStubs(LONG_CONCERT),
    ready: (page) => page.getByTestId('show-tab-setlist').first(),
    after: showTab('setlist'),
  },
  {
    name: 'long-festival-detail',
    path: `/show/${LONG_IDS.festival}`,
    screen: 'M5',
    task: '4.3',
    stubs: longContentStubs(LONG_FESTIVAL),
    ready: (page) => page.getByTestId('show-tab-overview').first(),
  },
  {
    name: 'long-venue-detail',
    path: `/venues/${LONG_IDS.venue}`,
    screen: 'M16',
    task: '4.8',
    stubs: longContentStubs(null),
    ready: (page) => page.getByText(NO_CITY_VENUE_NAME).first(),
  },
];

const LONG_VIEWPORTS = SIZE_CLASS_VIEWPORTS.filter((v) => v.width === 320 || v.width === 390);

test.describe('long content', () => {
  for (const c of LONG_CONTENT_CASES) {
    for (const viewport of LONG_VIEWPORTS) {
      const key = viewportKey(viewport);
      test(`${c.name} ${key} ${taskLabel(c)}`, async ({ page }) => {
        fixmeFor(c.name, key);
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
    await page.evaluate(() => {
      document.getElementById('neg-wide')!.parentElement!.remove();
      const host = document.querySelector('[data-testid="show-card-row-0"]')!.parentElement!;
      const box = document.createElement('div');
      box.setAttribute('data-testid', 'negative-control-text');
      box.style.cssText = 'width:120px;white-space:nowrap';
      box.textContent = 'Hyperextendedunbrokenbandnamewithnospacesorhyphensanywhereatall';
      host.appendChild(box);
    });
    const textFailures = await overflowFailures(page);
    test.info().annotations.push({ type: 'detector (unbroken text)', description: textFailures.join('; ') });
    expect(textFailures.join('\n')).toContain('text of div[data-testid="negative-control-text"]');
  });

  test('the route list accounts for every screen M2 to M19', () => {
    const screens = new Set(SIZE_CLASS_ROUTES.map((r) => r.screen));
    const expected = Array.from({ length: 18 }, (_, i) => `M${i + 2}`);
    expect(expected.filter((m) => !screens.has(m))).toEqual([]);
  });

  test('every fixme names a known case, its own task and a real viewport', () => {
    const known = new Map<string, string>([
      ...SIZE_CLASS_ROUTES.map((r) => [r.name, taskLabel(r)] as const),
      ...LONG_CONTENT_CASES.map((c) => [c.name, taskLabel(c)] as const),
      [ROTATION.name, taskLabel(ROTATION)] as const,
    ]);
    const keys = new Set(SIZE_CLASS_VIEWPORTS.map(viewportKey));
    const problems: string[] = [];
    for (const e of SIZE_CLASS_FIXMES) {
      const task = known.get(e.route);
      if (!task) problems.push(`${e.route}: unknown route`);
      else if (task !== e.task) problems.push(`${e.route}: task ${e.task}, route says ${task}`);
      for (const v of e.viewports ?? []) if (!keys.has(v)) problems.push(`${e.route}: unknown viewport ${v}`);
    }
    expect(problems).toEqual([]);
  });
});
