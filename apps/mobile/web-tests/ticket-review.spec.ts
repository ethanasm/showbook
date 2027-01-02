import { expect, test, type Page, type Route } from '@playwright/test';

// One forwarded ticket reviewed on a phone and on an iPad. The server is
// stubbed: which show a ticket is for is decided there and tested in
// packages/api (import-review.integration.test.ts).
//
// Set IMPORT_SHOTS=<dir> to also write captures.

const ID = '11111111-1111-4111-8111-111111111111';
const SHOW = {
  id: 'show-1', state: 'watching', kind: 'theatre', title: 'Come From Away', venueName: 'Berkeley Playhouse',
  venueCity: 'Berkeley', timeZone: 'America/Los_Angeles', date: '2027-02-20', time: '19:00', seat: null,
  pricePaid: null, ticketCount: 1, notes: 'Meet Maya at the fountain.', saleReminder: true,
};
const TICKET = {
  title: 'Come From Away', kind: 'theatre', venueName: 'Berkeley Playhouse', venueCity: 'Berkeley',
  date: '2027-02-20', time: null as string | null, seat: 'Orchestra, Row C, Seat 4', price: '48.00', ticketCount: 2,
};
const TIMES = ['13:00', '19:00'].map((time) => ({ time, timeZone: 'America/Los_Angeles' }));
const PENDING = {
  id: ID, receivedAt: new Date('2027-01-02T18:00:00Z'), duplicate: false, unsure: false, headliner: 'Come From Away',
  production_name: 'Come From Away', venue_name: 'Berkeley Playhouse', venue_city: 'Berkeley', venue_state: 'CA',
  date: '2027-02-20', seat: 'Orchestra, Row C, Seat 4', price: '48.00', ticket_count: 2, kind_hint: 'theatre', confidence: 'high',
};

type Edits = { time?: string; price?: string; date?: string; seat?: string };
type Server = { review?: (edits: Edits, choice?: string) => object; refuse?: string };

/** A receipt with no start time, for a day with two showings. */
const receipt = (edits: Edits) => {
  const time = edits.time ?? null;
  const evening = time === '19:00';
  return {
    open: true, id: ID, receivedAt: '2027-01-02T18:00:00.000Z',
    step: !time ? 'time' : evening ? 'watch' : 'new',
    seen: `seen-${time}-${edits.price ?? ''}`,
    ticket: { ...TICKET, ...edits, time },
    result: { seat: edits.seat ?? TICKET.seat, price: edits.price ?? TICKET.price, ticketCount: 2 },
    adds: { price: edits.price ?? TICKET.price },
    conflicts: false,
    times: TIMES,
    shows: !time || evening ? [SHOW] : [],
    others: time && !evening ? [SHOW] : [],
  };
};

async function start(page: Page, { review = receipt, refuse }: Server = {}, theme = 'light') {
  const writes: { path: string; input: Record<string, unknown> }[] = [];
  await page.addInitScript((preference) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'web-shim-test-token');
    localStorage.setItem('secureStore::showbook.auth.user', JSON.stringify({ id: 'web-shim-import', email: 'fan@example.com', name: 'Fan', image: null }));
    localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    localStorage.setItem('secureStore::showbook.theme.preference', preference);
  }, theme);
  if (process.env.IMPORT_SHOTS) {
    // React Native's web build writes `font-family: Figtree 800` without the
    // quotes a name ending in a number needs, so captures fall back to Arial.
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule, index) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  await page.route('**/api/trpc/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const procedures = (url.pathname.split('/api/trpc/')[1] ?? '').split(',');
    const raw = request.method() === 'POST' ? request.postData() : url.searchParams.get('input');
    const inputs = raw ? JSON.parse(raw) : {};
    const answers = procedures.map((path, i) => {
      const input = (url.searchParams.get('batch') === '1' ? inputs[i] : inputs)?.json ?? {};
      if (request.method() === 'POST') writes.push({ path, input });
      if (path === refuse) {
        return { error: { json: { message: 'Something went wrong', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path } } } };
      }
      const data: Record<string, unknown> = {
        'emailForwarding.review': review(input.edits ?? {}, input.choice),
        'emailForwarding.status': { configured: true, address: 'tickets+fan@in.example.com', receivedToday: 1, dailyCap: 25 },
        'emailForwarding.pending': { tickets: [PENDING], confirmation: null },
        'emailForwarding.pendingCount': { count: 1 },
        'emailForwarding.importTickets': { imported: 1, matched: 1, failed: 0, missing: 0, changed: 0, showIds: { [ID]: SHOW.id } },
        'emailForwarding.dismiss': { dismissed: 1 },
      };
      return { result: { data: { json: data[path] ?? null } } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(url.searchParams.get('batch') === '1' ? answers : answers[0]),
    });
  });
  return writes;
}

const openReview = (page: Page) => page.goto(`/integrations/ticket/${ID}`);
const shoot = async (page: Page, name: string) => {
  if (!process.env.IMPORT_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${process.env.IMPORT_SHOTS}/${name}.png` });
};
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('body *')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > document.documentElement.clientWidth + 1;
      }).length,
    ),
  ).toBe(0);

for (const [size, width, height] of [['phone', 390, 844], ['small phone', 320, 640], ['iPad', 820, 1180], ['wide iPad', 1180, 820]] as const) {
  test(`a receipt with no start time, corrected and saved, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const writes = await start(page);
    await page.goto('/integrations/email');
    await page.getByTestId('forwarding-review').click();
    await page.getByTestId(`import-review-${ID}`).click();

    // Nothing is picked for the person.
    await expect(page.getByText('Which performance?')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('import-continue')).toBeDisabled();
    await expect(page.getByText('Check the time')).toBeVisible();
    await noSideScroll(page);
    await page.getByTestId('import-time-19:00').click();
    await shoot(page, `${size}-time`);
    await page.getByTestId('import-continue').click();

    await expect(page.getByText('Matches the show you’re watching')).toBeVisible();
    await expect(page.getByText('Meet Maya at the fountain.')).toBeVisible();
    await expect(page.getByText('7 PM PT')).toBeVisible();
    await expect(page.getByText('waiting for review')).toHaveCount(0);
    await shoot(page, `${size}-receipt`);
    const beside = (await page.getByTestId('import-ticket').boundingBox())!.width < width * 0.6;
    expect(beside).toBe(width >= 820);

    await page.getByTestId('import-edit').click();
    await page.getByTestId('import-edit-price').fill('4x');
    await page.getByTestId('import-edit-save').click();
    await expect(page.getByText(/total cost must be/i)).toBeVisible();
    await page.getByTestId('import-edit-price').fill('52');
    await noSideScroll(page);
    await shoot(page, `${size}-edit`);
    await page.getByTestId('import-edit-save').click();
    await expect(page.getByText('$52.00')).toBeVisible();
    expect(writes).toEqual([]);

    await page.getByTestId('import-save').click();
    await page.waitForURL(`**/show/${SHOW.id}`);
    expect(writes.filter((w) => w.path.startsWith('emailForwarding'))).toMatchObject([
      { path: 'emailForwarding.importTickets', input: { ids: [ID], edits: { [ID]: { time: '19:00', price: '52' } }, reviewed: { [ID]: 'seen-19:00-52' } } },
    ]);
  });
}

test('larger text wraps instead of running off the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await openReview(page);
  await page.getByTestId('import-time-19:00').click();
  await page.getByTestId('import-continue').click();
  await expect(page.getByTestId('import-step-watch')).toBeVisible();
  // The browser ignores the phone's text size, so set 130% by hand.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      const { fontSize, lineHeight } = getComputedStyle(el);
      el.style.fontSize = `${parseFloat(fontSize) * 1.3}px`;
      if (lineHeight !== 'normal') el.style.lineHeight = `${parseFloat(lineHeight) * 1.3}px`;
    }
  });
  await noSideScroll(page);
  await shoot(page, 'phone-larger-text');
});

test('the matinee is offered as a show of its own', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, {}, 'dark');
  await openReview(page);
  await page.getByTestId('import-time-13:00').click();
  await page.getByTestId('import-continue').click();
  await expect(page.getByText('Add a separate show?')).toBeVisible();
  await expect(page.getByText('Your 7 PM PT show stays as it is.')).toBeVisible();
  await shoot(page, 'phone-separate-dark');
});

test('a ticket that could be for a saved show waits for an answer', async ({ page }) => {
  const writes = await start(page, {
    review: (_edits, choice) => ({
      ...receipt({ time: '19:00' }), times: [], adds: {},
      step: choice === 'new' ? 'new' : 'which', shows: choice === 'new' ? [] : [{ ...SHOW, time: null }],
    }),
  });
  await openReview(page);
  await expect(page.getByText('Is it this show?')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('import-continue')).toBeDisabled();
  await page.getByText('None of these').click();
  await page.getByTestId('import-continue').click();
  // Back asks again, and nothing is saved by the answer alone.
  await expect(page.getByTestId('import-step-new')).toBeVisible();
  await page.getByTestId('import-back').click();
  await expect(page.getByTestId('import-step-which')).toBeVisible();
  await page.getByText('None of these').click();
  await page.getByTestId('import-continue').click();
  expect(writes).toEqual([]);
  await page.getByTestId('import-save').click();
  await expect.poll(() => writes.map((w) => w.input)).toMatchObject([{ choices: { [ID]: 'new' } }]);
});

test('a ticket whose email gives no day asks for it', async ({ page }) => {
  await start(page, {
    review: (edits) => (edits.date ? receipt({ ...edits, time: '19:00' }) : { ...receipt({}), step: 'date', times: [], shows: [], ticket: { ...TICKET, date: null } }),
  });
  await openReview(page);
  await expect(page.getByText('When is it?')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('import-continue').click();
  await expect(page.getByText('Enter the date, or decide later.')).toBeVisible();
  await page.getByTestId('import-date').fill('Feb 20, 2027');
  await page.getByTestId('import-continue').click();
  await expect(page.getByTestId('import-step-watch')).toBeVisible();
});

test('the same ticket again changes nothing', async ({ page }) => {
  const writes = await start(page, {
    review: () => ({ ...receipt({ time: '19:00' }), step: 'same', adds: {}, shows: [{ ...SHOW, state: 'ticketed', seat: 'Orchestra, Row C, Seat 4', pricePaid: '48.00', ticketCount: 2 }] }),
  });
  await openReview(page);
  await expect(page.getByText('Already in your shows')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('import-save').click();
  await page.waitForURL(`**/show/${SHOW.id}`);
  expect(writes.map((w) => w.path)).toEqual(['emailForwarding.importTickets']);
});

test('a save that fails says so and keeps the ticket', async ({ page }) => {
  await start(page, { refuse: 'emailForwarding.importTickets', review: () => receipt({ time: '19:00' }) });
  await openReview(page);
  await page.getByTestId('import-save').click();
  await expect(page.getByText('We couldn’t tell whether that saved.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('import-save')).toBeEnabled();
});

test('details that arrive while the form is open are kept', async ({ page }) => {
  let seat = TICKET.seat;
  const writes = await start(page, {
    review: (edits) => receipt({ time: '19:00', seat, ...edits }),
  });
  await openReview(page);
  await page.getByTestId('import-edit').click();
  await page.getByTestId('import-edit-price').fill('60');
  seat = 'Box 9';
  const fetched = page.waitForResponse(/emailForwarding\.review/);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await Promise.race([fetched, page.waitForTimeout(1500)]);
  await page.getByTestId('import-edit-save').click();
  await expect(page.getByText('Box 9')).toBeVisible();
  await page.getByTestId('import-save').click();
  await expect.poll(() => writes.map((w) => w.input)).toMatchObject([{ edits: { [ID]: { price: '60' } } }]);
});

test('a saved ticket can still turn out to be for another show', async ({ page }) => {
  await start(page, {
    review: (_edits, choice) => ({
      ...receipt({ time: '19:00' }), adds: {}, times: [],
      ...(choice === 'new' ? { step: 'new', shows: [], others: [SHOW] } : { step: 'differs', conflicts: true, shows: [{ ...SHOW, state: 'ticketed' }] }),
    }),
  });
  await openReview(page);
  await expect(page.getByText('This ticket says')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('import-different').click();
  await expect(page.getByText('Add a separate show?')).toBeVisible();
  // Another price says nothing about which show it is for.
  await page.getByTestId('import-edit').click();
  await page.getByTestId('import-edit-price').fill('60');
  await page.getByTestId('import-edit-save').click();
  await expect(page.getByText('Add a separate show?')).toBeVisible();
});

test('a save whose answer never arrives ends on what really happened', async ({ page }) => {
  let saved = false;
  await start(page, { review: () => (saved ? { open: false, status: 'imported', showId: SHOW.id } : receipt({ time: '19:00' })) });
  await page.route('**/api/trpc/emailForwarding.importTickets**', (route) => {
    saved = true;
    return route.abort('connectionreset');
  });
  await openReview(page);
  await page.getByTestId('import-save').click();
  await expect(page.getByText('This ticket is in your shows')).toBeVisible();
});

test('a wrong pick of the start can be taken back after it lands on a saved ticket', async ({ page }) => {
  await start(page, {
    review: (edits) => (edits.time === '19:00' ? { ...receipt(edits), step: 'same', adds: {}, shows: [{ ...SHOW, state: 'ticketed' }] } : receipt(edits)),
  });
  await openReview(page);
  await page.getByTestId('import-time-19:00').click();
  await page.getByTestId('import-continue').click();
  await expect(page.getByText('Already in your shows')).toBeVisible();
  await page.getByTestId('import-other-time').click();
  await page.getByTestId('import-time-13:00').click();
  await page.getByTestId('import-continue').click();
  await expect(page.getByText('Add a separate show?')).toBeVisible();
});

test('a start that isn’t listed can be typed', async ({ page }) => {
  await start(page);
  await openReview(page);
  await page.getByTestId('import-unlisted-time').click();
  await page.getByTestId('import-edit-time').fill('7 PM');
  await page.getByTestId('import-edit-save').click();
  await expect(page.getByTestId('import-step-watch')).toBeVisible();
});

test('going offline with a review open stops the save and says so', async ({ page, context }) => {
  await start(page, { review: () => receipt({ time: '19:00' }) });
  await openReview(page);
  await expect(page.getByTestId('import-save')).toBeEnabled({ timeout: 20_000 });
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByText('You’re offline. The ticket is still waiting.')).toBeVisible();
  await expect(page.getByTestId('import-save')).toBeDisabled();
  await context.setOffline(false);
});

test('a ticket handled on another device points to its show', async ({ page }) => {
  await start(page, { review: () => ({ open: false, status: 'imported', showId: SHOW.id }) });
  await openReview(page);
  await expect(page.getByText('This ticket is in your shows')).toBeVisible({ timeout: 20_000 });
  await page.getByText('View show').click();
  await page.waitForURL(`**/show/${SHOW.id}`);
});
