import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { assertSavedOnce, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, faultLog, modelAnswers, outsideCalls, setFault } from './stack.mjs';

/**
 * R0, web and server. A save is only believed once the database shows it.
 *
 * JOURNEY_FAULT=discard-save runs the ordinary save against a server that lies
 * about it. That run has to fail. The normal run includes the same lie as a
 * check that expects the failure, so it stays green.
 */

const free = PERSONAS.free_user;

async function signIn(browser: Browser, baseURL: string, persona = free): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

function comedyNight() {
  const tag = randomUUID().slice(0, 8);
  return {
    headliner: `Comic ${tag}`,
    venue: `Back Room ${tag}`,
    city: 'Oakland',
    date: '2027-09-17',
    notes: `Ask for the corner table ${tag}`,
  };
}

type Typed = Omit<ReturnType<typeof comedyNight>, 'date'> & { date: string | null };

async function typeShow(page: Page, show: Typed) {
  await page.goto('/add');
  await page.waitForLoadState('networkidle');
  await fillShow(page, show);
}

async function fillShow(page: Page, show: Typed) {
  await page.locator('.add-kind', { hasText: 'Comedy' }).first().click();
  await page.getByRole('textbox', { name: 'Artist or show', exact: true }).fill(show.headliner);
  if (show.date) await page.locator('#add-date').fill(show.date);
  else await page.getByTestId('add-date-later').check();
  await page.locator('#add-venue').fill(show.venue);
  await page.getByTestId('add-venue-use-typed').click();
  await page.locator('#add-venue-city').fill(show.city);
  await page.getByTestId('add-continue').click();
  await page.locator('#add-notes').fill(show.notes);
}

const save = (page: Page) => page.getByTestId('add-save').click();
const savedPage = (page: Page) => page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });

test.afterEach(async () => {
  modelAnswers(null);
  await setFault('none', '');
});

test('00A a manual show survives the browser it was typed in', async ({ browser, baseURL }) => {
  if (process.env.JOURNEY_FAULT === 'discard-save') await setFault('discard', 'shows.create');
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await save(page);
  await savedPage(page);
  const stored = await assertSavedOnce(free, show);

  const fresh = await signIn(browser, baseURL!);
  await fresh.goto(`/shows/${stored.id}`);
  await expect(fresh.getByRole('heading', { name: show.headliner }).first()).toBeVisible();
  await fresh.getByRole('tab', { name: 'Notes' }).click();
  const notes = fresh.getByRole('textbox', { name: 'Show notes' });
  await expect(notes).toHaveValue(show.notes);

  // Edited here, read back through a third session.
  const edited = `${show.notes}, doors at 8`;
  await notes.fill(edited);
  await expect.poll(async () => (await storedShows(free)).find((s) => s.id === stored.id)?.notes).toBe(edited);
  const again = await signIn(browser, baseURL!);
  await again.goto(`/shows/${stored.id}`);
  await again.getByRole('tab', { name: 'Notes' }).click();
  await expect(again.getByRole('textbox', { name: 'Show notes' })).toHaveValue(edited);
});

test('02A returning from Ticket emails keeps an unsaved manual show', async ({ browser, baseURL }) => {
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#add-headliner')).toHaveValue(show.headliner);

  // This entry point navigates away from Add.
  await page.getByRole('link', { name: /Ticket emails/ }).first().click();
  await page.waitForURL('**/preferences#email-forwarding');
  await expect(page.locator('#email-forwarding')).toBeVisible();
  await page.goBack();
  await page.waitForURL('**/add');

  await expect(page.locator('#add-headliner')).toHaveValue(show.headliner);
  await expect(page.locator('.add-kind', { hasText: 'Comedy' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#add-venue-city')).toHaveValue(show.city);
  await expect(page.locator('#add-venue')).toHaveValue(show.venue);
  await expect(page.locator('#add-date')).toHaveValue(show.date);
  await page.getByTestId('add-continue').click();
  await expect(page.locator('#add-notes')).toBeVisible();
  await expect(page.locator('#add-notes')).toHaveValue(show.notes);
  expect((await storedShows(free)).filter((row) => row.headliner === show.headliner)).toHaveLength(0);

  // Saving what came back makes one show, and Back from it starts a new form.
  await save(page);
  await savedPage(page);
  await assertSavedOnce(free, show);
  await page.goBack();
  await page.waitForURL('**/add');
  await expect(page.locator('#add-headliner')).toBeVisible();
  await expect(page.locator('#add-headliner')).toHaveValue('');

  // The next one is kept the same way, though this place was the saved show's.
  const next = comedyNight();
  await fillShow(page, next);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('link', { name: 'Add a show' }).first().click();
  await page.getByRole('link', { name: /Ticket emails/ }).first().click();
  await page.waitForURL('**/preferences#email-forwarding');
  await page.goBack();
  await expect(page.locator('#add-headliner')).toHaveValue(next.headliner);
});

test('02A coming back before the save was sent, whose answer is then lost, still adds one show', async ({ browser, baseURL }) => {
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  // Save looks the venue up first. Leave and come back during that.
  await page.route('**/api/trpc/**enrichment.geocodeVenue**', () => {});
  const lookup = page.waitForRequest('**/api/trpc/**enrichment.geocodeVenue**');
  await setFault('drop-ack', 'shows.create');
  await save(page);
  await lookup;
  await page.locator('a.topbar__link[href="/shows"]').click();
  await page.waitForURL('**/shows**');
  await page.goBack();
  await expect(page.getByTestId('add-save')).toBeDisabled();
  await expect(page.getByText('Save unconfirmed')).toBeVisible({ timeout: 20_000 });
  await assertSavedOnce(free, show);
  await page.unroute('**/api/trpc/**enrichment.geocodeVenue**');
  await save(page);
  await savedPage(page);
  await assertSavedOnce(free, show);
});

for (const back of ['while it is being saved', 'after it was saved']) {
  test(`02A leaving during a save and coming back ${back} adds one show`, async ({ browser, baseURL }) => {
    const show = comedyNight();
    const page = await signIn(browser, baseURL!);
    await typeShow(page, show);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/trpc/**shows.create**', async (route) => {
      await held;
      await route.continue();
    });
    const sent = page.waitForRequest('**/api/trpc/**shows.create**');
    await save(page);
    await sent;
    await page.locator('a.topbar__link[href="/shows"]').click();
    await page.waitForURL('**/shows**');
    if (back === 'after it was saved') {
      release();
      await savedPage(page);
      await page.goBack();
      await page.waitForURL(/\/shows(\?|$)/);
      await page.goBack();
      await expect(page.locator('#add-headliner')).toBeVisible();
      await expect(page.locator('#add-headliner')).toHaveValue('');
    } else {
      await page.goBack();
      await expect(page.locator('#add-notes')).toHaveValue(show.notes);
      await expect(page.getByTestId('add-save')).toBeDisabled();
      release();
      await savedPage(page);
    }
    await assertSavedOnce(free, show);
  });
}

test('02A a typed show is still there after every way through Import', async ({ browser, baseURL }) => {
  // It waits up to 20 seconds for the page to notice the email.
  test.setTimeout(75_000);
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await page.getByRole('button', { name: 'Back', exact: true }).click();

  const open = (source: string) => page.getByRole('region', { name: 'Import from' }).getByRole('button', { name: source }).click();
  const list = page.getByRole('heading', { name: 'Import tickets' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const artist = page.locator('#add-headliner');
  const openList = async () => {
    await page.getByTestId('add-import-open').click();
    await expect(list).toBeFocused();
    await expect(artist).toBeHidden();
  };

  const shots = process.env.IMPORT_SHOTS;
  const shoot = async (name: string) => {
    if (!shots) return;
    for (const [size, width, height] of [['desktop', 1440, 960], ['phone', 390, 844], ['ipad', 820, 1180], ['small', 320, 674]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${shots}/${size}-${name}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  // A link half typed, then by hand.
  await openList();
  await shoot('import-list');
  await open('Ticketmaster link');
  await page.getByRole('textbox', { name: 'Ticketmaster link' }).fill('https://www.ticketmaster.com/');
  await page.keyboard.press('Escape');
  await button('Enter details by hand').click();
  await expect(artist).toHaveValue(show.headliner);

  // Into a page of its own and straight back to the form, each way.
  for (const [source, title] of [['Scan a flyer', 'Scan a flyer'], ['Apple Wallet', 'Import from Wallet']] as const) {
    await openList();
    await open(source);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    if (source === 'Apple Wallet') await shoot('import-wallet');
    await button('Enter details by hand').click();
    await expect(artist).toHaveValue(show.headliner);
  }
  // Back goes one page at a time, and so does the browser's.
  await openList();
  await open('Forward an email');
  await expect(page.getByRole('heading', { name: 'Forward an email' })).toBeVisible();
  await button('Back').click();
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(artist).toHaveValue(show.headliner);

  // Forwarding has its own yes, and the address is there right after it.
  await openList();
  await open('Forward an email');
  await expect(page.getByTestId('forwarding-address')).toHaveCount(0);
  await shoot('import-forward');
  await button('Turn on forwarding').click();
  await expect(page.getByTestId('forwarding-address')).toContainText('@');
  await shoot('import-address');

  // A ticket that arrives now: its review leads back here, and Close to the form.
  const musical = `Musical ${randomUUID().slice(0, 8)}`;
  modelAnswers({
    headliner: musical, production_name: musical, venue_name: 'Berkeley Playhouse', venue_city: 'Berkeley', venue_state: 'CA',
    date: '2027-09-18', time: '19:00', seat: 'Row C, Seat 4', price: '$48.00', ticket_count: 2, kind_hint: 'theatre', confidence: 'high',
  });
  const address = (await page.getByTestId('forwarding-address').textContent())!;
  await deliverEmail(address, { subject: 'Your order confirmation', body: 'Your order is confirmed. You have 2 tickets.\nSection A, Row C, Seat 4. Total $48.00' });
  const ticket = page.getByRole('button', { name: musical });
  await ticket.click({ timeout: 30_000 });
  await expect(page.getByTestId('ticket-review')).toBeVisible();
  await button('Back').click();
  await ticket.click();
  await button('Close').click();
  await expect(artist).toHaveValue(show.headliner);
  await openList();
  await open('Forward an email');
  await button('Enter manually').click();

  await expect(page.locator('#add-headliner')).toHaveValue(show.headliner);
  await expect(page.locator('#add-venue')).toHaveValue(show.venue);
  await expect(page.locator('#add-date')).toHaveValue(show.date);
  await page.getByTestId('add-continue').click();
  await expect(page.locator('#add-notes')).toHaveValue(show.notes);
  await save(page);
  await savedPage(page);
  await assertSavedOnce(free, show);
});

test('00B control: a server that lies about saving is caught', async ({ browser, baseURL }) => {
  await setFault('discard', 'shows.create');
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await save(page);
  // The page believes it, as it would in real life.
  await savedPage(page);
  expect(await faultLog()).toContainEqual({ procedure: 'shows.create', mode: 'discard' });
  await expect(assertSavedOnce(free, show)).rejects.toThrow(/LOST OR DUPLICATED SAVE.*found 0/);
});

test('00B a lost reply and a second Save leave one show', async ({ browser, baseURL }) => {
  await setFault('drop-ack', 'shows.create');
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await save(page);
  await expect(page.getByText('Save unconfirmed')).toBeVisible();

  // The server did commit it; only the answer was lost.
  const committed = await assertSavedOnce(free, show);
  expect((await faultLog()).at(-1)).toMatchObject({ mode: 'drop-ack', upstreamStatus: 200 });

  await save(page);
  await savedPage(page);
  const stored = await assertSavedOnce(free, show);
  expect(stored.id).toBe(committed.id);
});

test('00B what is typed after a lost reply is saved by the next try', async ({ browser, baseURL }) => {
  await setFault('drop-ack', 'shows.create');
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await save(page);
  await expect(page.getByText('Save unconfirmed')).toBeVisible();
  const committed = await assertSavedOnce(free, show);

  const later = { ...show, notes: `${show.notes}, and bring cash` };
  await page.locator('#add-notes').fill(later.notes);
  await save(page);
  await savedPage(page);
  const stored = await assertSavedOnce(free, later);
  expect(stored.id).toBe(committed.id);
});

test('00B a retry leaves what another device changed since', async ({ browser, baseURL }) => {
  test.slow();
  const unconfirmed = async () => {
    await setFault('drop-ack', 'shows.create');
    const show = comedyNight();
    const page = await signIn(browser, baseURL!);
    await typeShow(page, show);
    await page.getByTestId('add-have-tickets').check();
    await page.locator('#add-seat').fill('GA');
    await save(page);
    await expect(page.getByText('Save unconfirmed')).toBeVisible();
    await expect(page.locator('[data-sonner-toast]'), 'the form says it, once').toHaveCount(0);
    const { id } = await assertSavedOnce(free, { ...show, state: 'ticketed', seat: 'GA' });

    // A newer note, from another device, while that form is still open.
    const newer = `Meet at the side door, ${show.headliner}`;
    const desktop = await signIn(browser, baseURL!);
    await desktop.goto(`/shows/${id}`);
    await desktop.getByRole('tab', { name: 'Notes' }).click();
    await desktop.getByRole('textbox', { name: 'Show notes' }).fill(newer);
    await expect.poll(async () => (await storedShows(free)).find((s) => s.id === id)?.notes).toBe(newer);
    return { show: { ...show, notes: newer, state: 'ticketed' }, page, id };
  };

  // Nothing changed here.
  const control = await unconfirmed();
  await save(control.page);
  await savedPage(control.page);
  expect((await assertSavedOnce(free, { ...control.show, seat: 'GA' })).id).toBe(control.id);

  // Only the seat changed here.
  const seat = await unconfirmed();
  await seat.page.locator('#add-seat').fill('FLOOR');
  await save(seat.page);
  await savedPage(seat.page);
  expect((await assertSavedOnce(free, { ...seat.show, seat: 'FLOOR' })).id).toBe(seat.id);

  // The note changed in both places: the newer one stays, and the page says so.
  const clash = await unconfirmed();
  await clash.page.locator('#add-notes').fill('Meet outside');
  await save(clash.page);
  await expect(clash.page.getByText('We kept the newer note already on this show')).toBeVisible();
  await assertSavedOnce(free, { ...clash.show, seat: 'GA' });
});

test('00B a changed answer about the night or the ticket also lands', async ({ browser, baseURL }) => {
  test.slow();
  const ticketed = async () => {
    await setFault('drop-ack', 'shows.create');
    const show = comedyNight();
    const page = await signIn(browser, baseURL!);
    await typeShow(page, show);
    await page.getByTestId('add-have-tickets').check();
    await page.locator('#add-seat').fill('C 12');
    await save(page);
    await expect(page.getByText('Save unconfirmed')).toBeVisible();
    const { id } = await assertSavedOnce(free, { ...show, state: 'ticketed', seat: 'C 12' });
    return { show, page, id };
  };

  // No tickets after all.
  const unticked = await ticketed();
  await unticked.page.getByTestId('add-have-tickets').uncheck();
  await save(unticked.page);
  await savedPage(unticked.page);
  const watch = await assertSavedOnce(free, { ...unticked.show, state: 'watching', seat: null });
  expect(watch.id).toBe(unticked.id);

  // Not that night, and not decided yet; the name was wrong too.
  const undated = await ticketed();
  const renamed = `${undated.show.headliner} Jr`;
  await undated.page.getByRole('button', { name: 'Back', exact: true }).click();
  await undated.page.locator('#add-headliner').fill(renamed);
  await undated.page.getByTestId('add-date-later').check();
  await undated.page.getByTestId('add-quick-save').click();
  await savedPage(undated.page);
  const later = await assertSavedOnce(free, {
    ...undated.show, headliner: renamed, date: null, state: 'watching', seat: null,
  });
  expect(later.id).toBe(undated.id);

  // Another night, with its own start.
  const moved = await ticketed();
  await moved.page.getByRole('button', { name: 'Back', exact: true }).click();
  await moved.page.locator('#add-date').fill('2027-09-18');
  await moved.page.locator('#add-time').fill('21:15');
  await moved.page.getByTestId('add-quick-save').click();
  await savedPage(moved.page);
  const other = await assertSavedOnce(free, {
    ...moved.show, date: '2027-09-18', state: 'ticketed', seat: 'C 12', start_time: '21:15',
  });
  expect(other.id).toBe(moved.id);
});

test('01A a run saved before picking a night comes back without a date', async ({ browser, baseURL }) => {
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, { ...show, date: null });
  await save(page);
  await savedPage(page);
  const stored = await assertSavedOnce(free, { ...show, date: null });
  expect(stored.state).toBe('watching');

  const fresh = await signIn(browser, baseURL!);
  await fresh.goto('/shows?view=upcoming');
  await expect(fresh.getByText(show.headliner).first()).toBeVisible();
});

test('00B a save that never arrived says so and keeps what was typed', async ({ browser, baseURL }) => {
  await setFault('reject', 'shows.create');
  const show = comedyNight();
  const page = await signIn(browser, baseURL!);
  await typeShow(page, show);
  await save(page);
  await expect(page.getByText('Save unconfirmed')).toBeVisible();
  expect((await storedShows(free)).filter((s) => s.headliner === show.headliner)).toEqual([]);

  await expect(page.locator('#add-notes')).toHaveValue(show.notes);
  const later = { ...show, notes: `${show.notes}, and bring cash` };
  await page.locator('#add-notes').fill(later.notes);
  await save(page);
  await savedPage(page);
  await assertSavedOnce(free, later);
  await expect(page.getByText('We kept the newer')).toHaveCount(0);
});

test('00C another account sees none of it', async ({ browser, baseURL }) => {
  const [show] = await storedShows(free);
  const other = await signIn(browser, baseURL!, PERSONAS.other_user);
  await other.goto(`/shows/${show.id}`);
  await expect(other.getByText(show.headliner)).toHaveCount(0);
  const answer = await other.request.get(
    `/api/trpc/shows.detail?input=${encodeURIComponent(JSON.stringify({ json: { showId: show.id } }))}`,
  );
  expect(answer.status()).toBe(404);
  expect(await answer.text()).not.toContain(show.headliner);
});

test('the health answer says which version is running', async ({ request }) => {
  const health = (await (await request.get('/api/health/ready')).json()) as { revision?: string };
  expect(health.revision).toBe('journey');
});

test('nothing unexpected was called outside', () => {
  expect(outsideCalls().filter((call) => !call.known)).toEqual([]);
});

async function openImportForKeyboard(page: Page, largeText = false) {
  // As in typeShow, let the initial Add render settle. ImportFrame then
  // moves focus to the heading on mount, before we choose a source.
  await page.goto('/add', { waitUntil: 'networkidle' });
  if (largeText) await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const opener = page.locator('main').getByTestId('add-import-open');
  await expect(opener).toHaveCount(1);
  await opener.click();
  await expect(page.getByRole('heading', { name: 'Import tickets' })).toBeFocused();
}

test('02A Escape from a link returns to its Import button', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  await openImportForKeyboard(page);
  const link = page.getByRole('button', { name: /Ticketmaster link/ });
  await link.press('Enter');
  const field = page.getByRole('textbox', { name: 'Ticketmaster link' });
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
  await expect(link).toBeFocused();
});

async function expectExposed(page: Page, destination: Locator) {
  await expect(destination).toBeFocused();
  await expect(page.getByTestId('bottom-bar')).toBeVisible();
  // Visibility alone includes controls under the tabs. Let the refusal's scroll
  // effect run, then hit-test without an action that could scroll the button back.
  await expect.poll(() => destination.evaluate(async (button) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const { top, bottom, left, width } = button.getBoundingClientRect();
    const tabs = document.querySelector('[data-testid="bottom-bar"]')!.getBoundingClientRect().top;
    const exposed = [top + 1, (top + bottom) / 2, bottom - 1].every((y) =>
      button.contains(document.elementFromPoint(left + width / 2, y)));
    const focused = button === document.activeElement;
    if (focused && exposed && top >= 0 && bottom <= tabs) return 'exposed';
    return { top, bottom, tabs, exposed, focused };
  }), { timeout: 2000 }).toBe('exposed');
}

for (const [source, move, width] of [
  ['Fill in', null, 320],
  ['link field', null, 320],
  ['PDF ticket', null, 320],
  ['Fill in', 'Scan a flyer', 320],
  ['Fill in', 'Enter details by hand', 320],
  ['Fill in', 'Scan a flyer', 390],
  ['Fill in', 'Enter details by hand', 390],
] as const) {
  const title = move ? `late refusal keeps ${move} exposed at ${width}px` : `keyboard retry from ${source} after refusal`;
  test(`02A ${title}`, async ({ browser, baseURL }) => {
    const page = await signIn(browser, baseURL!);
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await openImportForKeyboard(page, width === 320);
    const destination = move && page.getByRole('button', { name: move });

    const pdf = source === 'PDF ticket';
    const procedure = pdf ? 'enrichment.extractFromPdf' : 'enrichment.fetchTMEventByUrl';
    const field = page.getByRole('textbox', { name: 'Ticketmaster link' });
    const submit = page.getByRole('button', { name: /^(Fill in|Loading…)/ });
    const picker = page.getByRole('button', { name: /PDF ticket/ });
    const target = pdf ? picker : source === 'Fill in' ? submit : field;
    const error = page.locator('.imp-error[role=alert]');
    // Hold the first request until focus has been checked, then let the
    // journey proxy refuse each attempt before any external service runs.
    const before = (await faultLog()).length;
    await setFault('reject', procedure, move ? 1 : 2);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let attempts = 0;
    await page.route(`**/api/trpc/**${procedure}**`, async (route) => {
      attempts++;
      await gate;
      await route.continue();
    });
    const choose = async () => {
      const [file] = await Promise.all([page.waitForEvent('filechooser', { timeout: 4000 }), page.keyboard.press('Enter')]);
      await file.setFiles({ name: 'ticket.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    };
    try {
      if (pdf) {
        await picker.focus();
        await expect(picker).toBeFocused();
        await choose();
        const yes = page.getByRole('button', { name: 'Yes, use AI' });
        await expect.poll(async () => attempts === 1 || await yes.isVisible()).toBe(true);
        if (await yes.isVisible()) await yes.click();
      } else {
        await page.getByRole('button', { name: /Ticketmaster link/ }).press('Enter');
        await field.fill('https://www.ticketmaster.com/event/1234567890ABCDEF');
        if (source === 'Fill in') await page.keyboard.press('Tab');
        await expect(target).toBeFocused();
        await page.keyboard.press('Enter');
      }
      await expect.poll(() => attempts).toBe(1);
      if (pdf) await expect(picker).toHaveAttribute('aria-busy', 'true');
      else await expect(submit).toHaveText('Loading…');
      await expect.soft(target).toBeFocused({ timeout: 1000 });
      if (destination) {
        if (move === 'Scan a flyer') {
          for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Tab');
        } else await page.keyboard.press('Tab');
        await expectExposed(page, destination);
      }
    } finally {
      release();
    }
    await expect(error).toBeVisible();
    if (destination) {
      await expectExposed(page, destination);
      // Use the current focus. A locator press could refocus the destination.
      const activation = await destination.evaluateHandle((button) => {
        const observed = { clicks: 0 };
        button.addEventListener('click', () => { observed.clicks++; });
        return observed;
      });
      await page.keyboard.press('Enter');
      if (move === 'Scan a flyer') {
        await expect(page.getByRole('heading', { name: 'Scan a flyer' })).toBeVisible();
      } else {
        await expect(page.getByTestId('import-list')).toBeHidden();
        await expect(page.locator('#add-headliner')).toBeVisible();
      }
      expect(await activation.jsonValue()).toEqual({ clicks: 1 });
      await activation.dispose();
      expect(attempts).toBe(1);
      expect((await faultLog()).slice(before)).toEqual([{ mode: 'reject', procedure }]);
      return;
    }
    await expect.soft(error).toBeInViewport({ ratio: 1, timeout: 1500 });
    await expect.soft(target).toBeFocused({ timeout: 1000 });
    // A locator press would silently repair lost focus.
    expect(attempts).toBe(1);
    const [reply] = await Promise.all([
      page.waitForResponse((response) => response.url().includes(procedure), { timeout: 6000 }),
      pdf ? choose() : page.keyboard.press('Enter'),
    ]);
    expect(reply.status()).toBe(503);
    await expect.poll(async () => (await faultLog()).slice(before)).toEqual([
      { mode: 'reject', procedure }, { mode: 'reject', procedure },
    ]);
    await expect(error).toBeVisible();
    expect(attempts).toBe(2);
  });
}
