import { test, expect, type Page, type Route } from '@playwright/test';

// Coverage for the operator-only Admin screen (app/admin.tsx, rendering
// components/AdminSection.tsx), reached from the Admin row on Me. Both
// are gated by the `admin.amIAdmin` tRPC query, so these tests stub the
// tRPC batch endpoint — `isAdmin: true` shows the row and the section,
// `false` hides them. The job rows + the confirm/cancel sheet are the thing
// under test; the real upstream jobs are exercised by the admin-router
// integration tests on the web app.

const TOKEN = 'web-shim-test-token';
const USER = {
  id: 'web-shim-admin',
  email: 'admin@showbook.dev',
  name: 'Admin User',
  image: null,
};

async function seedSession(page: Page): Promise<void> {
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem(
        'secureStore::showbook.auth.firstRunComplete',
        'true',
      );
    },
    { token: TOKEN, userJson: JSON.stringify(USER) },
  );
}

const ADMIN_USERS = {
  day: '2026-12-12',
  capUsd: 2,
  totalUsd: 2.43,
  systemUsd: 0,
  maxUsers: 100,
  approvedUsers: 2,
  counts: { gmail: { enabled: 2, limit: 100 }, spotify: { enabled: 5, limit: 5 } },
  users: [
    {
      id: 'user-self',
      name: 'Ethan',
      email: 'ethan@example.com',
      createdAt: '2026-01-02T00:00:00.000Z',
      approved: true,
      gmailEnabled: true,
      spotifyEnabled: true,
      isSelf: true,
      isAdmin: true,
      exempt: true,
      spentTodayUsd: 0.42,
      capReachedToday: false,
    },
    {
      id: 'user-robin',
      name: 'Robin Park',
      email: 'robin@example.com',
      createdAt: '2026-11-20T00:00:00.000Z',
      approved: true,
      gmailEnabled: true,
      spotifyEnabled: false,
      isSelf: false,
      isAdmin: false,
      exempt: false,
      spentTodayUsd: 2.01,
      capReachedToday: true,
    },
  ],
};

/** tRPC error envelope for one procedure in a batch. */
function trpcConflict(path: string, message: string): unknown {
  return {
    error: { json: { message, code: -32009, data: { code: 'CONFLICT', httpStatus: 409, path } } },
  };
}

/**
 * Stub the superjson-shaped tRPC batch endpoint. `admin.amIAdmin`
 * decides whether the section renders; `admin.backfillVenueCoordinates`
 * is the one mutation a test confirms; `admin.listUsers` feeds the Users
 * panel, `admin.setUserFeature` answers the Spotify limit CONFLICT and
 * `admin.setUserApproved` succeeds. Calls to the two user mutations are
 * recorded in `calls`. Everything else resolves to null (the Me screen
 * tolerates empty prefs / integration status).
 */
async function mockTrpc(
  page: Page,
  opts: { isAdmin: boolean; calls?: string[] },
): Promise<void> {
  await page.route('**/api/trpc/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

    const results = procedures.map((proc) => {
      if (proc === 'admin.amIAdmin') {
        return { result: { data: { json: { isAdmin: opts.isAdmin } } } };
      }
      if (proc === 'admin.backfillVenueCoordinates') {
        return {
          result: { data: { json: { total: 5, geocoded: 4, failed: 1 } } },
        };
      }
      if (proc === 'admin.listUsers') {
        return { result: { data: { json: ADMIN_USERS } } };
      }
      if (proc === 'admin.setUserFeature') {
        opts.calls?.push(proc);
        return trpcConflict(
          proc,
          'Spotify is at its limit of 5 users. Turn it off for someone else first.',
        );
      }
      if (proc === 'admin.setUserApproved') {
        opts.calls?.push(proc);
        return { result: { data: { json: { id: 'user-robin', approved: false } } } };
      }
      return { result: { data: { json: null } } };
    });

    await route.fulfill({
      // A batch with an error in it answers 207 on the real server.
      status: results.some((r) => 'error' in (r as object)) ? 207 : 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

test.describe('mobile web — Me admin section', () => {
  test('an admin opens Admin from Me and can open + confirm a job', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await seedSession(page);
    await mockTrpc(page, { isAdmin: true });
    await page.goto('/me');
    await page.waitForLoadState('networkidle');

    // The Admin row on Me opens the Admin screen: grouped sections + a
    // sampling of the job rows.
    await page.getByTestId('me-admin-row').click({ timeout: 15_000 });
    await expect(page.getByText('Venue maintenance', { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByTestId('admin-row-venue-coordinates'),
    ).toBeVisible();
    await expect(page.getByTestId('admin-row-prune-orphans')).toBeVisible();
    await expect(page.getByTestId('admin-row-corpus-fill')).toBeVisible();

    // Tapping a row opens the confirmation sheet: description + the
    // action-specific Confirm + a Cancel.
    await page.getByTestId('admin-row-venue-coordinates').click();
    await expect(page.getByText(/Geocodes every venue/)).toBeVisible();
    await expect(page.getByTestId('admin-confirm')).toBeVisible();
    await expect(page.getByTestId('admin-cancel')).toBeVisible();

    // Confirm runs the job and surfaces the result summary in a toast,
    // then closes the sheet.
    await page.getByTestId('admin-confirm').click();
    await expect(page.getByText(/Geocoded 4 .* 5 total/)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText(/Geocodes every venue/)).toBeHidden();

    // The performer action sheet carries a labelled text input.
    await page.getByTestId('admin-row-corpus-fill').click();
    await expect(page.getByTestId('admin-performer-input')).toBeVisible();
    await page.getByTestId('admin-cancel').click();
    await expect(page.getByTestId('admin-performer-input')).toBeHidden();

    // The destructive action sheet carries an extra warning note.
    await page.getByTestId('admin-row-prune-orphans').click();
    await expect(page.getByText(/permanently deletes/)).toBeVisible();

    expect(
      pageErrors,
      `pageerror events: ${pageErrors.join('\n')}`,
    ).toEqual([]);
  });

  test('the Users panel lists accounts with counts, spend and three switches', async ({
    page,
  }) => {
    const calls: string[] = [];
    await seedSession(page);
    await mockTrpc(page, { isAdmin: true, calls });
    await page.goto('/admin');

    const counts = page.getByTestId('admin-user-counts');
    await expect(counts).toBeVisible({ timeout: 15_000 });
    await expect(counts.getByText('2 of 100').first()).toBeVisible();
    await expect(counts.getByText('5 of 5')).toBeVisible();
    await expect(counts.getByText(/cap of \$2\.00 per account per day/)).toBeVisible();

    // The admin's own row: marked, not capped, and Approved cannot be turned off.
    const self = page.getByTestId('admin-user-user-self');
    await expect(self.getByText('Ethan (you) · admin')).toBeVisible();
    await expect(self.getByText(/\$0\.42 of \$2\.00 today · Not capped/)).toBeVisible();
    await expect(page.getByTestId('admin-user-user-self-approved')).toBeDisabled();

    // Another account, over its cap today, with Spotify off.
    const robin = page.getByTestId('admin-user-user-robin');
    await expect(robin.getByText('Robin Park', { exact: true })).toBeVisible();
    await expect(robin.getByText(/\$2\.01 of \$2\.00 today/)).toBeVisible();
    await expect(robin.getByText(/Cap reached/)).toBeVisible();
    const spotify = page.getByTestId('admin-user-user-robin-spotify');
    // The switch's state is drawn by the checkbox inside the pressable.
    await expect(spotify.locator('input[type="checkbox"]')).not.toBeChecked();
    await expect(
      page.getByTestId('admin-user-user-robin-gmail').locator('input[type="checkbox"]'),
    ).toBeChecked();
    await expect(page.getByTestId('admin-user-user-robin-approved')).toBeEnabled();

    // Turning Spotify on past the limit shows the server's message.
    await spotify.click();
    await expect(
      page.getByText('Spotify is at its limit of 5 users. Turn it off for someone else first.'),
    ).toBeVisible({ timeout: 10_000 });
    expect(calls).toEqual(['admin.setUserFeature']);
  });

  test('a non-admin sees no Admin row and no admin section', async ({ page }) => {
    await seedSession(page);
    await mockTrpc(page, { isAdmin: false });
    await page.goto('/me');
    await page.waitForLoadState('networkidle');

    // The Me screen rendered — "Sign out" shares the Account section the
    // Admin row would sit in.
    await expect(page.getByText('Sign out')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('me-admin-row')).toHaveCount(0);

    // A deep link to /admin renders no jobs for a non-admin.
    await page.goto('/admin');
    await expect(page.getByText(/only available to operators/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByTestId('admin-row-venue-coordinates'),
    ).toHaveCount(0);
  });
});
