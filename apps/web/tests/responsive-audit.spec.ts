import { test, expect } from '@playwright/test';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  AUDIT_PROJECT,
  AUDIT_ROUTES,
  AUDIT_WIDTHS,
  auditChecks,
  hideDevIndicator,
  openRoute,
  prepareAudit,
  useVariantSeed,
} from './helpers/audit';
import { settle } from './helpers/audit-fixme';

// Parallel mode: the tests spread across workers and CI shards instead of
// the whole file landing in one shard (it ran past the job timeout). Each
// route's describe opts back into default mode, so a route's tests stay
// together in one worker and run its hooks once. That is safe here:
// prepareAudit seeds and caches the worker's own e2e-w<N> user per spec
// file, and the noFollows variant reseeds and restores around its own
// route's tests.
test.describe.configure({ mode: 'parallel' });

export { AUDIT_ROUTES, AUDIT_WIDTHS };

// Loads every route at every width class edge. Per (route, width):
//   - no horizontal overflow: page, <main>, or any element past the
//     viewport outside an intentional horizontal scroller
//   - <main> has an <h1>
//   - no [data-testid] element with content is clipped to zero width
// and keeps a full-page screenshot under test-results/responsive-audit/.
// A second pass renders the touch layout (hasTouch: no hover, so rows get
// More buttons and their padding) at every width under 900.
// Known failures go in helpers/audit-fixme.ts, whose tables have been empty
// since Phase 2. A row excuses only the check it names; the other checks
// still run, and an excused check that passes fails the test until its row
// is deleted.

const HEIGHT = 900;

// The noFollows variant reseeds the worker's user, which changes every show
// id; setup.ids goes stale after it, so a route listed after it would run
// on dead ids.
test('the noFollows variant route is last', () => {
  test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
  const variants = AUDIT_ROUTES.filter((r) => r.noFollows).map((r) => r.name);
  expect(variants).toEqual([AUDIT_ROUTES[AUDIT_ROUTES.length - 1]!.name]);
});

const PASSES = [
  { name: 'responsive audit', touch: false, widths: AUDIT_WIDTHS },
  { name: 'responsive audit, touch', touch: true, widths: AUDIT_WIDTHS.filter((w) => w < 900) },
] as const;

for (const pass of PASSES) {
  test.describe(pass.name, () => {
    if (pass.touch) test.use({ hasTouch: true });
    let setup: Awaited<ReturnType<typeof prepareAudit>>;
    test.beforeAll(async ({ browser }) => {
      test.skip(test.info().project.name !== AUDIT_PROJECT, `${AUDIT_PROJECT} only`);
      setup = await prepareAudit(browser);
    });

    const tag = `${process.env.SCREENSHOT_TAG ?? 'audit'}${pass.touch ? '-touch' : ''}`;
    const outDir = path.join(__dirname, '..', 'test-results', 'responsive-audit', tag);

    for (const route of AUDIT_ROUTES) {
      test.describe(route.name, () => {
        // One shard and worker per route: small groups keep the shards even.
        test.describe.configure({ mode: 'default' });
        useVariantSeed(route);
        for (const width of pass.widths) {
          test(`${width}px`, async ({ page }) => {
            await page.setViewportSize({ width, height: HEIGHT });
            await openRoute(page, route, setup.ids, setup.cookies);
            await hideDevIndicator(page);
            await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
            if (pass.touch) {
              const fine = await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
              expect(fine, 'touch pass renders the no-hover layout').toBe(false);
            }

            mkdirSync(outDir, { recursive: true });
            await page.screenshot({
              path: path.join(outDir, `${tag}-${width}-${route.name}.png`),
              fullPage: true,
            });

            const checks = await auditChecks(page);
            const where = { width, touch: pass.touch };
            const report: string[] = [];
            for (const [check, failures] of [
              ['overflow', checks.overflow],
              ['h1', checks.h1],
              ['zero-width', checks.zeroWidth],
            ] as const) {
              const settled = settle(check, route.name, failures, where);
              report.push(...settled.report);
              if (settled.excusedBy && failures.length > 0) {
                test.info().annotations.push({
                  type: 'fixme',
                  description: `${check} excused: ${settled.excusedBy.task} (${settled.excusedBy.why})`,
                });
              }
            }
            expect(report).toEqual([]);
          });
        }
      });
    }
  });
}
