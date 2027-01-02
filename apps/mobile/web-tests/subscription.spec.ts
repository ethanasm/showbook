import { test, expect, type Page, type Route } from '@playwright/test';
import { UPCOMING_SHOW } from './show-detail-fixtures';

/** The subscription on the phone, against a fake server that keeps one status. */

const USER = { id: 'sub-user', email: 'sub@showbook.dev', name: 'Sub Tester', image: null };
const FRESH = {
  state: 'none',
  stores: [] as string[],
  sandbox: false,
  testMode: true,
  pretend: false,
  webCheckout: false,
  soldOnWeb: true,
  appStoreKey: null as string | null,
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

/** RevenueCat's library, as far as the app uses it. `buy` is what Apple's sheet does. */
async function fakeAppStore(page: Page, { buy = 'ok', prices = true } = {}): Promise<void> {
  await page.addInitScript(
    ({ buy, prices }) => {
      const plan = (identifier: string, price: number) => ({
        identifier,
        price,
        priceString: `CA$${price}`,
        currencyCode: 'CAD',
        introPrice: { price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 2, cycles: 1 },
      });
      const calls: string[] = [];
      const phone = window as unknown as Record<string, unknown>;
      phone.__appStoreCalls = calls;
      const settle = async (name: string) => {
        calls.push(name);
        if (buy !== 'ok' && name === 'buy') throw { code: buy };
        await fetch('/api/trpc/fake.paid', { method: 'POST' });
        return { activeSubscriptions: ['showbook_monthly'] };
      };
      phone.__appStore = {
        isConfigured: async () => calls.length > 0,
        configure: ({ apiKey, appUserID }: Record<string, string>) =>
          calls.push(`${apiKey} ${appUserID}`),
        logIn: async () => undefined,
        getStorefront: async () => ({ countryCode: 'CAN' }),
        getProducts: async () => {
          if (!prices) throw new Error('no answer');
          return [plan('showbook_monthly', 3.99), plan('showbook_yearly', 34.99)];
        },
        checkTrialOrIntroductoryPriceEligibility: async () => ({
          showbook_monthly: { status: 2 },
          showbook_yearly: { status: 2 },
        }),
        purchaseStoreProduct: () => settle('buy'),
        restorePurchases: () => settle('restore'),
      };
    },
    { buy, prices },
  );
}
const WITH_APPLE = { ...FRESH, webCheckout: true, appStoreKey: 'appl_test' };
const PAYS_APPLE = { ...WITH_APPLE, ...TRIAL, pretend: false, appStoreKey: 'appl_test' };

const WILCO = {
  id: 'wilco',
  title: 'Wilco',
  day: 'Sat, Feb 20, 2027',
  start: '7 PM PT' as string | null,
  seat: null as string | null,
  place: 'Fox Theater · Oakland',
  setlist: true,
  lookalike: false,
  typed: false,
  note: null as string | null,
  until: 'Sat, Feb 20, 2027 · 7 PM PT',
  ticketed: false,
};
const PLAY = { ...WILCO, id: 'play', title: 'The Play', setlist: false };
const MATINEE = { ...PLAY, id: 'matinee', start: '1 PM PT' };
const TWINS = ['twin-1', 'twin-2'].map((id) => ({
  ...PLAY, id, title: 'Summer Sky', start: null, seat: 'GA', lookalike: true,
  note: id === 'twin-1' ? 'Matinee with Sam' : 'Evening with Alex',
}));

const follow = (id: string, active: boolean) => ({ id, name: `Artist ${id}`, active });
const FOLLOWS = {
  artists: [follow('a', true), follow('b', true), follow('c', true), follow('d', false)],
  venues: [{ id: 'v', name: 'Fox Theater', active: true }],
  limits: { artists: 3, venues: 1 },
};

async function start(
  page: Page,
  first: typeof FRESH | null,
  {
    listed = true,
    plan = null,
    shows = [WILCO, MATINEE, PLAY],
    claimedElsewhere = false,
  }: { listed?: boolean; plan?: object | null; shows?: (typeof WILCO)[]; claimedElsewhere?: boolean } = {},
): Promise<void> {
  let status = first;
  let paid = false;
  let pass: object | null = null;
  let follows = FOLLOWS;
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
    if (names.includes('fake.paid')) paid = true;
    if (names.includes('subscription.refresh') && paid && listed) {
      if (!plan) status = PAYS_APPLE;
      else plan = { ...plan, tier: 'pro', subscription: PAYS_APPLE, stores: [{ store: 'app_store', state: 'trial', endsAt: TRIAL.endsAt }] };
    }
    if (names.includes('subscription.testEvent')) {
      status = { ...FRESH, state: 'ended', offer: { ...FRESH.offer, trialDays: 0 } };
    }
    // A batch keys its inputs by position; the phone asks for these alone or together.
    const input = (name: string) => {
      const sent = route.request().postDataJSON() ?? JSON.parse(url.searchParams.get('input') ?? '{}');
      const mine = url.searchParams.get('batch') === '1' ? sent[String(names.indexOf(name))] : sent;
      return (mine?.json ?? {}) as { showId: string; time: string };
    };
    if (names.includes('follows.setActive')) {
      const { artistIds, venueIds } = input('follows.setActive') as unknown as Record<string, string[]>;
      const mark = (list: typeof follows.artists, ids: string[]) => list.map((each) => ({ ...each, active: ids.includes(each.id) }));
      follows = { ...follows, artists: mark(follows.artists, artistIds!), venues: mark(follows.venues, venueIds!) };
    }
    if (names.includes('pass.claim')) pass = claimedElsewhere ? MATINEE : WILCO;
    if (names.includes('pass.confirmStart')) {
      const { showId, time } = input('pass.confirmStart');
      const said = time === '19:00' ? '7 PM PT' : time;
      shows = shows.map((show) => ({
        ...show, lookalike: false, ...(show.id === showId && { start: said, typed: true }),
      }));
    }
    const locked = status !== null && ['none', 'unpaid', 'ended'].includes(status.state);
    const results = names.map((name) => {
      if (locked && !OPEN.some((prefix) => name.startsWith(prefix))) {
        const data = { code: 'FORBIDDEN', httpStatus: 403, path: name, subscriptionRequired: true };
        return { error: { json: { message: 'Needs a subscription', code: -32003, data } } };
      }
      if (name === 'pass.claim' && claimedElsewhere) {
        const data = { code: 'CONFLICT', httpStatus: 409, path: name };
        return { error: { json: { message: 'Your pass is already used on another show.', code: -32009, data } } };
      }
      const open = { open: plan ? paid && listed : !locked };
      const answers: Record<string, unknown> = {
        'subscription.status': status,
        'subscription.refresh': open,
        'pass.status': plan && { tier: pass ? 'pass' : 'free', passAvailable: !pass, pass, ...plan },
        'follows.list': follows,
        'pass.shows': shows,
        'shows.detail': { ...UPCOMING_SHOW, id: PLAY.id },
        'setlistIntel.predictedSetlist': { style: 'cold', reason: 'needs_pro', performerName: 'Artist' },
      };
      if (name === 'pass.ticket') {
        const { showId } = input(name);
        const show = shows.find(({ id }) => id === showId);
        const other = show?.lookalike ? shows.find(({ id }) => id !== showId)?.id : null;
        answers[name] = show?.lookalike || show?.typed
          ? { show, zone: 'Pacific Time', time: show.typed ? '19:00' : null, other }
          : null;
      }
      const json = answers[name] ?? null;
      return { result: { data: { json } } };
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
  const thanks = page.getByTestId('subscription-thanks');
  await expect(thanks).toContainText('Your free trial has started. The first charge is on Jan 13, 2027');
  await page.getByTestId('subscription-thanks-done').click();
  await expect(thanks).toBeHidden();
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

test('the iPhone sells nothing for real until Apple is connected', async ({ page }) => {
  await start(page, { ...FRESH, testMode: false, webCheckout: true });
  await page.goto('/subscribe');
  await expect(page.getByTestId('subscription-not-sold')).toHaveText("You can't subscribe in the iPhone app yet.", {
    timeout: 20_000,
  });
  await expect(page.getByTestId('subscribe-button')).toHaveCount(0);
  await expect(page.getByText(/Test mode/)).toHaveCount(0);
});

test('subscribing through Apple shows its price and opens the app', async ({ page }) => {
  await fakeAppStore(page);
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  const terms = page.getByTestId('subscription-terms');
  await expect(terms).toContainText('Free for 14 days. Then CA$3.99 a month', { timeout: 20_000 });
  await expect(terms).toContainText('Cancel at least 24 hours before the trial ends and you pay nothing.');
  await page.getByText('CA$34.99 a year').click();
  await expect(page.getByTestId('subscribe-button')).toContainText('then CA$34.99 a year');
  await page.getByTestId('subscribe-button').click();
  await expect(page).not.toHaveURL(/\/subscribe$/);
  await expect(page.getByTestId('subscription-thanks')).toContainText(
    'The first charge is on Jan 13, 2027, unless you cancel at least 24 hours before the trial ends.',
  );
  const calls = await page.evaluate(
    () => (window as unknown as { __appStoreCalls: string[] }).__appStoreCalls,
  );
  expect(calls).toEqual(['appl_test sub-user', 'buy']);
});

test('a failed payment asks for a new card, not for a second subscription', async ({ page }) => {
  await fakeAppStore(page);
  await start(page, { ...PAYS_APPLE, state: 'unpaid' });
  await page.goto('/me');
  await expect(page.getByText('Payment failed')).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/subscribe$/);
  await expect(page.getByTestId('subscription-manage')).toContainText('Update payment method');
  await expect(page.getByTestId('subscribe-button')).toHaveCount(0);
  await expect(page.getByTestId('subscription-restore')).toHaveCount(0);
  // Paid. Nothing to thank them for.
  await page.evaluate(() => fetch('/api/trpc/fake.paid', { method: 'POST' }));
  await page.getByTestId('subscription-check-payment').click();
  await expect(page).not.toHaveURL(/\/subscribe$/);
  await expect(page.getByTestId('subscription-thanks')).toBeHidden();
});

test('one bought through Apple is managed with Apple', async ({ page }) => {
  await start(page, PAYS_APPLE);
  await page.goto('/subscribe');
  await expect(page.getByTestId('subscription-manage')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('open Purchase History')).toBeVisible();
  await expect(page.getByTestId('subscription-restore')).toHaveCount(0);
  await expect(page.getByTestId('subscription-test-end')).toHaveCount(0);
});

test('a purchase the server does not list yet cannot be made twice', async ({ page }) => {
  await fakeAppStore(page);
  await start(page, WITH_APPLE, { listed: false });
  await page.goto('/subscribe');
  await page.getByTestId('subscribe-button').click({ timeout: 20_000 });
  await expect(page.getByTestId('subscription-waiting')).toContainText("Don't subscribe again", {
    timeout: 15_000,
  });
  await expect(page.getByTestId('subscribe-button')).toHaveCount(0);
});

test('a purchase waiting for a parent can be given up', async ({ page }) => {
  await fakeAppStore(page, { buy: '20' });
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  await page.getByTestId('subscribe-button').click({ timeout: 20_000 });
  await expect(page.getByTestId('subscription-waiting')).toContainText('to be approved');
  await page.getByTestId('subscription-stop-waiting').click();
  await expect(page.getByTestId('subscribe-button')).toBeEnabled();
});

test("a purchase that belongs to another Showbook account says so", async ({ page }) => {
  await fakeAppStore(page, { buy: '7' });
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  await page.getByTestId('subscribe-button').click({ timeout: 20_000 });
  await expect(page.getByText('belongs to another Showbook account')).toBeVisible();
});

test('a restored purchase the server does not list yet is not denied', async ({ page }) => {
  await fakeAppStore(page);
  await start(page, WITH_APPLE, { listed: false });
  await page.goto('/subscribe');
  await page.getByTestId('subscription-restore').click({ timeout: 20_000 });
  await expect(page.getByTestId('subscription-waiting')).toContainText('Apple has your subscription', {
    timeout: 15_000,
  });
});

test("Apple's renewals go to the account that pays, from the start", async ({ page }) => {
  await fakeAppStore(page);
  await start(page, PAYS_APPLE);
  await page.goto('/me');
  const calls = () =>
    page.evaluate(() => (window as unknown as { __appStoreCalls: string[] }).__appStoreCalls);
  await expect.poll(calls, { timeout: 20_000 }).toEqual(['appl_test sub-user']);
});

test('closing the sheet says that nothing was bought, and an earlier purchase can be restored', async ({ page }) => {
  await fakeAppStore(page, { buy: '1' });
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  const reported = page.waitForRequest((request) =>
    (request.postData() ?? '').includes('apple_purchase.cancelled'),
  );
  await page.getByTestId('subscribe-button').click({ timeout: 20_000 });
  await expect(page.getByText('Purchase not completed. Nothing was bought.')).toBeVisible();
  const report = (await reported).postData();
  expect(report).toContain('"level":"warn"');
  expect(report).toContain('"stage":"buy"');
  await expect(page.getByTestId('subscription-restore')).toBeEnabled();
  await expect(page.getByTestId('subscribe-button')).toBeEnabled();
  await expect(page.getByTestId('subscription-waiting')).toHaveCount(0);
  await page.getByTestId('subscription-restore').click();
  await expect(page).not.toHaveURL(/\/subscribe$/);
});

test('a purchase that went through after all opens the app', async ({ page }) => {
  await fakeAppStore(page, { buy: '1' });
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  await expect(page.getByTestId('subscribe-button')).toBeEnabled({ timeout: 20_000 });
  await page.evaluate(() => {
    const store = (window as unknown as { __appStore: { purchaseStoreProduct: unknown } }).__appStore;
    store.purchaseStoreProduct = async () => {
      await fetch('/api/trpc/fake.paid', { method: 'POST' });
      throw { code: '1' };
    };
  });
  await page.getByTestId('subscribe-button').click();
  await expect(page).not.toHaveURL(/\/subscribe$/);
  await expect(page.getByText('Purchase not completed')).toHaveCount(0);
});

test('without prices from Apple there is no subscribe button', async ({ page }) => {
  await fakeAppStore(page, { prices: false });
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  await expect(page.getByTestId('subscription-no-prices')).toContainText("Couldn't load the prices", {
    timeout: 20_000,
  });
  await expect(page.getByTestId('subscription-reload')).toBeVisible();
  await expect(page.getByTestId('subscribe-button')).toHaveCount(0);
});

test('an app older than Apple payments asks for the update', async ({ page }) => {
  await start(page, WITH_APPLE);
  await page.goto('/subscribe');
  await expect(page.getByTestId('subscription-no-prices')).toContainText('Update Showbook', {
    timeout: 20_000,
  });
});

test("deleting the account says that Apple's subscription goes on", async ({ page }) => {
  await start(page, PAYS_APPLE);
  await page.goto('/me');
  await page.getByText('Delete shows or account').click({ timeout: 20_000 });
  await page.getByTestId('delete-choose-account').click();
  await expect(page.getByText('or Apple keeps charging you')).toBeVisible();
});

test('nothing mentions it while it is off', async ({ page }) => {
  await start(page, null);
  await page.goto('/me');
  await expect(page.getByTestId('me-following-row')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('me-subscription-row')).toHaveCount(0);
});

const WITH_PLANS = { emailImport: true, passEmails: 0, subscription: FRESH, stores: [] as object[], webRefunded: false, followsOver: 0 };

test('with plans, the app stays open, and the free pass goes on the show that was previewed', async ({ page }) => {
  await start(page, null, { plan: WITH_PLANS });
  await page.goto('/me');
  const row = page.getByTestId('me-subscription-row');
  await expect(row).toContainText('Free Logbook', { timeout: 20_000 });
  await row.click();
  await expect(page.getByTestId('pro-paywall')).toBeVisible();

  await page.getByTestId('pro-pass-preview').click();
  await expect(page.getByTestId('pass-show-matinee')).toContainText('1 PM PT · Sat, Feb 20, 2027');
  await page.getByTestId('pass-show-play').click();
  const preview = page.getByTestId('pass-preview');
  await expect(preview).toContainText('Would cover through Sat, Feb 20, 2027 · 7 PM PT');
  await expect(preview).not.toContainText('Predicted setlist');
  await page.getByTestId('pass-another').click();
  await page.getByTestId('pass-show-wilco').click();
  await expect(preview.last()).toContainText('Predicted setlist');
  await page.getByTestId('pass-activate').click();
  await expect(page.getByTestId('pass-active').last()).toContainText('Active through');
  await expect(page.getByTestId('pass-active').last()).toContainText('Wilco');
  await page.goto('/me');
  await expect(row).toBeVisible({ timeout: 20_000 });
});

test('another show can be chosen from a preview opened on a show', async ({ page }) => {
  await start(page, null, { plan: WITH_PLANS });
  await page.goto('/show/play');
  await expect(page.getByTestId('show-pass-link')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('show-tab-setlist').click();
  await expect(page.getByTestId('setlist-tab-cold-needs_pro')).toContainText('Predicted setlists come with Pro');
  if (process.env.PLAN_SHOTS) await page.screenshot({ path: `${process.env.PLAN_SHOTS}/phone-setlist-free.png` });
  await page.getByTestId('setlist-pro-link').click();
  await expect(page.getByTestId('pro-paywall')).toBeVisible();
  await page.goBack();
  await page.getByTestId('show-tab-overview').click();
  await page.getByTestId('show-pass-link').click();
  await page.getByTestId('pass-another').click();
  const list = page.getByTestId('pass-picker');
  await list.getByTestId('pass-show-wilco').click();
  const preview = page.getByTestId('pass-preview');
  await expect(preview).toContainText('Wilco');

  // Back goes the same way: the list, then the show.
  await preview.getByTestId('pro-back').click();
  await list.getByTestId('pro-back').click();
  await expect(page).toHaveURL(/\/show\/play$/);
  await expect(page.getByTestId('show-pass-card')).toBeVisible();
});

test('the plans lead to a review of what is charged, which can be cancelled', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, null, { plan: WITH_PLANS });
  await page.goto('/subscribe');
  await expect(page.getByTestId('pro-review-button')).toBeVisible({ timeout: 20_000 });
  // Both prices, the review and the way out fit an iPhone without scrolling.
  for (const id of ['pro-yearly', 'pro-monthly', 'pro-review-button', 'pro-stay']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.y + box.height, id).toBeLessThanOrEqual(844);
  }
  await page.getByTestId('pro-monthly').click();
  await page.getByTestId('pro-review-button').click();
  const terms = page.getByTestId('subscription-terms');
  await expect(terms).toContainText('$2.99 a month');
  await page.getByTestId('pro-cancel-checkout').click();
  await expect(page.getByTestId('checkout-cancelled')).toContainText('No purchase was made.');
  await page.getByTestId('checkout-cancelled-link').click();
  await page.getByTestId('pro-yearly').click();
  await page.getByTestId('pro-review-button').click();
  await expect(terms).toContainText('$24.99 a year');
  await expect(page.getByTestId('subscribe-button')).toContainText('then $24.99 a year');
});

test('two tickets that look the same are opened, and keep the pass until a start is known', async ({ page }) => {
  await start(page, null, { plan: WITH_PLANS, shows: TWINS });
  await page.goto('/pass');
  const picker = page.getByTestId('pass-picker');
  await expect(picker).toContainText('Your pass is safe', { timeout: 20_000 });
  await expect(picker).not.toContainText('with Alex');
  await page.getByTestId('pass-show-twin-1').click();
  const ticket = page.getByTestId('pass-check');
  await expect(ticket).toContainText('Matinee with Sam');
  await page.getByTestId('pass-other').click();
  await expect(ticket).toContainText('Evening with Alex');
  await page.getByTestId('pass-save-time').click();
  await expect(ticket).toContainText('Check the start on your ticket.');
  await page.getByTestId('pass-start').fill('7');
  await page.getByTestId('pass-save-time').click();
  await expect(picker).not.toContainText('Your pass is safe');
  await expect(page.getByTestId('pass-show-twin-2')).toContainText('7 PM PT');
  await page.getByTestId('pass-show-twin-2').click();
  await expect(page.getByTestId('pass-activate')).toBeVisible();
  // Typed on the wrong one? The note shows it, and the time can be changed.
  await expect(page.getByTestId('pass-preview')).toContainText('Evening with Alex');
  await page.getByTestId('pass-change-time').click();
  await expect(page.getByTestId('pass-start')).toHaveValue('7:00');
});

test('a pass used on another phone stays where it is', async ({ page }) => {
  await start(page, null, { plan: WITH_PLANS, claimedElsewhere: true });
  await page.goto('/pass?show=play');
  await page.getByTestId('pass-activate').click({ timeout: 20_000 });
  await expect(page.getByTestId('pass-taken')).toContainText('Activated on another device');
  await expect(page.getByTestId('pass-taken')).toContainText('1 PM PT');
});

test("the Pro screen shows Apple's prices and can restore a purchase", async ({ page }) => {
  await fakeAppStore(page);
  await start(page, null, { plan: { ...WITH_PLANS, emailImport: false, subscription: WITH_APPLE } });
  await page.goto('/subscribe');
  await expect(page.getByTestId('pro-review-button')).toContainText('Review CA$34.99 yearly', { timeout: 20_000 });
  await expect(page.getByTestId('subscription-restore')).toBeEnabled();
  await expect(page.getByTestId('pro-paywall')).not.toContainText('by email');
  await page.getByTestId('pro-review-button').click();
  await expect(page.getByTestId('subscribe-button')).toContainText('then CA$34.99 a year');
  await page.getByTestId('pro-back').click();
  await page.getByTestId('pro-close').click();
  await expect(page).not.toHaveURL(/\/subscribe$/);
});

test('giving up on a purchase that waits for approval leads to the plans, not to paying', async ({ page }) => {
  await fakeAppStore(page, { buy: '20' });
  await start(page, null, { plan: { ...WITH_PLANS, subscription: WITH_APPLE } });
  await page.goto('/subscribe');
  await page.getByTestId('pro-review-button').click({ timeout: 20_000 });
  await page.getByTestId('subscribe-button').click();
  await expect(page.getByTestId('subscription-waiting')).toContainText('once the purchase is approved');
  await page.getByTestId('subscription-stop-waiting').click();
  await expect(page.getByTestId('pro-review-button')).toBeVisible();
  await expect(page.getByTestId('subscribe-button')).toHaveCount(0);
});

test('leaving the Pro screen does not hide a purchase that is still going through', async ({ page }) => {
  await fakeAppStore(page);
  await start(page, null, { listed: false, plan: { ...WITH_PLANS, subscription: WITH_APPLE } });
  await page.goto('/me');
  await page.getByTestId('me-subscription-row').click({ timeout: 20_000 });
  await page.getByTestId('pro-review-button').click();
  await page.getByTestId('subscribe-button').click();
  await expect(page.getByTestId('subscription-waiting')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('pro-close').click();
  await page.getByTestId('me-subscription-row').click();
  await expect(page.getByTestId('subscription-waiting')).toContainText('without buying twice');
  await expect(page.getByTestId('subscribe-button')).toHaveCount(0);
});

test('a closed or failed Apple sheet says so on a screen of its own, and Pro stays off', async ({ page }) => {
  for (const [buy, screen, words] of [
    ['1', 'checkout-cancelled', 'Your access is unchanged'],
    ['2', 'checkout-interrupted', 'Pro is still off'],
  ] as const) {
    await fakeAppStore(page, { buy });
    await start(page, null, { plan: { ...WITH_PLANS, subscription: WITH_APPLE } });
    await page.goto('/subscribe');
    await page.getByTestId('pro-review-button').click({ timeout: 20_000 });
    await page.getByTestId('subscribe-button').click();
    await expect(page.getByTestId(screen)).toContainText(words, { timeout: 15_000 });
    await page.getByTestId('pro-back').click();
    await expect(page.getByTestId('pro-paywall')).toBeVisible();
  }
});

test('subscribing says thank you once, with the plans too', async ({ page }) => {
  await fakeAppStore(page);
  await start(page, null, { plan: { ...WITH_PLANS, subscription: WITH_APPLE } });
  await page.goto('/subscribe');
  await page.getByTestId('pro-review-button').click({ timeout: 20_000 });
  await expect(page.getByTestId('subscription-thanks')).toBeHidden();
  await page.getByTestId('subscribe-button').click();
  const thanks = page.getByTestId('subscription-thanks');
  await expect(thanks).toContainText('The first charge is on Jan 13, 2027', { timeout: 15_000 });
  await page.getByTestId('subscription-thanks-done').click();
  await expect(thanks).toBeHidden();
  await expect(page.getByTestId('plan-subscription')).toContainText('Showbook Pro');
  // Opening the app again isn't subscribing.
  await page.reload();
  await expect(page.getByTestId('plan-subscription')).toBeVisible({ timeout: 20_000 });
  await expect(thanks).toBeHidden();
});

test('a subscriber without an email is not thanked for opening the app', async ({ page }) => {
  await start(page, null, { plan: { ...WITH_PLANS, tier: 'pro', subscription: { ...PAYS_APPLE, email: null } } });
  await page.goto('/subscribe');
  await expect(page.getByTestId('plan-subscription')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('subscription-thanks')).toBeHidden();
});

test('restoring without a purchase helps to find it, and can be tried again', async ({ page }) => {
  await start(page, null, { plan: WITH_PLANS });
  await page.goto('/subscribe');
  await page.getByTestId('subscription-restore').click({ timeout: 20_000 });
  await expect(page.getByTestId('restore-purchases')).toContainText("You won't be charged");
  await page.getByTestId('restore-help').click();
  await page.getByTestId('restore-none-button').click();
  await page.getByTestId('restore-check').click();
  await expect(page.getByTestId('restore-none')).toContainText('Check your account');
  await page.getByTestId('restore-none-button').click();
  await expect(page.getByTestId('restore-check')).toBeEnabled();
});

test('restoring with a failed renewal leads to that, not to "no purchase found"', async ({ page }) => {
  await start(page, null, {
    plan: {
      ...WITH_PLANS,
      subscription: { ...PAYS_APPLE, state: 'unpaid' },
      stores: [{ store: 'app_store', state: 'unpaid', endsAt: '2026-12-30T00:00:00.000Z' }],
    },
  });
  await page.goto('/subscribe');
  await page.getByTestId('subscription-restore').click({ timeout: 20_000 });
  await page.getByTestId('restore-check').click();
  await expect(page.getByTestId('plan-subscription')).toContainText('Renewal unsuccessful');
  await expect(page.getByTestId('restore-none')).toHaveCount(0);
});

test('two stores are kept apart, and nothing leads to paying outside Apple', async ({ page }) => {
  const endsAt = '2027-03-01T00:00:00.000Z';
  await start(page, null, {
    plan: {
      ...WITH_PLANS, tier: 'pro', passAvailable: false,
      subscription: { ...PAYS_APPLE, state: 'active', stores: ['app_store', 'stripe'] },
      stores: ['app_store', 'stripe'].map((store) => ({ store, state: 'active', endsAt })),
    },
  });
  await page.goto('/subscribe');
  const card = page.getByTestId('plan-subscription');
  await expect(card).toContainText('overlapping renewals', { timeout: 20_000 });
  await expect(page.getByTestId('manage-app_store')).toBeEnabled();
  await expect(page.getByTestId('manage-stripe')).toContainText('You subscribed on the website');
  await expect(page.getByTestId('manage-stripe')).not.toHaveRole('link');
});

test('after Pro, the plans can be compared and the active follows chosen', async ({ page }) => {
  await start(page, null, {
    plan: {
      ...WITH_PLANS, passAvailable: false, followsOver: 1,
      subscription: { ...PAYS_APPLE, state: 'unpaid' },
      stores: [{ store: 'app_store', state: 'unpaid', endsAt: '2027-01-01T00:00:00.000Z' }],
    },
  });
  await page.goto('/subscribe');
  await expect(page.getByTestId('plan-subscription')).toContainText('Renewal unsuccessful', { timeout: 20_000 });
  await page.getByTestId('compare-plans').click();
  await expect(page.getByTestId('pro-paywall')).toBeVisible();
  // Apple is still trying to charge, so a second one isn't sold.
  await expect(page.getByTestId('pro-review-button')).toHaveCount(0);
  await page.getByTestId('pro-stay').click();
  await page.getByTestId('pro-follows').click();
  await page.getByTestId('follow-d').click();
  await expect(page.getByTestId('follows-problem')).toHaveText('Choose up to 3 artists.');
  await expect(page.getByTestId('follows-keep')).toBeDisabled();
  await page.getByTestId('follow-a').click();
  await page.getByTestId('follows-keep').click();
  await expect(page.getByTestId('plan-subscription')).toBeVisible();
  await page.getByTestId('pro-follows').click();
  await expect(page.getByTestId('follow-d')).toBeChecked();
  await expect(page.getByTestId('follow-a')).not.toBeChecked();
});
