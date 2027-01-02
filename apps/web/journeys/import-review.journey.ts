import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { listProduction, savedPerformances, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, modelAnswers, runJob } from './stack.mjs';

/**
 * 02A and 02B on the review page: a receipt for a day with two showings asks
 * which one, changes nothing until it is told, and then the show that was
 * watched has the ticket, its note and one payment.
 */

// Not the account receipt.journey.ts forwards to: each expects only its own tickets.
const fan = PERSONAS.lifetime_user;
const shots = process.env.IMPORT_SHOTS;
const body = 'Your order is confirmed. You have 2 tickets.\nSection A, Row C, Seat 4. Total $48.00';

test.afterEach(() => modelAnswers(null));

test('02B a receipt with no start time asks, and 02A the evening becomes the ticket once', async ({ browser, baseURL, request }) => {
  // Three sessions, four receipts and two fresh reads on the shared worker.
  test.setTimeout(60_000);
  const title = shots ? 'Come From Away' : `Musical ${randomUUID().slice(0, 8)}`;
  const date = addDays(todayInTimeZone('America/Los_Angeles'), 52);
  const [venue, city] = ['Berkeley Playhouse', 'Berkeley'];
  await listProduction(title, [`${date} 13:00`, `${date} 19:00`]);
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  const headers = { authorization: `Bearer ${await mintSession(fan)}`, cookie: `${SESSION_COOKIE}=` };
  const call = async (procedure: string, json: object = {}) => {
    const answer = await request.post(`/api/trpc/${procedure}`, { headers, data: { json } });
    expect(answer.status(), await answer.text()).toBe(200);
    return (await answer.json()).result.data.json;
  };
  const pending = async () => {
    const answer = await request.get('/api/trpc/emailForwarding.pending', { headers });
    return (await answer.json()).result.data.json.tickets as { id: string }[];
  };
  const session = async (): Promise<Page> => {
    const context = await browser.newContext({ baseURL });
    await context.addCookies([
      { name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
    return context.newPage();
  };
  const shoot = async (page: Page, name: string) => {
    if (!shots) return;
    for (const [size, width, height] of [['desktop', 1440, 960], ['phone', 390, 844], ['ipad', 820, 1180]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${shots}/${size}-${name}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  /** The saved shows of this production that day, the watched one first. */
  const stored = async () => {
    const ids = (await savedPerformances(fan, title)).map((s) => s.id as string);
    return (await storedShows(fan)).filter((s) => ids.includes(s.id) && s.date === date);
  };
  const notes = 'Meet Maya at the fountain.';
  const showId = randomUUID();
  await call('shows.create', {
    id: showId, kind: 'theatre', headliner: { name: title }, productionName: title,
    venue: { name: venue, city, country: 'US' }, date, notes, hasTickets: false,
    sourceRefs: { startTime: '19:00' },
  });
  const { address } = await call('emailForwarding.enable');
  const receipt = {
    headliner: title, production_name: title, venue_name: venue, venue_city: city, venue_state: 'CA',
    date, time: null, seat: 'Orchestra, Row C, Seat 4', price: '$48.00', ticket_count: 2, kind_hint: 'theatre', confidence: 'high',
  };
  const forward = async (answer: object) => {
    const before = new Set((await pending()).map((t) => t.id));
    modelAnswers(answer);
    await deliverEmail(address, { subject: 'Your order confirmation', body, id: randomUUID() });
    const [ticket] = (await pending()).filter((t) => !before.has(t.id));
    return ticket!.id;
  };

  const page = await session();
  await forward(receipt);
  await page.goto('/preferences#email-forwarding');
  await page.getByRole('link', { name: `Review ${title}` }).first().click();
  await expect(page.getByRole('heading', { name: 'Which performance?' })).toBeVisible();
  const go = page.getByRole('button', { name: 'Review tickets' });
  await expect(go).toBeDisabled();
  await page.getByText('7 PM', { exact: false }).last().click();
  await shoot(page, 'time');
  await go.click();
  await expect(page.getByRole('heading', { name: 'Review tickets' })).toBeVisible();
  await expect(page.getByText(notes)).toBeVisible();
  await shoot(page, 'receipt');

  // Corrected before it is saved, and nothing is saved yet.
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Total paid for all').fill('4x');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await expect(page.getByText('Total cost must be 0 or more', { exact: false })).toBeVisible();
  await page.getByLabel('Total paid for all').fill('52');
  await shoot(page, 'edit');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await expect(page.getByText('$52.00')).toBeVisible();
  expect(await stored()).toMatchObject([{ id: showId, state: 'watching', seat: null }]);

  await page.getByRole('button', { name: 'Update my show' }).click();
  await page.waitForURL(`**/shows/${showId}`);
  const ticket = { id: showId, venue, state: 'ticketed', seat: 'Orchestra, Row C, Seat 4', price_paid: '52.00', ticket_count: 2, notes };
  expect(await stored()).toMatchObject([ticket]);

  // The same email again says another price: the correction stays.
  const again = await session();
  await again.goto(`/add/import/${await forward({ ...receipt, time: '19:00' })}`);
  await expect(again.getByRole('heading', { name: 'Keep what you saved?' })).toBeVisible();
  await shoot(again, 'differs');
  await again.getByRole('button', { name: 'This is a different show' }).click();
  await expect(again.getByRole('heading', { name: 'Add a separate show?' })).toBeVisible();
  await again.getByRole('button', { name: 'Back' }).click();
  await again.getByRole('button', { name: 'Keep my details' }).click();
  await again.waitForURL(`**/shows/${showId}`);
  expect(await stored()).toMatchObject([ticket]);

  // The matinee is its own show.
  await again.goto(`/add/import/${await forward({ ...receipt, time: '13:00', seat: 'Row M, Seat 1' })}`);
  await expect(again.getByRole('heading', { name: 'Add a separate show?' })).toBeVisible();
  await shoot(again, 'separate');
  await again.getByRole('button', { name: 'Add separate show' }).click();
  await expect.poll(async () => (await stored()).length).toBe(2);
  const both = await stored();
  expect(both.find((s) => s.id === showId)).toMatchObject(ticket);
  const matinee = both.find((s) => s.id !== showId)!;
  expect(matinee).toMatchObject({ state: 'ticketed', seat: 'Row M, Seat 1' });

  // A receipt can carry a start time without a linked performance. Open both
  // from Shows in a fresh session so the review page cannot supply the time.
  const fresh = await session();
  const reopen = async (id: string, time: RegExp, seat: string) => {
    await fresh.goto('/shows?view=upcoming');
    const rows = fresh.getByRole('main').locator('.show-row').filter({ hasText: title });
    await expect(rows).toHaveCount(2);
    // While the page streams in, React holds a hidden copy of the rows.
    await rows.and(fresh.locator(`[data-show-id="${id}"]`)).locator('.show-row__date').filter({ visible: true }).click();
    await fresh.waitForURL(`**/shows/${id}`);
    const hero = fresh.getByTestId('show-hero');
    await expect(hero.getByText(time)).toBeVisible();
    await expect(hero.getByText(seat, { exact: true })).toBeVisible();
  };
  await reopen(showId, /\b7 PM\b/, ticket.seat);
  await reopen(matinee.id, /\b1 PM\b/, 'Row M, Seat 1');

  // Saved on the phone while the page was open: it asks again instead of adding a second show.
  const next = addDays(date, 1);
  await again.goto(`/add/import/${await forward({ ...receipt, date: next, time: '19:00' })}`);
  await expect(again.getByRole('button', { name: 'Add to my shows' })).toBeEnabled();
  await call('shows.create', {
    id: randomUUID(), kind: 'theatre', headliner: { name: title }, productionName: title,
    venue: { name: venue, city, country: 'US' }, date: next, hasTickets: false, sourceRefs: { startTime: '19:00' },
  });
  await again.getByRole('button', { name: 'Add to my shows' }).click();
  await expect(again.getByText('Check it again.', { exact: false })).toBeVisible();
  await expect(again.getByRole('button', { name: 'Update my show' })).toBeEnabled();
  expect((await storedShows(fan)).filter((s) => s.date === next && s.state === 'ticketed')).toEqual([]);
});
