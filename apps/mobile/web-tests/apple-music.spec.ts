import { test, expect, type Page } from '@playwright/test';
import { PAST_ID, stubShowDetail } from './show-detail-fixtures';

// Apple Music in the phone app: what it asks the server for, and what it shows
// for each answer. The server here is a small stand-in with one account in it;
// apps/web/tests/apple-music.spec.ts runs the real one against a made-up Apple
// account, the phone's sign-in hand-off included.
//
// Not covered, because the web bundle can't do it: opening the phone's browser
// to connect, and the native "Disconnect?" alert.

interface Account {
  connected: boolean;
  playlist: { playlistId: string; url: string; trackCount: number; durationMs: number } | null;
  /** Error messages to answer with instead, by procedure. */
  refuse: Record<string, string>;
}

/** Serve the `appleMusic` procedures from `account`. Returns the mutations it got. */
async function serve(page: Page, account: Account) {
  const got: { procedure: string; input: unknown }[] = [];
  const answers: Record<string, (input: Record<string, unknown>) => unknown> = {
    'account.access': () => ({
      gmail: false,
      spotify: false,
      appleMusic: true,
      music: {
        spotify: { available: false, on: true },
        appleMusic: { available: true, on: true },
      },
    }),
    'appleMusic.connectionStatus': () => ({ enabled: true, connected: account.connected }),
    'appleMusic.existingPlaylist': () => account.playlist,
    'appleMusic.finishMobileConnect': () => {
      account.connected = true;
      return { ok: true };
    },
    'appleMusic.createPlaylist': () => {
      account.playlist = {
        playlistId: 'p.1',
        url: 'https://music.apple.com/library/playlist/p.1',
        trackCount: 6,
        durationMs: 1_440_000,
      };
      return { ...account.playlist, requested: 8, missing: ['Make Light', 'Sleepyhead'], reused: false };
    },
    'appleMusic.listArtists': () => ({
      artists: [
        artist('r.1', 'Passion Pit', { followed: true }),
        artist('r.2', 'The Beaches', {}),
        artist('r.3', 'Garage Fixture', { matched: false }),
      ],
      totalCount: 3,
      resolvedCount: 3,
      truncated: false,
    }),
    'appleMusic.importArtists': (input) => ({
      imported: (input.artists as { name: string }[]).map(({ name }) => ({ performerId: name, name })),
      skipped: [],
    }),
  };

  await stubShowDetail(page);
  // Takes the requests that hold one of the above, and leaves the rest of a
  // batch to the show fixtures' own shape: null for anything else here.
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedures = url.pathname.split('/api/trpc/')[1]!.split(',');
    if (!procedures.some((p) => p in answers)) return route.fallback();
    const batch = url.searchParams.get('batch') === '1';
    const body = route.request().postDataJSON() as Record<string, { json?: unknown }> | null;
    const results = procedures.map((procedure, i) => {
      const input = (batch ? body?.[i] : (body as { json?: unknown } | null))?.json;
      if (route.request().method() === 'POST') got.push({ procedure, input });
      const message = account.refuse[procedure];
      if (message) {
        const data = { code: 'PRECONDITION_FAILED', httpStatus: 412, path: procedure };
        if (message.endsWith('_not_connected')) account.connected = false;
        return { error: { json: { message, code: -32012, data } } };
      }
      const json = answers[procedure]?.((input ?? {}) as Record<string, unknown>) ?? null;
      return { result: { data: { json } } };
    });
    await route.fulfill({
      status: results.some((r) => 'error' in r) ? 412 : 200,
      json: batch ? results : results[0],
    });
  });
  return got;
}

function artist(id: string, name: string, opts: { followed?: boolean; matched?: boolean }) {
  return {
    externalId: id,
    name,
    imageUrl: null,
    genres: [],
    tmMatch:
      opts.matched === false
        ? null
        : { tmAttractionId: `tm-${id}`, name, imageUrl: null, musicbrainzId: null },
    alreadyFollowed: opts.followed === true,
    checked: true,
  };
}

const account = (over: Partial<Account> = {}): Account => ({
  connected: true,
  playlist: null,
  refuse: {},
  ...over,
});

const row = (page: Page) => page.getByTestId('hype-card-heard-apple-music-primary');
const status = (page: Page) => page.getByTestId('hype-card-heard-apple-music-status');

async function openSetlist(page: Page) {
  await page.goto(`/show/${PAST_ID}?tab=setlist`);
  await page.getByRole('tab').and(page.getByTestId('show-tab-setlist')).click();
  await expect(row(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
}

test('coming back from Apple stores the connection', async ({ page }) => {
  const got = await serve(page, account({ connected: false }));
  await page.goto('/apple-music/connected?claim=sealed-claim');
  await expect(page.getByText('Apple Music connected')).toBeVisible();
  await expect(page.getByTestId('apple-music-disconnect-primary')).toBeVisible();
  expect(got.filter((g) => g.procedure === 'appleMusic.finishMobileConnect')).toEqual([
    { procedure: 'appleMusic.finishMobileConnect', input: { claim: 'sealed-claim' } },
  ]);
});

test('coming back with an expired link says it did not connect', async ({ page }) => {
  await serve(
    page,
    account({ connected: false, refuse: { 'appleMusic.finishMobileConnect': 'connect_expired' } }),
  );
  await page.goto('/apple-music/connected?claim=old-claim');
  await expect(page.getByTestId('apple-music-finish')).toContainText("wasn't connected");
});

test('a past show makes the playlist once and says what was found', async ({ page }) => {
  const got = await serve(page, account());
  await openSetlist(page);
  const publicNote = page.getByTestId('hype-card-heard-apple-music-note');
  await expect(publicNote).toContainText('public on Apple Music, with your name');
  await row(page).click();
  await expect(status(page)).toHaveText('Created — 6 of 8 found on Apple Music');
  await expect(publicNote).toHaveCount(0);
  await expect(row(page)).not.toContainText('Save 8 songs');
  expect(got.filter((g) => g.procedure === 'appleMusic.createPlaylist')).toEqual([
    {
      procedure: 'appleMusic.createPlaylist',
      input: { showId: PAST_ID, performerId: 'p-passion', kind: 'heard' },
    },
  ]);
});

test('a tap before the app has loaded the connection still makes the playlist', async ({ page }) => {
  const got = await serve(page, account());
  let answer = () => {};
  const tapped = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/appleMusic\.connectionStatus/, async (route) => {
    await tapped;
    await route.fallback();
  });
  await page.goto(`/show/${PAST_ID}?tab=setlist`);
  await page.getByRole('tab').and(page.getByTestId('show-tab-setlist')).click();
  await row(page).click();
  await row(page).click();
  // Nothing asks to connect while that is still unknown.
  await page.waitForTimeout(300);
  await expect(page.getByTestId('apple-music-connect-button')).toHaveCount(0);
  answer();
  await expect(status(page)).toContainText('Created');
  expect(got.filter((g) => g.procedure === 'appleMusic.createPlaylist')).toHaveLength(1);
});

test('without a connection the first tap asks to connect', async ({ page }) => {
  const got = await serve(page, account({ connected: false }));
  await openSetlist(page);
  await row(page).click();
  await expect(page.getByTestId('apple-music-connect-button')).toBeVisible();
  expect(got.map((g) => g.procedure)).not.toContain('appleMusic.createPlaylist');
});

for (const [message, copy] of [
  ['apple_music_subscription_required', 'active subscription'],
  ['apple_music_unconfirmed', "didn't confirm"],
] as const) {
  test(`explains ${message} and doesn't try again by itself`, async ({ page }) => {
    const got = await serve(page, account({ refuse: { 'appleMusic.createPlaylist': message } }));
    await openSetlist(page);
    await row(page).click();
    await expect(status(page)).toContainText(copy);
    await page.waitForLoadState('networkidle');
    expect(got.filter((g) => g.procedure === 'appleMusic.createPlaylist')).toHaveLength(1);
  });
}

test('an expired connection offers to connect again', async ({ page }) => {
  await serve(
    page,
    account({ refuse: { 'appleMusic.createPlaylist': 'apple_music_not_connected' } }),
  );
  await openSetlist(page);
  await row(page).click();
  await expect(status(page)).toContainText('Apple Music');
  await page.waitForLoadState('networkidle');
  await row(page).click();
  await expect(page.getByTestId('apple-music-connect-button')).toBeVisible();
});

test('imports only the library artists that were ticked', async ({ page }) => {
  const got = await serve(page, account());
  await page.goto('/integrations/apple-music');
  await page.getByTestId('apple-music-import-artists').click();
  await expect(page.getByRole('checkbox', { name: 'Passion Pit' })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: 'Garage Fixture' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'The Beaches' }).click();
  await page.getByRole('button', { name: 'Import selected' }).click();
  await expect(page.getByTestId('apple-music-import-artists')).toContainText('Imported 1 artist');
  expect(got.find((g) => g.procedure === 'appleMusic.importArtists')?.input).toEqual({
    artists: [
      { tmAttractionId: 'tm-r.2', name: 'The Beaches', imageUrl: null, musicbrainzId: null },
    ],
  });
});
