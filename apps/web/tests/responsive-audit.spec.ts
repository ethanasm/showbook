import { test, expect } from '@playwright/test';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  AUDIT_PROJECT,
  AUDIT_ROUTES,
  AUDIT_WIDTHS,
  auditFailures,
  hideDevIndicator,
  openRoute,
  prepareAudit,
  useVariantSeed,
} from './helpers/audit';
import { AUDIT_FIXME } from './helpers/audit-fixme';

export { AUDIT_ROUTES, AUDIT_WIDTHS };

// Loads every route at every width class edge. Per (route, width):
//   - no horizontal overflow: page, <main>, or any element past the
//     viewport outside an intentional horizontal scroller
//   - <main> has an <h1>
//   - no [data-testid] element with content is clipped to zero width
// and keeps a full-page screenshot under test-results/responsive-audit/.
// Routes that fail until their Phase 2 screen lands are listed in
// helpers/audit-fixme.ts; each Phase 2 task removes its entries.

const HEIGHT = 900;

// The noFollows variant reseeds the worker's user, which changes every show
// id; setup.ids goes stale after it, so a route listed after it would run
// on dead ids.
test('the noFollows variant route is last', () => {
  test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
  const variants = AUDIT_ROUTES.filter((r) => r.noFollows).map((r) => r.name);
  expect(variants).toEqual([AUDIT_ROUTES[AUDIT_ROUTES.length - 1]!.name]);
});

test.describe('responsive audit', () => {
  let setup: Awaited<ReturnType<typeof prepareAudit>>;
  test.beforeAll(async ({ browser }) => {
    test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
    setup = await prepareAudit(browser);
  });

  const tag = process.env.SCREENSHOT_TAG ?? 'audit';
  const outDir = path.join(__dirname, '..', 'test-results', 'responsive-audit', tag);

  for (const route of AUDIT_ROUTES) {
    test.describe(route.name, () => {
      useVariantSeed(route);
      for (const width of AUDIT_WIDTHS) {
        test(`${width}px`, async ({ page }) => {
          const fixme = AUDIT_FIXME.audit(route.name, width);
          test.fixme(fixme !== null, fixme ?? '');

          await page.setViewportSize({ width, height: HEIGHT });
          await openRoute(page, route, setup.ids, setup.cookies);
          await hideDevIndicator(page);
          await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});

          mkdirSync(outDir, { recursive: true });
          await page.screenshot({
            path: path.join(outDir, `${tag}-${width}-${route.name}.png`),
            fullPage: true,
          });

          expect(await auditFailures(page)).toEqual([]);
        });
      }
    });
  }
});
