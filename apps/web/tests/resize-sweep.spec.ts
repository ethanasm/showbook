import { test, expect, type Page } from '@playwright/test';
import {
  AUDIT_PROJECT,
  AUDIT_ROUTES,
  AUDIT_WIDTHS,
  expectNoHorizontalOverflow,
  expectShellMatchesClass,
  hideDevIndicator,
  openRoute,
  prepareAudit,
} from './helpers/audit';
import { AUDIT_FIXME } from './helpers/audit-fixme';

// Live-resize sweep: open each route at 1440, open the first row menu or
// modal if the page has one, then walk setViewportSize down through
// AUDIT_WIDTHS and back up without reloading. After each step:
//   - no horizontal overflow
//   - the shell matches the width class
//   - focus is inside the open surface, or the surface is gone

const DOWN = [...AUDIT_WIDTHS].filter((w) => w <= 1440).sort((a, b) => b - a);
const UP = [...AUDIT_WIDTHS].sort((a, b) => a - b);
const HEIGHT = 900;

/** Open the first row menu (right-click) or More-actions sheet, if the page has one. */
async function openFirstSurface(page: Page): Promise<boolean> {
  const row = page.locator('.show-row').first();
  if ((await row.count()) > 0 && (await row.isVisible())) {
    await row.click({ button: 'right' });
    return page.getByRole('menu').or(page.getByRole('dialog')).first().isVisible();
  }
  const more = page.getByRole('button', { name: /^More actions for/ }).first();
  if ((await more.count()) > 0 && (await more.isVisible())) {
    await more.click();
    return page.getByRole('dialog').first().isVisible();
  }
  return false;
}

async function expectFocusInsideSurfaceOrGone(page: Page) {
  const surface = page.getByRole('menu').or(page.getByRole('dialog')).first();
  if ((await surface.count()) === 0 || !(await surface.isVisible())) return;
  const inside = await surface.evaluate((el) => el.contains(document.activeElement));
  expect(inside, 'focus is inside the open surface').toBe(true);
}

test.describe('resize sweep', () => {
  let setup: Awaited<ReturnType<typeof prepareAudit>>;
  test.beforeAll(async ({ browser }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    setup = await prepareAudit(browser);
  });

  for (const route of AUDIT_ROUTES) {
    test(`sweep ${route.name}`, async ({ page }) => {
      const fixme = AUDIT_FIXME.sweep(route.name);
      test.fixme(fixme !== null, fixme ?? '');

      await page.setViewportSize({ width: 1440, height: HEIGHT });
      await openRoute(page, route, setup.ids, setup.cookies);
      await hideDevIndicator(page);
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      const opened = await openFirstSurface(page);
      // The Shows list always has rows, so its menu must open.
      if (route.name.startsWith('shows-')) expect(opened, 'row menu opened').toBe(true);

      for (const width of [...DOWN, ...UP]) {
        await page.setViewportSize({ width, height: HEIGHT });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await expectNoHorizontalOverflow(page);
        if (route.shell) await expectShellMatchesClass(page, width);
        await expectFocusInsideSurfaceOrGone(page);
      }
    });
  }
});

// Short windows (phone landscape): no sticky or fixed bar may take more than
// a quarter of the height.
test.describe('short viewport 720x450', () => {
  let setup: Awaited<ReturnType<typeof prepareAudit>>;
  test.beforeAll(async ({ browser }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    setup = await prepareAudit(browser);
  });

  for (const route of AUDIT_ROUTES) {
    test(`no tall sticky bar on ${route.name}`, async ({ page }) => {
      const fixme = AUDIT_FIXME.sticky(route.name);
      test.fixme(fixme !== null, fixme ?? '');

      await page.setViewportSize({ width: 720, height: 450 });
      await openRoute(page, route, setup.ids, setup.cookies);
      await hideDevIndicator(page);
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});

      const tall = await page.evaluate(() => {
        const limit = window.innerHeight / 4;
        const out: string[] = [];
        for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
          const pos = getComputedStyle(el).position;
          if (pos !== 'sticky' && pos !== 'fixed') continue;
          if (!el.checkVisibility()) continue;
          const r = el.getBoundingClientRect();
          // A bar spans the width; skip small floating controls.
          if (r.width < window.innerWidth * 0.5) continue;
          if (r.height > limit) {
            out.push(`${el.tagName.toLowerCase()}.${el.className} ${pos} ${Math.round(r.height)}px`);
          }
        }
        return out;
      });
      expect(tall, 'sticky or fixed bars taller than a quarter of the viewport').toEqual([]);
    });
  }
});

test.describe('CSS zoom', () => {
  test('zoom 2 at 1280 has no horizontal overflow', async ({ browser, page }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    const setup = await prepareAudit(browser);
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    const home = AUDIT_ROUTES.find((r) => r.name === 'home')!;
    await openRoute(page, home, setup.ids, setup.cookies);
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expectNoHorizontalOverflow(page);
  });
});
