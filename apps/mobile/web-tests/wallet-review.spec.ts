import { expect, test, type Page } from '@playwright/test';

import { largerText, noSideScroll, receipt, SHOW, shoot, start, TICKET } from './import-helpers';
import { goOffline } from './signin-states-helpers';

// A pass shared from Apple Wallet, reviewed on a phone and on an iPad. Reading
// the file is tested in lib/__tests__/wallet-parse-pkpass.test.ts and the
// matching in packages/api (wallet.integration.test.ts). iOS handing the file
// over can only be tried on a real iPhone.

const SEAT = 'Orchestra · Row C · Seat 4';
const PASS = {
  source: 'wallet', headliner: 'Come From Away', venueHint: 'Berkeley Playhouse', dateHint: '2027-02-20', seatHint: SEAT, kindHint: 'theatre',
  walletSerial: 'w-1', walletPassType: 'pass.com.example', walletDate: '2027-02-20', walletTime: '19:00',
};
const share = (page: Page, pass: Partial<typeof PASS> = {}) =>
  page.goto(`/integrations/wallet?${new URLSearchParams({ ...PASS, ...pass })}`);

/** A pass knows the seat, and neither the total nor the count. */
const pass = (edits: Parameters<typeof receipt>[0], more: object = {}) => {
  const answer = receipt({ time: '19:00', ...edits });
  return {
    ...answer, known: false, adds: { seat: SEAT }, times: [],
    ticket: { ...TICKET, time: '19:00', seat: SEAT, price: null, ticketCount: null, ...edits },
    result: { seat: edits.seat ?? SEAT, price: edits.price ?? null, ticketCount: 1 },
    ...more,
  };
};
const TICKETED = { ...SHOW, state: 'ticketed', seat: SEAT, pricePaid: '48.00', ticketCount: 2, saleReminder: false };
const again = () =>
  pass({}, { step: 'same', adds: {}, shows: [TICKETED], result: { seat: SEAT, price: '48.00', ticketCount: 2 } });

for (const [size, width, height] of [['phone', 390, 844], ['small phone', 320, 640], ['iPad', 820, 1180]] as const) {
  test(`a pass goes on the show they are watching, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const writes = await start(page, { waiting: 0, review: (edits) => pass(edits) }, size === 'phone' ? 'dark' : 'light');
    await share(page);
    await expect(page.getByText('Matches the show you’re watching')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Your note stays. The sale reminder stops.')).toBeVisible();
    await expect(page.getByText('Read on this device')).toBeVisible();
    await expect(page.getByText('Unknown')).toBeVisible();
    await expect(page.getByTestId('content-column').filter({ has: page.getByTestId('import-ticket') })).not.toContainText(/email/i);
    await noSideScroll(page);
    // What saves is on the first screen of a phone this size.
    if (size !== 'small phone') await expect(page.getByTestId('import-save')).toBeInViewport({ ratio: 1 });
    await shoot(page, `wallet-${size}`);
    expect(writes).toEqual([]);

    await page.getByTestId('import-save').click();
    await page.waitForURL(`**/show/${SHOW.id}`);
    expect(writes.filter((w) => w.path.startsWith('wallet'))).toMatchObject([
      {
        path: 'wallet.save',
        input: {
          pass: { serialNumber: 'w-1', title: 'Come From Away', venueName: 'Berkeley Playhouse', date: '2027-02-20', time: '19:00', seat: SEAT, kind: 'theatre' },
          seen: 'seen-19:00-',
        },
      },
    ]);
  });
}

test('the same ticket after its email adds nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, { waiting: 0, review: again });
  await share(page);
  await expect(page.getByText('One show, no extra spending')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('This pass adds nothing new.')).toBeVisible();
  await expect(page.getByText('$48.00')).toBeVisible();
  await expect(page.getByTestId('import-different')).toBeVisible();
  await shoot(page, 'wallet-phone-duplicate');
  await largerText(page);
  await noSideScroll(page);
  await shoot(page, 'wallet-phone-duplicate-larger-text');
});

test('the very same pass can’t be moved to another show', async ({ page }) => {
  await start(page, { waiting: 0, review: () => ({ ...again(), known: true }) });
  await share(page);
  await expect(page.getByText('Already in your shows')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('import-different')).toHaveCount(0);
});

test('leaving saves nothing', async ({ page }) => {
  const writes = await start(page, { waiting: 0, review: (edits) => pass(edits) });
  await share(page);
  await page.getByText('Cancel').click({ timeout: 20_000 });
  await page.waitForURL(/\/add/);
  expect(writes).toEqual([]);
});

test('a new show can be finished in the form, with what was corrected', async ({ page }) => {
  await start(page, { waiting: 0, review: (edits) => pass(edits, { step: 'new', shows: [], others: [], adds: {} }) });
  await share(page);
  await page.getByTestId('import-edit').click({ timeout: 20_000 });
  await page.getByTestId('import-edit-price').fill('96');
  await page.getByTestId('import-edit-count').fill('2');
  await page.getByTestId('import-edit-save').click();
  await expect(page.getByText('$96.00')).toBeVisible();
  await page.getByTestId('import-by-hand').click();
  await expect(page.getByTestId('title-input')).toHaveValue('Come From Away');
  const sent = new URL(page.url()).searchParams;
  expect([sent.get('priceHint'), sent.get('countHint'), sent.get('walletTime')]).toEqual(['96', '2', '19:00']);
});

test('a pass with no day asks for it', async ({ page }) => {
  await start(page, { waiting: 0, review: (edits) => pass(edits, edits.date ? {} : { step: 'date', shows: [], ticket: { ...TICKET, date: null } }) });
  await share(page, { walletDate: '', dateHint: '' });
  await expect(page.getByText('The pass gives no date for this show.')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('import-continue').click();
  await expect(page.getByText('Enter the date.', { exact: true })).toBeVisible();
});

test('a save that got no answer ends on what really happened', async ({ page }) => {
  let saved = false;
  await start(page, { waiting: 0, review: (edits) => (saved ? { ...again(), known: true } : pass(edits)) });
  await page.route('**/api/trpc/wallet.save**', (route) => {
    saved = true;
    return route.abort('connectionreset');
  });
  await share(page);
  await page.getByTestId('import-save').click({ timeout: 20_000 });
  await expect(page.getByText('Already in your shows')).toBeVisible();
  await expect(page.getByText('We couldn’t tell whether that saved.', { exact: false })).toHaveCount(0);
});

test('a review that won’t load still leaves the form', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, { waiting: 0, refuse: 'wallet.review' });
  await share(page);
  await expect(page.getByText('We couldn’t check this ticket')).toBeVisible({ timeout: 20_000 });
  await shoot(page, 'wallet-phone-failed');
  await page.getByTestId('wallet-by-hand').click();
  await expect(page.getByTestId('title-input')).toHaveValue('Come From Away');
});

test('offline, the ticket can be entered by hand', async ({ page }) => {
  await start(page, { waiting: 0, review: (edits) => pass(edits) });
  await share(page);
  await expect(page.getByTestId('import-save')).toBeEnabled({ timeout: 20_000 });
  await goOffline(page);
  await expect(page.getByText('You’re offline. Nothing is saved yet.')).toBeVisible();
  await expect(page.getByTestId('import-save')).toBeDisabled();
});

test('a pass whose show was moved points to it', async ({ page }) => {
  await start(page, { waiting: 0, review: () => ({ open: false, status: 'imported', showId: SHOW.id }) });
  await share(page);
  await page.getByText('View show').click({ timeout: 20_000 });
  await page.waitForURL(`**/show/${SHOW.id}`);
});
