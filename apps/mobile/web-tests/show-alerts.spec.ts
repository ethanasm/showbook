import { expect, test } from '@playwright/test';
import { alertServer, DELAYED, MOVED, NOTICE, NOTICE_ID, OFF_SALE, PRESALE_ID, SALES, SETTINGS, SHOW_ID, shoot } from './alerts-fixtures';

// The sale card on a watched show, its reminder, and the Show alerts screen,
// against a stand-in server (alerts-fixtures.ts).

const SIZES = [['phone', 390, 844], ['small phone', 320, 640], ['iPad', 820, 1180], ['wide iPad', 1180, 820]] as const;

for (const [size, width, height] of SIZES) {
  test(`a reminder for a presale, set, changed and removed on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await alertServer(page);
    await page.goto(`/show/${SHOW_ID}`);
    const card = page.getByTestId('sale-card');
    await expect(card).toContainText('Mar 3 · 10 AM PT');
    await expect(card).toContainText('Member presale · Ends Mar 4 at 6 PM PT');
    await shoot(page, `${size}-sale`);
    await page.getByTestId('sale-windows').click();
    await expect(card).toContainText('Mar 5 · 10 AM PT');

    await page.getByTestId('sale-remind').click();
    await page.getByRole('button', { name: '1 day' }).click();
    await shoot(page, `${size}-reminder`);
    server.refuse = 'sales.setReminder';
    await page.getByTestId('sale-reminder-save').click();
    await expect(page.getByTestId('sale-reminder-sheet').getByRole('alert')).toBeVisible();
    server.refuse = null;
    await page.getByTestId('sale-reminder-save').click();
    await expect(page.getByTestId('sale-remind')).toContainText('Reminder on · Edit');
    expect(server.writes).toEqual([
      { path: 'sales.setReminder', input: { showId: SHOW_ID, saleId: PRESALE_ID, on: true, minutesBefore: 1440 } },
    ]);

    await page.getByTestId('sale-remind').click();
    await page.getByTestId('sale-reminder-remove').click();
    await expect(page.getByTestId('sale-remind')).toContainText('Remind me');
  });

  test(`alert settings saved on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await alertServer(page);
    await page.goto(`/alerts?show=${SHOW_ID}`);
    await expect(page.getByTestId('alerts-quiet-start')).toHaveValue('10 PM');
    await shoot(page, `${size}-alerts`);
    await page.getByTestId('alerts-dailyEmail').click();
    await page.getByTestId('alerts-muted').click();
    await page.getByTestId('alerts-programs').fill('');
    await page.getByTestId('alerts-save').click();
    await expect(page.getByRole('alert')).toContainText('at least one program');
    await page.getByTestId('alerts-programs').fill('Card X, Club');
    await page.getByTestId('alerts-quiet-start').fill('11:30 pm');
    server.refuse = 'alerts.save';
    await page.getByTestId('alerts-save').click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('alerts-programs')).toHaveValue('Card X, Club');
    server.refuse = null;
    await page.getByTestId('alerts-save').click();
    await expect(page.getByText('Preferences saved')).toBeVisible();
    expect(server.writes.map((w) => w.path)).toEqual(['alerts.save', 'alerts.muteShow']);
    expect(server.writes[0]!.input).toMatchObject({ dailyEmail: true, presalePrograms: ['Card X', 'Club'], quietStart: '23:30' });
    await page.reload();
    await expect(page.getByTestId('alerts-muted')).toBeChecked();
    await expect(page.getByTestId('alerts-quiet-start')).toHaveValue('11:30 PM');
  });

  test(`an alert leads to the new night on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await alertServer(page);
    await page.goto(`/notice/${NOTICE_ID}`);
    const card = page.getByTestId('notice');
    await expect(card).toContainText('North Coast added Saturday');
    await expect(card).toContainText('Your Friday watch stays separate.');
    await shoot(page, `${size}-notice`);
    await page.getByTestId('notice-open').click();
    const found = page.getByTestId('discover-from-alert');
    await expect(found).toContainText('North Coast');
    await expect(found).toContainText('Sat, Apr 10 · The Independent');
    await shoot(page, `${size}-from-alert`);
    await found.getByRole('button', { name: 'Close' }).click();
    await expect(found).toHaveCount(0);
  });
}

test('an alert about something called off, one that is saved and one of somebody else', async ({ page }) => {
  const server = await alertServer(page);
  server.notice = { ...NOTICE, words: null };
  await page.goto(`/notice/${NOTICE_ID}`);
  await expect(page.getByTestId('notice')).toContainText('This is no longer listed.');
  await expect(page.getByTestId('notice-open')).toContainText('Open Discover');
  server.notice = null;
  await page.reload();
  await expect(page.getByTestId('notice')).toContainText('This alert isn’t available.');
  server.notice = { ...NOTICE, showId: SHOW_ID };
  await page.reload();
  await page.getByTestId('notice-open').click();
  await expect(page).toHaveURL(new RegExp(`/show/${SHOW_ID}`));
});

test('an alert whose show fails to load says so, and finds it on another try', async ({ page }) => {
  const server = await alertServer(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/notice/${NOTICE_ID}`);
  server.refuse = 'discover.one';
  await page.getByTestId('notice-open').click();
  const found = page.getByTestId('discover-from-alert');
  await expect(found).toContainText('Loading the show…');
  await expect(found).toContainText('Couldn’t load the show from your alert.', { timeout: 30_000 });
  await shoot(page, 'phone-from-alert-failed');
  server.refuse = null;
  await page.getByTestId('from-alert-retry').click();
  await expect(found).toContainText('Sat, Apr 10 · The Independent');
  await expect(page.getByTestId('from-alert-retry')).toHaveCount(0);
  await expect(page.getByTestId(/^discover-row-[0-9a-f-]+$/)).toHaveCount(1);
  await found.getByRole('button', { name: 'Close' }).click();
  await expect(found).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('show')).toBe(false);
});

test('an alert about several things opens what is new', async ({ page }) => {
  await alertServer(page);
  await page.goto('/discover?tab=new');
  await expect(page.getByRole('button', { name: 'Filters, 1 on' })).toBeVisible();
});

test('a moved sale, a silent source and an off-sale listing each say what they are', async ({ page }) => {
  const server = await alertServer(page, { sales: MOVED });
  await page.goto(`/show/${SHOW_ID}`);
  const card = page.getByTestId('sale-card');
  await expect(card).toContainText('Sale moved from Mar 3 · 10 AM PT');
  await expect(card).toContainText('Your reminder now follows the new time.');
  await shoot(page, 'phone-moved');
  server.sales = DELAYED;
  await page.reload();
  await expect(card).toContainText('Updates delayed');
  await expect(card).toContainText('Mar 3 · 10 AM PT');
  await shoot(page, 'phone-delayed');
  server.sales = OFF_SALE;
  await page.reload();
  await expect(card).toContainText('Currently off sale');
  await expect(page.getByTestId('sale-official')).toContainText('Check official seller');
  await expect(card).not.toContainText(/sold out/i);
  await shoot(page, 'phone-off-sale');
  await page.getByTestId('sale-resale').click();
  await expect(page.getByRole('link', { name: 'StubHub' })).toBeVisible();
  server.sales = { ...OFF_SALE, offSale: false };
  await page.goto(`/show/${SHOW_ID}`);
  await expect(card).toContainText(/Your watch\d+ days to go/);
});

test('nothing shows while the screens are off', async ({ page }) => {
  const server = await alertServer(page, { sales: null, settings: null });
  await page.goto(`/show/${SHOW_ID}`);
  await expect(page.getByTestId('show-tab-overview').first()).toBeVisible();
  await expect.poll(() => server.asked['sales.forShow']).toBe(1);
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('sale-card')).toHaveCount(0);
  await expect(page.getByTestId('watch-card')).toBeVisible();
  await page.goto('/me');
  await expect.poll(() => server.asked['alerts.get']).toBe(1);
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('me-daily-email')).toBeVisible();
  await expect(page.getByTestId('me-alerts-row')).toHaveCount(0);
});

test('saves only what was touched, and quiet hours around noon', async ({ page }) => {
  const server = await alertServer(page, { settings: { ...SETTINGS, quietEnd: '10:00' } });
  await page.goto(`/alerts?show=${SHOW_ID}`);
  const until = page.getByTestId('alerts-quiet-end');
  await expect(until).toHaveValue('10 AM');
  // Unsubscribed by a link in an email since this screen was opened.
  server.settings = { ...SETTINGS, quietEnd: '10:00', dailyEmail: false };
  await page.getByTestId('alerts-muted').click();
  await page.getByTestId('alerts-save').click();
  await expect(page.getByText('Preferences saved')).toBeVisible();
  expect(server.writes).toEqual([{ path: 'alerts.muteShow', input: { showId: SHOW_ID, muted: true } }]);

  await until.fill('11:30');
  await page.getByTestId('alerts-save').click();
  await expect(page.getByText('Try 7:30 PM')).toBeVisible();
  await until.fill('12 PM');
  await page.getByTestId('alerts-save').click();
  await expect.poll(() => server.writes.at(-1)).toEqual({ path: 'alerts.save', input: { quietEnd: '12:00' } });
});

test('a save that half works says so, and a change made meanwhile is kept', async ({ page }) => {
  const server = await alertServer(page);
  await page.goto(`/alerts?show=${SHOW_ID}`);
  await page.getByTestId('alerts-follows').click();
  await page.getByTestId('alerts-muted').click();
  let go = () => {};
  server.hold = new Promise((done) => { go = done; });
  server.refuse = 'alerts.muteShow';
  await page.getByTestId('alerts-save').click();
  await expect.poll(() => server.writes.length).toBe(1);
  await page.getByTestId('alerts-seenArtists').click();
  go();
  await expect(page.getByRole('alert')).toContainText('this show’s setting isn’t');
  await expect(page.getByTestId('alerts-follows')).not.toBeChecked();
  await expect(page.getByTestId('alerts-seenArtists')).toBeChecked();
  await expect(page.getByTestId('alerts-muted')).toBeChecked();
  server.refuse = null;
  await page.getByTestId('alerts-save').click();
  await expect.poll(() => server.writes.slice(1)).toEqual([
    { path: 'alerts.save', input: { seenArtists: true } },
    { path: 'alerts.muteShow', input: { showId: SHOW_ID, muted: true } },
  ]);
});

test('a sale that opens while its popup is up says so', async ({ page }) => {
  const server = await alertServer(page, { sales: { ...SALES, sales: [SALES.sales[0]] } });
  await page.goto(`/show/${SHOW_ID}`);
  await page.getByTestId('sale-remind').click();
  server.sales = { ...SALES, sales: [{ ...SALES.sales[0]!, state: 'open', startsAt: '2027-03-01T16:00:00Z' }] };
  server.refuse = 'sales.setReminder';
  await page.getByTestId('sale-reminder-save').click();
  await expect(page.getByTestId('sale-reminder-sheet').getByRole('alert')).toContainText('has opened');
  await page.getByTestId('sale-reminder-close').click();
  await expect(page.getByTestId('sale-official')).toBeVisible();
});

test('Me leads to the settings, without a show to mute', async ({ page }) => {
  await alertServer(page, { settings: { ...SETTINGS, show: null, hasPhone: false } });
  await page.goto('/me');
  await page.getByTestId('me-alerts-row').click();
  await expect(page.getByTestId('alerts-dailyEmail')).toBeVisible();
  await expect(page.getByTestId('alerts-muted')).toHaveCount(0);
  await expect(page.getByText('Notifications are off')).toBeVisible();
});

test('a pass covers its own show only', async ({ page }) => {
  await alertServer(page, { settings: { ...SETTINGS, tier: 'pass', passShowId: SHOW_ID } });
  await page.goto(`/alerts?show=${SHOW_ID}`);
  await expect(page.getByTestId('alerts-card')).toContainText('North Coast · Only this performance. Daily email requires Pro.');
  await expect(page.getByTestId('alerts-dailyEmail')).toHaveCount(0);
});
