import { test, expect, type Page } from '@playwright/test';
import {
  AUDIT_PROJECT,
  AUDIT_ROUTES,
  AUDIT_WIDTHS,
  expectNoHorizontalOverflow,
  overflowFailures,
  expectShellMatchesClass,
  hideDevIndicator,
  openRoute,
  prepareAudit,
  useVariantSeed,
} from './helpers/audit';
import { settle, type AuditCheck } from './helpers/audit-fixme';

// Parallel mode: the tests spread across workers and CI shards instead of
// the whole file landing in one shard (it ran past the job timeout). Each
// route's describe opts back into default mode, so a route's tests stay
// together in one worker and run its hooks once. That is safe here:
// prepareAudit seeds and caches the worker's own e2e-w<N> user per spec
// file, and the noFollows variant reseeds and restores around its own
// route's tests.
test.describe.configure({ mode: 'parallel' });

// Live-resize sweep: open each route at 1440, open the first row menu or
// modal if the page has one, then walk setViewportSize down through
// AUDIT_WIDTHS and back up without reloading. After each step:
//   - no horizontal overflow
//   - the shell matches the width class
//   - focus is inside the open surface, or the surface is gone and focus
//     went back to the page rather than to <body>

const DOWN = [...AUDIT_WIDTHS].filter((w) => w <= 1440).sort((a, b) => b - a);
const UP = [...AUDIT_WIDTHS].sort((a, b) => a - b);
const HEIGHT = 900;

/** Open the first row menu (right-click) or More-actions sheet, if the page has one. */
async function openFirstSurface(page: Page): Promise<boolean> {
  const row = page.locator('.show-row').first();
  if ((await row.count()) > 0 && (await row.isVisible())) {
    // A page-level overlay (the import modal) intercepts the click: nothing to open.
    const clicked = await row.click({ button: 'right', timeout: 2000 }).then(() => true, () => false);
    if (!clicked) return false;
    return page.getByRole('menu').or(page.getByRole('dialog')).first().isVisible();
  }
  const more = page.getByRole('button', { name: /^More actions for/ }).first();
  if ((await more.count()) > 0 && (await more.isVisible())) {
    const clicked = await more.click({ timeout: 2000 }).then(() => true, () => false);
    if (!clicked) return false;
    return page.getByRole('dialog').first().isVisible();
  }
  return false;
}

// Surfaces that take focus when they open. A row's hover popover
// (.dbk-pop--hover without --now) is left out: it is passive by design,
// shown for whichever row is under the pointer and never focused. A resize
// closes the right-click menu on purpose (its fixed spot was clamped to the
// old viewport), and the pointer still resting on a row then raises that
// row's hover popover once the 300ms intent delay passes. A slow runner
// gets past the delay between steps, a fast one does not.
const FOCUS_SURFACES = '[role="menu"]:not(.dbk-pop--hover), .dbk-pop--hover.dbk-pop--now, [role="dialog"]';

async function expectFocusInsideSurfaceOrGone(page: Page, opened: boolean) {
  const surface = page.locator(FOCUS_SURFACES).first();
  if ((await surface.count()) === 0 || !(await surface.isVisible())) {
    // Closed: the surface handed focus back instead of dropping it to <body>.
    if (opened) {
      const dropped = await page.evaluate(() => !document.activeElement || document.activeElement === document.body);
      expect(dropped, 'focus is not dropped to <body> when the surface closes').toBe(false);
    }
    return;
  }
  const inside = await surface.evaluate((el) => el.contains(document.activeElement));
  expect(inside, 'focus is inside the open surface').toBe(true);
}

// The noFollows variant reseeds the worker's user, which changes every show
// id; setup.ids goes stale after it, so a route listed after it would run
// on dead ids.
test('the noFollows variant route is last', () => {
  test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
  const variants = AUDIT_ROUTES.filter((r) => r.noFollows).map((r) => r.name);
  expect(variants).toEqual([AUDIT_ROUTES[AUDIT_ROUTES.length - 1]!.name]);
});

/** Fail on what the fixme table does not excuse, and on stale rows. */
function expectSettled(check: AuditCheck, route: string, failures: string[], width?: number) {
  const settled = settle(check, route, failures, { width });
  if (settled.excusedBy && failures.length > 0) {
    test.info().annotations.push({
      type: 'fixme',
      description: `${check} excused: ${settled.excusedBy.task} (${settled.excusedBy.why})`,
    });
  }
  expect(settled.report).toEqual([]);
}

test.describe('resize sweep', () => {
  let setup: Awaited<ReturnType<typeof prepareAudit>>;
  test.beforeAll(async ({ browser }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    setup = await prepareAudit(browser);
  });

  for (const route of AUDIT_ROUTES) {
    test.describe(route.name, () => {
      // One shard and worker per route: small groups keep the shards even.
      test.describe.configure({ mode: 'default' });
      useVariantSeed(route);
    test(`sweep ${route.name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: HEIGHT });
      await openRoute(page, route, setup.ids, setup.cookies);
      await hideDevIndicator(page);
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      const opened = await openFirstSurface(page);
      // The Shows list always has rows, so its menu must open.
      if (route.name === 'shows-upcoming' || route.name === 'shows-past') expect(opened, 'row menu opened').toBe(true);

      // Overflow is collected over the whole sweep and settled against the
      // fixme table at the end; the shell and focus checks are never excused.
      const overflow: string[] = [];
      for (const width of [...DOWN, ...UP]) {
        await page.setViewportSize({ width, height: HEIGHT });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        overflow.push(...(await overflowFailures(page)).map((f) => `${width}: ${f}`));
        if (route.shell) await expectShellMatchesClass(page, width);
        await expectFocusInsideSurfaceOrGone(page, opened);
      }
      expectSettled('sweep', route.name, overflow);
    });
    });
  }
});

// Short windows (phone landscape, plan §3): the chrome that stays on screen
// after scrolling to the end, added up, may take at most a quarter of the
// height. Pinned means fixed or sticky and still in view, or the top bar or
// bottom bar still at the same spot after the page scrolled under it (the
// 100dvh shell pins the top bar without any position rule).
const SHORT_VIEWPORTS = [
  { width: 720, height: 450 },
  { width: 844, height: 390 },
] as const;

async function pinnedChrome(page: Page): Promise<{ total: number; parts: string[] }> {
  const before = await page.evaluate(() =>
    Array.from(document.querySelectorAll('header.topbar, [data-testid="bottom-bar"]')).map(
      (el) => el.getBoundingClientRect().top,
    ),
  );
  const scrolled = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    for (const main of Array.from(document.querySelectorAll('main'))) main.scrollTop = main.scrollHeight;
    const mainMoved = Array.from(document.querySelectorAll('main')).some((m) => m.scrollTop > 0);
    return window.scrollY > 0 || mainMoved;
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.evaluate(
    ({ before, scrolled }) => {
      const ih = window.innerHeight;
      const iw = window.innerWidth;
      const spans: [number, number][] = [];
      const parts: string[] = [];
      const add = (el: Element, why: string) => {
        const r = el.getBoundingClientRect();
        const top = Math.max(0, r.top);
        const bottom = Math.min(ih, r.bottom);
        if (bottom <= top) return;
        spans.push([top, bottom]);
        parts.push(`${el.tagName.toLowerCase()}.${Array.from(el.classList).slice(0, 2).join('.')} ${why} ${Math.round(bottom - top)}px`);
      };
      const shell = Array.from(document.querySelectorAll('header.topbar, [data-testid="bottom-bar"]'));
      shell.forEach((el, i) => {
        if (!el.checkVisibility()) return;
        const pos = getComputedStyle(el).position;
        if (pos === 'fixed' || pos === 'sticky') return; // counted below
        if (scrolled && el.getBoundingClientRect().top === before[i]) add(el, 'pinned by layout');
      });
      for (const el of Array.from(document.body.querySelectorAll('*'))) {
        const pos = getComputedStyle(el).position;
        if (pos !== 'sticky' && pos !== 'fixed') continue;
        if (!el.checkVisibility()) continue;
        const r = el.getBoundingClientRect();
        // A bar spans the width; skip small floating controls.
        if (r.width < iw * 0.5) continue;
        // A full-height fixed layer is a modal backdrop, not a bar.
        if (r.height >= ih * 0.9) continue;
        add(el, pos);
      }
      // Union of the vertical spans, so nested bars are not counted twice.
      spans.sort((a, b) => a[0] - b[0]);
      let total = 0;
      let end = -1;
      for (const [top, bottom] of spans) {
        if (top >= end) {
          total += bottom - top;
          end = bottom;
        } else if (bottom > end) {
          total += bottom - end;
          end = bottom;
        }
      }
      return { total: Math.round(total), parts };
    },
    { before, scrolled },
  );
}

for (const vp of SHORT_VIEWPORTS) {
  test.describe(`short viewport ${vp.width}x${vp.height}`, () => {
    let setup: Awaited<ReturnType<typeof prepareAudit>>;
    test.beforeAll(async ({ browser }) => {
      test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
      setup = await prepareAudit(browser);
    });

    for (const route of AUDIT_ROUTES) {
      test.describe(route.name, () => {
        test.describe.configure({ mode: 'default' });
        useVariantSeed(route);
        test(`pinned chrome on ${route.name}`, async ({ page }) => {
          await page.setViewportSize(vp);
          await openRoute(page, route, setup.ids, setup.cookies);
          await hideDevIndicator(page);
          await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});

          // Full-height pages keep a definite height in document-scroll mode.
          if (route.name === 'map') {
            const mapHeight = await page.locator('.map-leaflet').evaluate((el) => el.getBoundingClientRect().height);
            expect(mapHeight, 'map container height').toBeGreaterThan(0);
          }

          const pinned = await pinnedChrome(page);
          const failures =
            pinned.total > vp.height / 4
              ? [`pinned chrome ${pinned.total}px of ${vp.height}px: ${pinned.parts.join('; ')}`]
              : [];
          expectSettled('pinned', route.name, failures, vp.width);
        });
      });
    }
  });
}

test.describe('CSS zoom', () => {
  test('zoom 2 at 1280 has no horizontal overflow', async ({ browser, page }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    const setup = await prepareAudit(browser);
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    const home = AUDIT_ROUTES.find((r) => r.name === 'home')!;
    await openRoute(page, home, setup.ids, setup.cookies);
    await hideDevIndicator(page);
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expectNoHorizontalOverflow(page);
  });
});

// Negative controls: the detector must be able to fail, wherever the
// overflow is. html and body are overflow-x: hidden and main is
// overflow-x: clip, so a detector reading only a scroll width misses some
// of these.
// Probe styles live outside any call so the media-query scan
// (lib/__tests__/media-queries.test.ts) does not read them as breakpoints.
const WIDE_PROBE = 'width:1500px;height:10px';
// Fits at 1280, overflows at zoom 2.
const ZOOM_PROBE = 'width:900px;height:10px';

test.describe('overflow detector', () => {
  test.describe.configure({ mode: 'default' });
  let setup: Awaited<ReturnType<typeof prepareAudit>>;
  test.beforeAll(async ({ browser }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    setup = await prepareAudit(browser);
  });

  async function openHome(page: Page, width: number) {
    await page.setViewportSize({ width, height: HEIGHT });
    const home = AUDIT_ROUTES.find((r) => r.name === 'home')!;
    await openRoute(page, home, setup.ids, setup.cookies);
    await hideDevIndicator(page);
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    expect(await overflowFailures(page), 'home is clean before the probe').toEqual([]);
  }

  async function probe(page: Page, parent: 'body' | 'main', css: string, zoom?: string) {
    await page.evaluate(
      ({ parent, css, zoom }) => {
        const el = document.createElement('div');
        el.dataset.testid = 'overflow-probe';
        el.style.cssText = css;
        document.querySelector(parent)!.appendChild(el);
        if (zoom) document.documentElement.style.zoom = zoom;
      },
      { parent, css, zoom },
    );
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  for (const width of [390, 1280]) {
    test(`sees a wide element in main at ${width}`, async ({ page }) => {
      await openHome(page, width);
      await probe(page, 'main', WIDE_PROBE);
      const failures = await overflowFailures(page);
      expect(failures.join('\n')).toContain('<main> scrollWidth');
      expect(failures.join('\n')).toContain('[data-testid="overflow-probe"]');
    });
  }

  test('sees a wide element in body', async ({ page }) => {
    await openHome(page, 1280);
    await probe(page, 'body', WIDE_PROBE);
    const failures = await overflowFailures(page);
    expect(failures.join('\n')).toContain('page scrollWidth');
    expect(failures.join('\n')).toContain('[data-testid="overflow-probe"]');
  });

  test('sees content an overflow: hidden box clips', async ({ page }) => {
    await openHome(page, 390);
    await probe(page, 'main', 'overflow:hidden;height:10px');
    await page.evaluate(() => {
      const inner = document.createElement('div');
      inner.dataset.testid = 'clipped-probe';
      inner.style.cssText = 'margin-left:200px;width:400px;height:10px';
      document.querySelector('[data-testid="overflow-probe"]')!.appendChild(inner);
    });
    expect((await overflowFailures(page)).join('\n')).toContain('[data-testid="clipped-probe"]');
  });

  test('sees an unbroken word that spills out of its box', async ({ page }) => {
    await openHome(page, 390);
    await probe(page, 'main', 'max-inline-size:100px');
    await page.evaluate(() => {
      document.querySelector('[data-testid="overflow-probe"]')!.textContent = 'W'.repeat(80);
    });
    expect((await overflowFailures(page)).join('\n')).toContain('text of div[data-testid="overflow-probe"]');
  });

  test('passes a line truncated with text-overflow: ellipsis', async ({ page }) => {
    await openHome(page, 390);
    await probe(page, 'main', 'max-inline-size:100px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis');
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="overflow-probe"]')!;
      for (let i = 0; i < 40; i++) el.appendChild(document.createElement('span')).textContent = `Support act ${i}, `;
    });
    expect(await overflowFailures(page)).toEqual([]);
  });

  test('sees a wide block inside an ellipsis line', async ({ page }) => {
    await openHome(page, 390);
    await probe(page, 'main', 'max-inline-size:100px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis');
    await page.evaluate(() => {
      const block = document.createElement('div');
      block.dataset.testid = 'block-probe';
      block.style.cssText = 'display:inline-block;margin-left:300px;inline-size:200px;block-size:10px';
      document.querySelector('[data-testid="overflow-probe"]')!.appendChild(block);
    });
    expect((await overflowFailures(page)).join('\n')).toContain('[data-testid="block-probe"]');
  });

  // overflow-y: auto makes overflow-x compute to auto too; a box that only
  // scrolls vertically must not pass as a horizontal scroller.
  test('sees a wide child inside an overflow-y: auto box', async ({ page }) => {
    await openHome(page, 390);
    await probe(page, 'main', 'overflow-y:auto;max-block-size:60px');
    await page.evaluate(() => {
      const inner = document.createElement('div');
      inner.dataset.testid = 'vscroll-child';
      inner.style.cssText = 'inline-size:1500px;block-size:200px';
      document.querySelector('[data-testid="overflow-probe"]')!.appendChild(inner);
    });
    expect((await overflowFailures(page)).join('\n')).toContain('[data-testid="vscroll-child"]');
  });

  // The primitive gallery hosts a real Modal. 1280, because the gallery
  // itself is wider than a phone.
  test('sees a wide child inside an open Modal', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await page.context().addCookies(setup.cookies);
    await page.goto('/dev/components', { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await hideDevIndicator(page);
    await page.getByRole('button', { name: 'Open modal', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible' });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 250))); // sheet slide-in
    expect(await overflowFailures(page), 'the open modal is clean').toEqual([]);
    await dialog.evaluate((el) => {
      const inner = document.createElement('div');
      inner.dataset.testid = 'modal-child';
      inner.style.cssText = 'inline-size:1500px;block-size:10px';
      el.appendChild(inner);
    });
    expect((await overflowFailures(page)).join('\n')).toContain('[data-testid="modal-child"]');
  });

  test('passes a wide element inside an overflow-x: auto scroller', async ({ page }) => {
    await openHome(page, 390);
    await probe(page, 'main', 'overflow-x:auto;max-width:100%;height:40px');
    await page.evaluate(() => {
      const inner = document.createElement('div');
      inner.style.cssText = 'width:1500px;height:10px';
      document.querySelector('[data-testid="overflow-probe"]')!.appendChild(inner);
    });
    expect(await overflowFailures(page)).toEqual([]);
  });

  for (const parent of ['main', 'body'] as const) {
    test(`sees an element in ${parent} that only overflows when zoomed`, async ({ page }) => {
      await openHome(page, 1280);
      await probe(page, parent, ZOOM_PROBE);
      expect(await overflowFailures(page), 'fits unzoomed').toEqual([]);
      await page.evaluate(() => {
        document.documentElement.style.zoom = '2';
      });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect((await overflowFailures(page)).join('\n')).toContain('[data-testid="overflow-probe"]');
    });
  }
});
