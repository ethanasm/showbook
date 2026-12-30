import { test, expect, type Page, type Route } from '@playwright/test';

/** The subscription on the phone, against a fake server that keeps one status. */

const USER = { id: 'sub-user', email: 'sub@showbook.dev', name: 'Sub Tester', image: null };
const FRESH = {
  state: 'none',
  stores: [] as string[],
  sandbox: false,
  pretend: false,
  webCheckout: false,
  soldOnWeb: true,
  period: null as string | null,
  endsAt: null as string | null,
  email: USER.email,
  offer: { currency: 'usd', monthly: 2.99, yearly: 24.99, trialDays: 14 },
};
const TRIAL = {
  ...FRESH,
  state: 'trial',
  stores: ['app_store'],
  sandbox: true,
  pretend: true,
  period: 'monthly',
  endsAt: '2027-01-13T12:00:00.000Z',
};

/** Procedures the server answers for an account that has to subscribe. */
const OPEN = ['subscription.', 'account.'];

async function start(page: Page, first: typeof FRESH | null): Promise<void> {
  let status = first;
  await page.addInitScript((user) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'sub-token');
    localStorage.setItem('secureStore::showbook.auth.user', user);
    localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    localStorage.setItem('secureStore::showbook.theme.preference', 'light');
  }, JSON.stringify(USER));
  await page.route('**/api/trpc/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const names = (url.pathname.split('/api/trpc/')[1] ?? '').split(',');
    if (names.includes('subscription.testSubscribe')) status = TRIAL;
    if (names.includes('subscription.testEvent')) {
      status = { ...FRESH, state: 'ended', offer: { ...FRESH.offer, trialDays: 0 } };
    }
    const locked = status?.state === 'none' || status?.state === 'ended';
    const results = names.map((name) => {
      if (locked && !OPEN.some((prefix) => name.startsWith(prefix))) {
        const data = { code: 'FORBIDDEN', httpStatus: 403, path: name, subscriptionRequired: true };
        return { error: { json: { message: 'Needs a subscription', code: -32003, data } } };
      }
      return { result: { data: { json: name === 'subscription.status' ? status : null } } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(url.searchParams.get('batch') === '1' ? results : results[0]),
    });
  });
}

test('an account that has to subscribe is held on the subscribe screen until it has', async ({ page }) => {
  await start(page, FRESH);
  await page.goto('/me');
  await expect(page.getByTestId('subscribe-button')).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/subscribe$/);
  const terms = page.getByTestId('subscription-terms');
  await expect(terms).toContainText('Then $2.99 a month, starting');
  await page.getByText('$24.99 a year').click();
  await expect(terms).toContainText('Then $24.99 a year, starting');
  await expect(page.getByTestId('subscribe-sign-out')).toBeVisible();
  await expect(page.getByTestId('subscribe-export')).toBeVisible();
  await page.getByTestId('subscribe-delete').click();
  await expect(page.getByText('Delete your account').or(page.getByText('Delete account')).first()).toBeVisible();
  await page.goto('/map');
  await expect(page).toHaveURL(/\/subscribe$/, { timeout: 20_000 });

  await page.getByTestId('subscribe-button').click();
  await expect(page).not.toHaveURL(/\/subscribe$/);
});

test('prices in euros come with VAT and the right to withdraw', async ({ page }) => {
  await start(page, {
    ...FRESH,
    offer: { currency: 'eur', monthly: 3.49, yearly: 29.99, trialDays: 14 },
  });
  await page.goto('/subscribe');
  const terms = page.getByTestId('subscription-terms');
  await expect(terms).toContainText('€3.49 a month, VAT included', { timeout: 20_000 });
  await expect(terms).toContainText('full refund from Apple');
  await expect(page.getByTestId('subscribe-button')).toContainText('then €3.49 a month');
});

test('a subscription that ends sends the phone back to the subscribe screen', async ({ page }) => {
  await start(page, TRIAL);
  await page.goto('/me');
  const row = page.getByTestId('me-subscription-row');
  await expect(row).toContainText('Free trial, first charge Jan 13, 2027', { timeout: 20_000 });
  await row.click();
  await page.getByTestId('subscription-test-end').click();
  await expect(page.getByTestId('subscription-notice')).toContainText('Your shows are still here');
  await expect(page.getByTestId('subscribe-button')).toContainText('Subscribe');
});

test('one bought on the website shows no way to change it here', async ({ page }) => {
  await start(page, { ...TRIAL, stores: ['stripe'], pretend: false, webCheckout: true });
  await page.goto('/subscribe');
  await expect(page.getByText('You subscribed on the website.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('subscription-test-end')).toHaveCount(0);
  await expect(page.getByRole('link')).toHaveCount(0);
});

test('nothing mentions it while it is off', async ({ page }) => {
  await start(page, null);
  await page.goto('/me');
  await expect(page.getByTestId('me-following-row')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('me-subscription-row')).toHaveCount(0);
});
