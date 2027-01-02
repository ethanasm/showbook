/**
 * Task 2.8 (Datebook Settings and Admin): every control on
 * /preferences, /admin and /admin/eval stays reachable at a compact
 * (390), medium (820) and wide (1366) width, with no horizontal page
 * scroll and 44px touch targets under 900.
 *
 * The admin cases sign in as E2E_ADMIN_EMAIL, which the dev:e2e and
 * start:e2e scripts put in ADMIN_EMAILS.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, loginAsWorker } from './helpers/auth';
import { E2E_ADMIN_EMAIL } from './helpers/audit';
import { gotoSettings, openSettingsRow } from './helpers/settings';

const WIDTHS = [
  { name: 'compact', width: 390, height: 844 },
  { name: 'medium', width: 820, height: 1180 },
  { name: 'wide', width: 1366, height: 1024 },
] as const;

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page scrolls sideways').toBeLessThanOrEqual(0);
}

/** On screen once scrolled to, inside the viewport's width, and tall enough to tap. */
async function expectReachable(control: Locator, width: number) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box, 'control has a box').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
  if (width < 900) {
    // A control may extend its tap area with an absolutely positioned
    // ::before (the 48 by 28 switch does, to 44 tall); count that.
    const tapHeight = await control.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const before = getComputedStyle(el, '::before');
      if (before.content === 'none' || before.position !== 'absolute') return rect.height;
      const top = parseFloat(before.top) || 0;
      const bottom = parseFloat(before.bottom) || 0;
      return Math.max(rect.height, rect.height - Math.min(top, 0) - Math.min(bottom, 0));
    });
    expect(tapHeight, 'tap target height').toBeGreaterThanOrEqual(44);
  }
}

for (const w of WIDTHS) {
  test.describe(`Settings at ${w.name} (${w.width})`, () => {
    test.use({ viewport: { width: w.width, height: w.height } });

    test('every control is reachable', async ({ page }) => {
      await loginAndSeedAsWorker(page);
      await gotoSettings(page);
      await expectNoHorizontalScroll(page);

      const main = page.getByRole('main');
      const controls: Locator[] = [
        main.getByRole('button', { name: 'Sign out' }),
        main.getByRole('button', { name: /^Spotify/ }),
        main.getByRole('switch', { name: 'Use Spotify' }),
        main.getByRole('button', { name: /^AI assistants/ }),
        main.getByRole('switch', { name: 'Daily email' }),
        main.getByRole('switch', { name: 'AI help' }),
        main.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }),
        main.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' }),
        main.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'System' }),
        main.getByRole('switch', { name: 'Compact lists' }),
        main.getByRole('group', { name: 'Setlist spoilers' }).getByRole('button', { name: 'Auto' }),
        main.getByRole('group', { name: 'Setlist spoilers' }).getByRole('button', { name: 'Hide' }),
        main.getByRole('group', { name: 'Setlist spoilers' }).getByRole('button', { name: 'Show' }),
        main.getByRole('link', { name: /^Following/ }),
        main.getByRole('link', { name: /^Download your data/ }),
        main.getByRole('button', { name: 'Delete shows or account' }),
      ];
      for (const control of controls) await expectReachable(control, w.width);

      // SHOW_ALERTS is off here, so its screens aren't.
      await expect(main.getByText('Show alerts')).toHaveCount(0);
      await page.goto('/preferences/alerts');
      await expect(page).toHaveURL(/\/preferences$/);

      // Closed rows keep their contents out of the way until they are opened.
      const inRows: [string, Locator[]][] = [
        ['Spotify', [main.getByRole('button', { name: 'Connect Spotify' })]],
        ['AI assistants', []],
        [
          'Delete shows or account',
          [
            main.getByRole('button', { name: 'Delete all shows' }),
            main.getByRole('button', { name: 'Delete account' }),
          ],
        ],
      ];
      for (const [label, inside] of inRows) {
        for (const control of inside) await expect(control).toBeHidden();
        await openSettingsRow(page, label);
        for (const control of inside) await expectReachable(control, w.width);
      }
      await expect(main.getByText(/Add Showbook as a connector/)).toBeVisible();
      await expectNoHorizontalScroll(page);
      // One column, 640 at most.
      const group = main.getByRole('region', { name: 'Your stuff' });
      expect((await group.boundingBox())!.width).toBeLessThanOrEqual(640.5);
    });

    test('delete modals open, fit and close', async ({ page }) => {
      await loginAndSeedAsWorker(page);
      await gotoSettings(page);
      await openSettingsRow(page, 'Delete shows or account');

      for (const [opener, title] of [
        ['Delete all shows', 'Delete all your shows?'],
        ['Delete account', 'Delete your account?'],
      ] as const) {
        await page.getByRole('main').getByRole('button', { name: opener }).click();
        const dialog = page.getByRole('dialog', { name: title });
        await expect(dialog).toBeVisible();
        const box = (await dialog.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(w.width + 0.5);
        if (w.width < 600) {
          // Compact: a sheet from the bottom edge.
          expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(w.height - 1);
        }
        await expectReachable(dialog.getByRole('button', { name: 'Close' }), w.width);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }
    });
  });

  test.describe(`Admin at ${w.name} (${w.width})`, () => {
    test.use({ viewport: { width: w.width, height: w.height } });

    test('every trigger is reachable', async ({ page }) => {
      await loginAsWorker(page, { email: E2E_ADMIN_EMAIL });
      await page.goto('/admin');
      await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible();
      await expectNoHorizontalScroll(page);
      const main = page.getByRole('main');
      for (const name of [
        'Run coordinate backfill',
        'Enqueue prune job',
        'Run Ticketmaster backfill',
        'Run setlist enrichment',
        'Enqueue ticket-URL backfill',
        'Enqueue MBID backfill',
        'Enqueue TM-id backfill',
        'Enqueue Spotify-id backfill',
        'Enqueue Wikidata-id backfill',
        'Enqueue corpus fill',
        'Enqueue corpus refresh',
      ]) {
        await expectReachable(main.getByRole('button', { name }), w.width);
      }
      await expectReachable(main.getByLabel('Performer name or UUID'), w.width);
    });

    test('Users panel shows the counts and three switches per account', async ({ page }) => {
      await loginAsWorker(page, { email: E2E_ADMIN_EMAIL });
      await page.goto('/admin');
      const users = page.getByTestId('admin-users');
      const counts = users.getByTestId('admin-user-counts');
      await expect(counts).toBeVisible();
      await expect(counts).toContainText('Approved accounts');
      await expect(counts).toContainText('Gmail import');
      await expect(counts).toContainText('Spotify');
      await expectNoHorizontalScroll(page);

      // The admin's own row: marked, with spend against the cap, and
      // Approved cannot be turned off.
      const self = users.locator('li', { hasText: '(you)' });
      await expect(self).toHaveCount(1);
      await expect(self).toContainText(/\$\d+\.\d\d of \$\d+\.\d\d today/);
      await expect(self.getByRole('switch', { name: /^Approved:/ })).toBeDisabled();
      await expectReachable(self.getByRole('switch', { name: /^Gmail import:/ }), w.width);
      await expectReachable(self.getByRole('switch', { name: /^Spotify:/ }), w.width);
    });

    test('eval page fits and its controls are reachable', async ({ page }) => {
      await loginAsWorker(page, { email: E2E_ADMIN_EMAIL });
      await page.goto('/admin/eval');
      await expect(
        page.getByRole('heading', { name: /Setlist eval harness/i }),
      ).toBeVisible();
      await expectNoHorizontalScroll(page);
      const main = page.getByRole('main');
      await expect(main.getByText('Brier (mean)')).toBeVisible();
      await expectReachable(main.getByRole('button', { name: 'Add rule' }), w.width);
      await expectReachable(main.getByLabel('Performer ID (UUID)'), w.width);
      await expectReachable(main.getByLabel('Rule kind'), w.width);
      // The 20px box's touch target is its label row.
      await expect(main.getByRole('checkbox', { name: 'Active' })).toBeVisible();
      await expectReachable(main.locator('label.set-check'), w.width);

      // With eval rows seeded, the first row expands to the re-run control.
      const firstRow = main.locator('.set-evalrow > button').first();
      if ((await firstRow.count()) > 0) {
        await expectReachable(firstRow, w.width);
        await firstRow.click();
        await expect(firstRow).toHaveAttribute('aria-expanded', 'true');
        await expectReachable(main.getByRole('button', { name: 'Re-run for show' }), w.width);
        await expectNoHorizontalScroll(page);
      }
    });
  });
}
