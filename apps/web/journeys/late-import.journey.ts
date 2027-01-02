import { expect, test } from '@playwright/test';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { baseUrl } from './stack.mjs';

/** 02A: a PDF ticket that is answered after its list was left changes nothing, and says so once. */
const answers: Record<string, { status: number; body: object; says: string; elsewhere?: boolean }> = {
  read: {
    status: 200,
    body: { result: { data: { json: { headliner: 'Somebody Else', venue_name: 'Elsewhere', date: '2030-01-01' } } } },
    says: 'Your PDF ticket wasn\'t used, because you left Import tickets.',
  },
  refused: {
    status: 503,
    body: { error: { json: { message: 'Try again soon.', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } } },
    says: 'Your PDF ticket wasn\'t read. Try again soon.',
  },
  'refused, on another page,': {
    status: 503,
    body: { error: { json: { message: 'Try again soon.', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } } },
    says: 'Your PDF ticket wasn\'t read. Try again soon.',
    elsewhere: true,
  },
  'over the daily limit': {
    status: 429,
    body: {
      error: { json: { message: 'Daily limit reached.', code: -32029, data: { code: 'TOO_MANY_REQUESTS', httpStatus: 429, dailyLimit: { limit: 'ai', resetsAt: '2030-01-01T00:00:00.000Z' } } } },
    },
    says: 'Your PDF ticket wasn\'t read. Daily limit reached.',
  },
};

for (const [answer, { status, body, says, elsewhere }] of Object.entries(answers)) {
  test(`02A a PDF ticket ${answer} after the list was left`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: baseUrl });
    await context.addCookies([{ name: SESSION_COOKIE, value: await mintSession(PERSONAS.free_user), url: baseUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let asked = 0;
    await page.route('**/api/trpc/**extractFromPdf**', async (route) => {
      asked++;
      await gate;
      const batch = new URL(route.request().url()).searchParams.has('batch');
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(batch ? [body] : body) });
    });
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
    const main = page.locator('main');
    await main.getByTestId('add-import-open').click();
    await main.getByTestId('import-pdf').setInputFiles({ name: 'ticket.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    const yes = page.getByRole('button', { name: 'Yes, use AI' });
    await expect.poll(async () => asked === 1 || (await yes.isVisible())).toBe(true);
    if (await yes.isVisible()) await yes.click();
    await expect.poll(() => asked).toBe(1);

    const toasts = page.locator('[data-sonner-toast]');
    if (elsewhere) {
      await page.getByRole('link', { name: 'Discover' }).first().click();
      await expect(page).toHaveURL(/\/discover/);
      await expect(main.getByTestId('import-list')).toHaveCount(0);
      release();
      await expect(toasts).toHaveText([says]);
      await context.close();
      return;
    }
    await main.getByTestId('import-by-hand').click();
    const artist = main.locator('#add-headliner');
    await artist.fill('Typed by hand');
    release();
    await expect(toasts).toHaveText([says]);
    await expect(artist).toBeFocused();
    await expect(artist).toHaveValue('Typed by hand');
    await expect(main.getByTestId('import-list')).toHaveCount(0);
    await context.close();
  });
}

const link = {
  read: { ...answers.read!, says: 'Your Ticketmaster link wasn\'t used, because you closed it while it loaded.' },
  refused: { ...answers.refused!, says: 'Your Ticketmaster link wasn\'t used. Ticketmaster didn’t answer. Try again in a moment.' },
  'over the daily limit': { ...answers['over the daily limit']!, says: 'Your Ticketmaster link wasn\'t used. Daily limit reached.' },
};

for (const [answer, { status, body, says }] of Object.entries(link)) {
  test(`02A a Ticketmaster link ${answer} while the list is open, and after it was left`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: baseUrl, viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: SESSION_COOKIE, value: await mintSession(PERSONAS.free_user), url: baseUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    let release!: () => void;
    let gate = Promise.resolve();
    let asked = 0;
    await page.route('**/api/trpc/**fetchTMEventByUrl**', async (route) => {
      asked++;
      await gate;
      const batch = new URL(route.request().url()).searchParams.has('batch');
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(batch ? [body] : body) });
    });
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
    const main = page.locator('main');
    await main.getByTestId('add-import-open').click();
    await main.getByRole('button', { name: /Ticketmaster link/ }).click();
    await main.getByRole('textbox', { name: 'Ticketmaster link' }).fill('https://www.ticketmaster.com/event/1234567890ABCDEF');
    const toasts = page.locator('[data-sonner-toast]');
    if (answer !== 'read') {
      // The list says why, and nothing pops up over its buttons.
      await page.keyboard.press('Enter');
      await expect(main.locator('.imp-refusal')).toBeVisible();
      await page.waitForTimeout(500);
      await expect(toasts).toHaveCount(0);
      asked = 0;
    }
    gate = new Promise<void>((resolve) => { release = resolve; });
    await page.keyboard.press('Enter');
    await expect.poll(() => asked).toBe(1);
    // Closing only the field leaves it too, and the list stays.
    await page.keyboard.press('Escape');
    release();
    await expect(toasts).toHaveText([says]);
    await expect(main.getByRole('button', { name: /Ticketmaster link/ })).toBeFocused();
    await expect(main.getByTestId('import-list')).toBeVisible();
    await main.getByRole('button', { name: /Ticketmaster link/ }).click();
    await expect(main.locator('.imp-refusal'), 'said once').toHaveCount(0);

    await toasts.waitFor({ state: 'detached', timeout: 15_000 });
    gate = new Promise<void>((resolve) => { release = resolve; });
    await main.getByRole('textbox', { name: 'Ticketmaster link' }).fill('https://www.ticketmaster.com/event/1234567890ABCDEF');
    await page.keyboard.press('Enter');
    await expect.poll(() => asked).toBe(2);
    await main.getByTestId('import-by-hand').click();
    const artist = main.locator('#add-headliner');
    await artist.fill('Typed by hand');
    release();
    await expect(toasts).toHaveText([says]);
    await expect(artist).toBeFocused();
    await expect(artist).toHaveValue('Typed by hand');
    await context.close();
  });
}

// 1280x720 at 200% zoom, where the page scrolls and the tabs are at its end, and a laptop.
for (const [width, height] of [[640, 360], [1440, 900]] as const) {
  test(`02A a refused link keeps the button you moved to in view at ${width}x${height}`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: baseUrl, viewport: { width, height } });
    await context.addCookies([{ name: SESSION_COOKIE, value: await mintSession(PERSONAS.free_user), url: baseUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/trpc/**fetchTMEventByUrl**', async (route) => {
      await gate;
      const { status, body } = answers.refused!;
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(new URL(route.request().url()).searchParams.has('batch') ? [body] : body) });
    });
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
    const main = page.locator('main');
    await main.getByTestId('add-import-open').click();
    await main.getByRole('button', { name: /Ticketmaster link/ }).press('Enter');
    await main.getByRole('textbox', { name: 'Ticketmaster link' }).fill('https://www.ticketmaster.com/event/1234567890ABCDEF');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const byHand = main.getByTestId('import-by-hand');
    await expect(byHand).toBeFocused();
    // As low as it can be and still be seen, so that the message pushes it out.
    await byHand.evaluate((button) => { button.style.scrollMarginBottom = '2px'; button.scrollIntoView({ block: 'end' }); });
    await expect(byHand).toBeInViewport({ ratio: 1 });
    release();
    await expect(main.locator('.imp-refusal')).toBeVisible();
    await expect(byHand).toBeFocused();
    await expect(byHand).toBeInViewport({ ratio: 1 });
    await context.close();
  });
}
