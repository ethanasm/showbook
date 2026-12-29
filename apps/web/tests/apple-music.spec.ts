/**
 * Apple Music from end to end: the real pages, server and database, with a
 * made-up Apple account behind them (tests/fake-apple-music). Each test ends by
 * looking at what the app did to that account.
 *
 * apple-music-connect.spec.ts covers what can go wrong in Apple's sign-in
 * window; packages/api's apple-music.integration.test.ts the server's rules.
 */

import { test, expect, type Page } from '@playwright/test';
import { loginAsEmptyWorker, workerIndex } from './helpers/auth';
import { FakeApple, mutate } from './helpers/fake-apple';

const RADIOHEAD = (name: string) => ({ name, artist: 'Radiohead' });

/**
 * A seeded account for each test here: connecting is limited to 20 calls a
 * minute per account, which one shared by the whole file would come close to.
 */
const accountIndex = () =>
  (test.info().project.name === 'mobile' ? 20_000 : 10_000) +
  test.info().line * 10 +
  workerIndex();

test.beforeEach(async ({ page }) => {
  const seeded = await page.request.get(`/api/test/seed?worker=${accountIndex()}`);
  expect(seeded.ok(), await seeded.text()).toBe(true);
  await page.goto(`/api/test/login?worker=${accountIndex()}`);
  await page.waitForURL('**/home');
});

test.afterEach(async ({ page }) => {
  await mutate(page, 'account.setMusicService', { service: 'appleMusic', on: true });
  await mutate(page, 'account.setAppleMusicPlaylistsPublic', { on: false });
  await mutate(page, 'appleMusic.disconnect');
});

/** Connect without the pages, for tests about something else. */
async function connect(page: Page, apple: FakeApple) {
  const { origin } = new URL(page.url());
  const response = await page.request.post('/api/apple-music/connect', {
    headers: { origin },
    data: { userToken: apple.token },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

/** The seeded past show with a setlist of ten songs. */
async function openPastShow(page: Page, tab: 'overview' | 'setlist') {
  const response = await page.request.get('/api/test/show-id', {
    params: {
      worker: accountIndex(),
      headliner: 'Radiohead',
      venueName: 'Madison Square Garden',
      state: 'past',
    },
  });
  const { id } = (await response.json()) as { id: string };
  await page.goto(`/shows/${id}?tab=${tab}`);
  return id;
}

const playlistButton = (page: Page) => page.getByTestId('hype-card-heard-apple-music');
const playlistStatus = (page: Page) => page.getByTestId('hype-card-heard-status');

/** Go through the connect window that `open` opens. */
async function connectInWindow(page: Page, open: () => Promise<void>) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), open()]);
  const closed = popup.waitForEvent('close');
  await popup.getByRole('button', { name: 'Continue to Apple' }).click();
  await closed;
}

test('connecting from a show makes the playlist, and the button opens it from then on', async ({
  page,
  context,
}) => {
  const apple = await FakeApple.create();
  await apple.signInFrom(context);
  await openPastShow(page, 'setlist');

  await playlistButton(page).click();
  await connectInWindow(page, () => page.getByTestId('apple-music-connect-button').click());
  await expect(playlistStatus(page)).toHaveText('Created — 8 of 10 found on Apple Music');
  await expect(playlistButton(page)).toHaveAttribute('data-existing', 'true');

  // In show order, with neither the karaoke version nor the cover of it.
  const { playlists } = await apple.read();
  expect(playlists).toHaveLength(1);
  expect(playlists[0]).toMatchObject({
    name: 'I Heard: Radiohead @ Madison Square Garden · 2024-06-15',
    tracks: ['100', '101', '102', '103', '104', '105', '106', '107'],
  });

  await page.reload();
  await expect(playlistButton(page)).toHaveAttribute('data-existing', 'true');
  await context.route('https://music.apple.com/**', (route) => route.fulfill({ body: 'Apple' }));
  const [opened] = await Promise.all([
    context.waitForEvent('page'),
    playlistButton(page).click(),
  ]);
  await opened.waitForURL(`https://music.apple.com/library/playlist/${playlists[0]!.id}`);
  expect((await apple.read()).playlists).toHaveLength(1);
});

test('a tap before the page has loaded the connection still makes the playlist', async ({ page }) => {
  const apple = await FakeApple.create();
  await connect(page, apple);
  let answer = () => {};
  const tapped = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/appleMusic\.connectionStatus/, async (route) => {
    await tapped;
    await route.continue();
  });
  let asked = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('appleMusic.createPlaylist')) asked += 1;
  });
  await openPastShow(page, 'setlist');
  await playlistButton(page).click();
  await playlistButton(page).click();
  answer();
  await expect(playlistStatus(page)).toContainText('Created');
  expect(asked).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a connection that could not be read is left to the server', async ({ page }) => {
  const apple = await FakeApple.create();
  await connect(page, apple);
  await page.route(/appleMusic\.connectionStatus/, (route) => route.abort());
  await openPastShow(page, 'setlist');
  await playlistButton(page).click();
  await expect(playlistStatus(page)).toContainText('Created', { timeout: 20_000 });
});

test('a past show counts the songs already in the library, and saves one', async ({ page }) => {
  const apple = await FakeApple.create({
    songs: [RADIOHEAD('Nude'), RADIOHEAD('All I Need (Live)'), RADIOHEAD('Creep')],
  });
  await connect(page, apple);
  const id = await openPastShow(page, 'overview');
  const ring = page.getByTestId('fan-loyalty-ring');
  await expect(ring).toContainText('2');
  await expect(ring).toContainText('10');

  await page.goto(`/shows/${id}?tab=setlist`);
  const rail = page.getByTestId('discovered-rail');
  await expect(rail.getByTestId('discovered-row')).toHaveCount(6);
  await expect(rail.getByTestId('discovered-rail-saved-summary')).toContainText('2 songs');
  await rail.getByRole('button', { name: 'Save Reckoner to your Apple Music library' }).click();
  await expect(rail.getByTestId('discovered-row')).toHaveCount(5);
  await expect
    .poll(async () => (await apple.read()).songs)
    .toContainEqual(expect.objectContaining(RADIOHEAD('Reckoner')));

  await page.reload();
  await expect(rail.getByTestId('discovered-rail-saved-summary')).toContainText('3 songs');
});

test('Discover offers library artists to follow or hide', async ({ page }) => {
  const apple = await FakeApple.create({
    artists: ['Various Artists', 'Apple Fixture Band', 'Radiohead', 'Another Fixture Band'],
  });
  await connect(page, apple);
  await page.goto('/discover?tab=artists');
  const cards = page.getByTestId('apple-music-follow-rail-card');
  // The one Showbook knows comes first; "Various Artists" isn't one.
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText('Radiohead');

  await page.getByRole('button', { name: 'Follow Radiohead' }).click();
  await page.getByRole('button', { name: 'Hide Apple Fixture Band' }).click();
  await expect(cards).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Another Fixture Band');
});

test('Preferences connects, imports artists and disconnects', async ({ page, context }) => {
  // More than one page of them, so the list has to follow Apple's links.
  const apple = await FakeApple.create({
    artists: [...Array.from({ length: 120 }, (_, i) => `Fixture Artist ${i}`), 'Radiohead'],
  });
  await apple.signInFrom(context);
  await page.goto('/preferences');
  await connectInWindow(page, () =>
    page.getByRole('button', { name: 'Connect Apple Music' }).click(),
  );
  await page.getByRole('checkbox', { name: 'Radiohead' }).click();
  await page.getByRole('button', { name: 'Import 1 artist' }).click();
  await page.waitForURL('**/discover?tab=artists');
  await page.goto('/artists');
  await expect(page.getByText('Radiohead').first()).toBeVisible();

  await page.goto('/preferences');
  await page.getByRole('button', { name: 'Disconnect Apple Music' }).click();
  await expect(page.getByRole('button', { name: 'Connect Apple Music' })).toBeVisible();
  const before = (await apple.read()).requests.length;
  await openPastShow(page, 'overview');
  await expect(page.getByTestId('fan-loyalty-ring-disconnected')).toBeVisible();
  expect((await apple.read()).requests).toHaveLength(before);
});

test('the switch hides Apple Music and keeps the connection', async ({ page }) => {
  const apple = await FakeApple.create();
  await connect(page, apple);
  await page.goto('/preferences');
  const toggle = page.getByRole('switch', { name: 'Use Apple Music' });
  const disconnect = page.getByRole('button', { name: 'Disconnect Apple Music' });
  await expect(disconnect).toBeVisible();
  await toggle.click();
  await expect(disconnect).toHaveCount(0);
  await openPastShow(page, 'setlist');
  await expect(page.getByTestId('show-detail-page')).toContainText('Bodysnatchers');
  await expect(playlistButton(page)).toHaveCount(0);

  await page.goto('/preferences');
  await toggle.click();
  await expect(disconnect).toBeVisible();
});

test('playlists are private until the setting makes new ones public', async ({ page, context }) => {
  const apple = await FakeApple.create();
  await connect(page, apple);
  await page.goto('/preferences');
  const toggle = page.getByRole('switch', { name: 'Make my playlists public on Apple Music' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeEnabled();
  await page.reload();
  await expect(toggle).toBeChecked();

  await openPastShow(page, 'setlist');
  await playlistButton(page).click();
  await expect(playlistButton(page)).toHaveAttribute('data-existing', 'true');
  const { globalId } = (await apple.read()).playlists[0]!;
  expect(globalId).toMatch(/^pl\.u-/);
  await context.route('https://music.apple.com/**', (route) => route.fulfill({ body: 'Apple' }));
  const [opened] = await Promise.all([
    context.waitForEvent('page'),
    playlistButton(page).click(),
  ]);
  await opened.waitForURL(`https://music.apple.com/us/playlist/${globalId}`);
});

test("the phone app's hand-off connects only the account that asked", async ({ page, browser }) => {
  const apple = await FakeApple.create();
  const { ticket } = await mutate<{ ticket: string }>(page, 'appleMusic.startMobileConnect');
  // The phone's browser: no Showbook session.
  const phone = await browser.newContext();
  await apple.signInFrom(phone);
  const connectPage = await phone.newPage();
  await connectPage.goto(`${new URL(page.url()).origin}/connect/apple-music#ticket=${ticket}`);
  await connectPage.getByRole('button', { name: 'Continue to Apple' }).click();
  const link = connectPage.getByRole('link', { name: 'Open Showbook' });
  const href = new URL((await link.getAttribute('href'))!);
  expect(href.protocol).toBe('showbook:');
  const claim = href.searchParams.get('claim')!;
  expect(claim).not.toContain(apple.token);
  await phone.close();

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await loginAsEmptyWorker(otherPage);
  await expect(mutate(otherPage, 'appleMusic.finishMobileConnect', { claim })).rejects.toThrow(
    'connect_expired',
  );
  await other.close();

  await mutate(page, 'appleMusic.finishMobileConnect', { claim });
  await page.goto('/preferences');
  await expect(page.getByRole('button', { name: 'Disconnect Apple Music' })).toBeVisible();
});

test.describe('when Apple says no', () => {
  test('without a subscription it says so and stays connected', async ({ page }) => {
    const apple = await FakeApple.create({ subscribed: false });
    await connect(page, apple);
    await openPastShow(page, 'setlist');
    await playlistButton(page).click();
    await expect(playlistStatus(page)).toContainText('needs an active subscription');
    expect((await apple.read()).playlists).toEqual([]);
    await page.goto('/preferences');
    await expect(page.getByRole('button', { name: 'Disconnect Apple Music' })).toBeVisible();
  });

  test('an expired connection asks to connect again, and then works', async ({ page, context }) => {
    const old = await FakeApple.create();
    await connect(page, old);
    await openPastShow(page, 'setlist');
    await expect(page.getByTestId('discovered-rail')).toBeVisible();
    await old.change({ revoked: true });
    await playlistButton(page).click();
    await expect(playlistStatus(page)).toHaveText('Connect Apple Music to create this playlist.');
    await expect(page.getByTestId('discovered-rail')).toHaveCount(0);

    const renewed = await FakeApple.create();
    await renewed.signInFrom(context);
    await playlistButton(page).click();
    await connectInWindow(page, () => page.getByTestId('apple-music-connect-button').click());
    await expect(playlistStatus(page)).toContainText('Created');
    expect((await renewed.read()).playlists).toHaveLength(1);
  });

  test("a playlist Apple didn't confirm is asked for once", async ({ page }) => {
    const apple = await FakeApple.create();
    await connect(page, apple);
    await openPastShow(page, 'setlist');
    const at = 'POST /v1/me/library/playlists';
    await apple.change({ failNext: { at, status: 503 } });
    await playlistButton(page).click();
    await expect(playlistStatus(page)).toContainText("didn't confirm the playlist");
    expect((await apple.read()).requests.filter((r) => r === at)).toHaveLength(1);
  });

  test('an outage shows on the ring', async ({ page }) => {
    const apple = await FakeApple.create();
    await connect(page, apple);
    await apple.change({ failNext: { at: 'GET /v1/me/library/search', status: 500 } });
    await openPastShow(page, 'overview');
    await expect(page.getByTestId('fan-loyalty-ring-error')).toContainText("isn’t answering");
  });
});
