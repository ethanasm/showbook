import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// A production read from a venue's own website: the row counts its
// performances, and saving it asks which one. A day with a matinee and an
// evening show is two tiles, and the one tapped is the one sent.

const day = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const TWO_SHOWS = day(50);
const PERFORMANCES = [
  { id: '11111111-1111-4111-8111-111111111111', localDate: day(49), localTime: '19:00', room: 'Julia Morgan Theater' },
  { id: '22222222-2222-4222-8222-222222222222', localDate: TWO_SHOWS, localTime: '13:00', room: 'Julia Morgan Theater' },
  { id: '33333333-3333-4333-8333-333333333333', localDate: TWO_SHOWS, localTime: '19:00', room: 'Julia Morgan Theater' },
  { id: '44444444-4444-4444-8444-444444444444', localDate: day(51), localTime: '14:00', room: 'Julia Morgan Theater' },
];
const RUN = {
  id: 'a-come-from-away',
  showDate: day(49),
  runStartDate: day(49),
  runEndDate: day(51),
  performanceDates: [day(49), day(50), day(51)],
  listing: { performances: 4, room: 'Julia Morgan Theater' },
  kind: 'theatre',
  headliner: 'Come From Away',
  productionName: 'Come From Away',
  support: [],
  headlinerPerformerId: null,
  supportPerformerIds: [],
  venue: { id: 'venue-playhouse', name: 'Berkeley Playhouse', city: 'Berkeley' },
  venueId: 'venue-playhouse',
  onSaleDate: null,
  onSaleStatus: 'on_sale',
  sourceUrl: null,
  ticketUrl: null,
};
const OUT_DIR = join(__dirname, '.screenshots');

async function signIn(page: Page) {
  await page.addInitScript((user) => {
    window.localStorage.setItem('secureStore::showbook.auth.token', 'performances-token');
    window.localStorage.setItem('secureStore::showbook.auth.user', user);
    window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
  }, JSON.stringify({ id: 'performances-user', email: 'performances@showbook.dev', name: 'Performances', image: null }));
}

test('watching a listed run asks which performance and sends that one', async ({ page }) => {
  mkdirSync(OUT_DIR, { recursive: true });
  await signIn(page);

  const saved: unknown[] = [];
  let chosenId: string | null = null;
  let watching = false;
  let refused = false;
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const names = (url.pathname.split('/api/trpc/')[1] ?? '').split(',');
    const isBatch = url.searchParams.get('batch') === '1';
    const body = route.request().postDataJSON() as Record<string, { json?: unknown }> | null;
    const dataFor = (name: string, index: number): unknown => {
      switch (name) {
        case 'discover.followedFeed':
          return { items: [RUN], nextCursor: null };
        case 'discover.followedArtistsFeed':
          return { items: [], nextCursor: null };
        case 'discover.nearbyFeed':
          return { items: [], hasRegions: false, nextCursors: {} };
        case 'discover.performances':
          return { performances: PERFORMANCES, chosenId, savedDate: PERFORMANCES.find((p) => p.id === chosenId)?.localDate ?? null };
        case 'discover.watchlist': {
          const input = (isBatch ? body?.[String(index)]?.json : (body as { json?: unknown } | null)?.json) as {
            performanceId: string | null;
          };
          saved.push(input);
          chosenId = input.performanceId;
          watching = true;
          return { id: 'show-1' };
        }
        case 'discover.watchedAnnouncementIds':
          return watching ? [RUN.id] : [];
        case 'preferences.get':
          return { regions: [], notifications: { email: false, push: false }, emailDigest: { enabled: false } };
        case 'venues.followed':
          return [RUN.venue];
        case 'discover.savedShows':
        case 'performers.followed':
        case 'shows.list':
          return [];
        default:
          return null;
      }
    };
    if (refused && names.includes('discover.watchlist')) {
      const error = { json: { message: 'That performance is no longer listed. Choose another one.', code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } };
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify(isBatch ? names.map(() => ({ error })) : { error }) });
      return;
    }
    const results = names.map((name, index) => ({ result: { data: { json: dataFor(name, index) } } }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(isBatch ? results : results[0]) });
  });

  await page.goto('/discover');
  const row = page.getByTestId('discover-row-run-a-come-from-away').first();
  await expect(row).toContainText(/\w{3} \d+ – \w{3} \d+, \d{4} · 4 performances/);
  await expect(row).toContainText('Berkeley Playhouse · Julia Morgan Theater');
  await page.screenshot({ path: join(OUT_DIR, 'discover-performances-row.png'), animations: 'disabled' });

  await page.getByRole('button', { name: 'Watch Come From Away' }).click();
  const sheet = page.getByTestId('performance-sheet-body');
  await expect(sheet.getByTestId(`performance-${TWO_SHOWS}-13:00`)).toContainText('1 PM');
  const evening = sheet.getByTestId(`performance-${TWO_SHOWS}-19:00`);
  await expect(evening).toContainText('7 PM');
  // Every one is in view at once, the way out included.
  await expect(sheet.getByTestId('performance-undecided')).toBeInViewport();
  expect(saved).toEqual([]);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT_DIR, 'discover-performances-sheet.png'), animations: 'disabled' });

  await evening.click();
  await expect.poll(() => saved).toEqual([{ announcementId: RUN.id, performanceId: PERFORMANCES[2]!.id }]);

  // Opened again, it marks the evening show and can leave the date open.
  await page.getByRole('button', { name: 'Change performance of Come From Away' }).click();
  await expect(evening).toHaveAttribute('aria-checked', 'true');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT_DIR, 'discover-performances-saved.png'), animations: 'disabled' });
  // The marked one is sent too: another choice may still be waiting to sync.
  await evening.click();
  await expect.poll(() => saved).toHaveLength(2);
  expect(saved[1]).toEqual(saved[0]);

  const change = page.getByRole('button', { name: 'Change performance of Come From Away' });
  await change.click();
  await sheet.getByTestId('performance-undecided').click();
  await expect.poll(() => saved.at(-1)).toEqual({ announcementId: RUN.id, performanceId: null });

  // Taken down between opening the list and choosing.
  refused = true;
  await change.click();
  await evening.click();
  await expect(page.getByText('That performance is no longer listed. Choose another one.')).toBeVisible();
});

test('a run that names none of its performances says from when to when, and is saved without a question', async ({ page }) => {
  await signIn(page);
  const run = { ...RUN, performanceDates: null, listing: undefined, room: 'Creativity Theater' };
  const saved: unknown[] = [];
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const names = (url.pathname.split('/api/trpc/')[1] ?? '').split(',');
    const body = route.request().postDataJSON() as Record<string, { json?: unknown }> | null;
    const answers: Record<string, unknown> = {
      'discover.followedFeed': { items: [run], nextCursor: null },
      'discover.followedArtistsFeed': { items: [], nextCursor: null },
      'discover.nearbyFeed': { items: [], hasRegions: false, nextCursors: {} },
      'preferences.get': { regions: [], notifications: { email: false, push: false }, emailDigest: { enabled: false } },
      'venues.followed': [run.venue],
      'discover.watchedAnnouncementIds': saved.length > 0 ? [run.id] : [],
      'discover.savedShows': [], 'performers.followed': [], 'shows.list': [],
    };
    const results = names.map((name, index) => {
      if (name === 'discover.watchlist') saved.push(body?.[String(index)]?.json ?? body?.json);
      return { result: { data: { json: name === 'discover.watchlist' ? { id: 'show-1' } : (answers[name] ?? null) } } };
    });
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(url.searchParams.get('batch') === '1' ? results : results[0]) });
  });
  await page.goto('/discover');
  const row = page.getByTestId(`discover-row-run-${run.id}`).first();
  await expect(row).toContainText('Berkeley Playhouse · Creativity Theater');
  await expect(row).toContainText(/\w{3} \d+ – \w{3} \d+, \d{4} · Run only$/);
  await page.screenshot({ path: join(OUT_DIR, 'discover-run-row.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Watch Come From Away' }).click();
  await expect.poll(() => saved).toEqual([{ announcementId: run.id }]);
  await expect(page.getByTestId('performance-sheet-body')).toHaveCount(0);

  // Adding a ticket leaves the date for them to fill in.
  await row.click();
  await page.getByText(/^I have tickets/).click();
  await expect(page).toHaveURL(/\/add\/form\?.*dateHint=(&|$)/);
});
