import { expect, test } from '@playwright/test';
import { alertServer, CHOICES, COVERAGE, FULL, PERFORMANCE_ID, RUN, shoot, SHOW_ID, VENUE_ID } from './alerts-fixtures';

// Where a venue's shows come from, a suggested page, the follow limit, and a
// show without a date, against the stand-in server (alerts-fixtures.ts).

const SIZES = [['phone', 390, 844], ['small phone', 320, 640], ['iPad', 820, 1180], ['wide iPad', 1180, 820]] as const;

for (const [size, width, height] of SIZES) {
  test(`a venue's coverage, and a page suggested for it, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await alertServer(page);
    await page.goto(`/venues/${VENUE_ID}`);
    const card = page.getByTestId('venue-coverage');
    await expect(card).toContainText('PRODUCTION LISTINGS');
    await expect(card).toContainText('Official listing · Checked today at 8 AM PT');
    await expect(page.getByTestId('venue-follow-button')).toHaveCount(0);
    await shoot(page, `${size}-venue`);

    await page.getByTestId('suggest-listing').click();
    await page.getByTestId('suggest-url').fill('playhouse');
    await page.getByTestId('suggest-save').click();
    await expect(page.getByText('Enter an official https page.')).toBeVisible();
    await page.getByTestId('suggest-url').fill('https://playhouse.example/shows');
    server.refuse = 'venues.suggestListing';
    await page.getByTestId('suggest-save').click();
    await expect(page.getByTestId('suggest-form').getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('suggest-url')).toHaveValue('https://playhouse.example/shows');
    await shoot(page, `${size}-suggest`);
    server.refuse = null;
    await page.getByTestId('suggest-save').click();
    await expect(page.getByTestId('suggest-listing')).toContainText('playhouse.example');
    expect(server.writes).toEqual([{ path: 'venues.suggestListing', input: { venueId: VENUE_ID, url: 'https://playhouse.example/shows' } }]);
  });

  test(`a full follow list asks which one gives way on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await alertServer(page);
    server.full = FULL;
    server.coverage = { ...COVERAGE, places: { active: 1, max: 1 } };
    await page.goto(`/venues/${VENUE_ID}`);
    const follow = page.getByTestId('coverage-follow');
    await expect(page.getByTestId('venue-coverage')).toContainText('1 of 1 venue in use');
    await follow.click();
    const sheet = page.getByTestId('follow-limit');
    await expect(sheet).toContainText('Keep following The Independent or switch to San Francisco Playhouse. Your shows stay saved.');
    await shoot(page, `${size}-follow-limit`);
    await sheet.getByText('Keep The Independent').click();
    await expect(follow).toContainText('Follow venue');
    expect(server.writes).toEqual([]);

    await follow.click();
    await expect(sheet).toBeVisible();
    server.refuse = 'venues.follow';
    await sheet.getByText('Switch venue').click();
    await expect(sheet.getByRole('alert')).toContainText('Nothing has changed');
    server.refuse = null;
    await sheet.getByText('Switch venue').click();
    await expect(follow).toContainText('Following · Manage');
    expect(server.writes).toEqual([{ path: 'venues.follow', input: { venueId: VENUE_ID, replacing: 'v1' } }]);

    await follow.click();
    await page.getByTestId('coverage-unfollow').click();
    await expect(follow).toContainText('Follow venue');
  });

  test(`a date for a show saved without one on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await alertServer(page);
    server.undated = { ...RUN, place: { name: 'Creativity Theater', address: '221 4th Street' } };
    await page.goto(`/show/${SHOW_ID}`);
    const card = page.getByTestId('undated-card');
    await expect(card).toContainText('No performance selected');
    await expect(card).toContainText('Feb 11 – Apr 6, 2027');
    await expect(page.getByTestId('show-hero')).toContainText('Feb 11 – Apr 6, 2027');
    await expect(card).toContainText('Creativity Theater · 221 4th Street');
    await expect(page.getByText(/days to go/)).toHaveCount(0);
    await shoot(page, `${size}-undated`);
    await page.getByTestId('pick-performance').click();
    const form = page.getByTestId('undated-form');
    await page.getByTestId('undated-save').click();
    await expect(form.getByRole('alert')).toContainText('Enter a confirmed date and time.');
    await page.getByTestId('undated-date').fill('2027-05-01');
    await page.getByTestId('undated-time').fill('7:30 pm');
    await page.getByTestId('undated-save').click();
    await expect(form.getByRole('alert')).toContainText('Choose a date inside this run.');
    await page.getByTestId('undated-date').fill('2027-04-02');
    server.refuse = 'sales.setDate';
    await page.getByTestId('undated-save').click();
    await expect(form.getByRole('alert')).toBeVisible();
    await shoot(page, `${size}-undated-typed`);
    server.refuse = null;
    await page.getByTestId('undated-save').click();
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId('sale-card')).toBeVisible();
    expect(server.writes).toEqual([{ path: 'sales.setDate', input: { showId: SHOW_ID, choice: { date: '2027-04-02', time: '19:30' } } }]);
  });
}

test('a listed performance is picked from its tile', async ({ page }) => {
  const server = await alertServer(page);
  server.undated = { ...RUN, choices: CHOICES };
  await page.goto(`/show/${SHOW_ID}`);
  await page.getByTestId('pick-performance').click();
  const tiles = page.getByTestId('undated-choices');
  await expect(tiles.getByTestId(/^performance-\d/)).toHaveCount(2);
  await shoot(page, 'phone-undated-choices');
  const before = server.asked['schedule.forShow'] ?? 0;
  await tiles.getByTestId('performance-2027-04-02-19:00').click();
  await expect(page.getByTestId('undated-card')).toHaveCount(0);
  await expect.poll(() => server.asked['schedule.forShow'], 'its schedule is read again').toBeGreaterThan(before);
  expect(server.writes).toEqual([{ path: 'sales.setDate', input: { showId: SHOW_ID, choice: { performanceId: PERFORMANCE_ID } } }]);
});

test('a venue that was set aside says so, and is made active again', async ({ page }) => {
  const server = await alertServer(page);
  server.following = true;
  server.full = FULL;
  server.coverage = { ...COVERAGE, counts: false, places: { active: 1, max: 1 } };
  await page.goto(`/venues/${VENUE_ID}`);
  await page.getByTestId('coverage-follow').click();
  await expect(page.getByTestId('coverage-follow')).toContainText('Set aside · Manage');
  await expect(page.getByTestId('coverage-manage')).toContainText('its new shows don’t come up in Discover');
  await page.getByTestId('coverage-keep').click();
  await page.getByTestId('follow-limit-switch').click();
  await expect.poll(() => server.writes).toEqual([{ path: 'venues.follow', input: { venueId: VENUE_ID, replacing: 'v1' } }]);
});

test('a silent source says how old it is, and a venue without one is tracked by hand', async ({ page }) => {
  const server = await alertServer(page);
  server.coverage = { ...COVERAGE, checkedAt: '2027-02-26T17:00:00Z', delayed: true, room: 'Creativity Theater', place: { name: 'Creativity Theater', address: '221 4th Street' } };
  await page.goto(`/venues/${VENUE_ID}`);
  const card = page.getByTestId('venue-coverage');
  await expect(card).toContainText('UPDATES DELAYED');
  await expect(card).toContainText('Last good check · Feb 26, 9 AM PT');
  await expect(card).toContainText('Creativity Theater · San Francisco');
  await expect(page.getByTestId('venue-directions')).toContainText('Creativity Theater, 221 4th Street');
  await shoot(page, 'phone-venue-delayed');
  server.coverage = { ...COVERAGE, level: 'manual', source: null, checkedAt: null, officialUrl: null, room: null, place: null };
  await page.reload();
  await expect(card).toContainText('MANUAL TRACKING');
  await expect(page.getByTestId('coverage-official')).toHaveCount(0);
});

test('the venue page is as it was while the screens are off', async ({ page }) => {
  const server = await alertServer(page);
  server.coverage = null;
  await page.goto(`/venues/${VENUE_ID}`);
  await expect(page.getByTestId('venue-follow-button')).toBeVisible();
  await expect.poll(() => server.asked['venues.coverage']).toBe(1);
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('venue-coverage')).toHaveCount(0);
  await shoot(page, 'phone-venue-before');
});
