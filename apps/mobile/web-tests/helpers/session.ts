import type { Page } from '@playwright/test';

// Session seeding and the tRPC stub shared by tablet-split-view.spec.ts and
// size-classes.spec.ts.

export interface TestSession {
  token: string;
  user: { id: string; email: string; name: string; image: string | null };
}

/**
 * Seed a signed-in session through the expo-secure-store shim, which is
 * localStorage-backed (web-shims/expo-secure-store.js): the web equivalent
 * of Maestro's debug-deeplink seed step. `firstRunComplete: false` lands a
 * signed-in user on the first-run flow.
 */
export async function seedSession(
  page: Page,
  session: TestSession,
  { firstRunComplete = true }: { firstRunComplete?: boolean } = {},
): Promise<void> {
  await page.addInitScript(
    ({ token, userJson, firstRun }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      if (firstRun) {
        window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      }
    },
    {
      token: session.token,
      userJson: JSON.stringify(session.user),
      firstRun: firstRunComplete,
    },
  );
}

/**
 * Stub every `/api/trpc/**` call. Named procedures get their payload; the
 * rest fall back to an empty or null shape so the screen renders its empty
 * branch instead of erroring. A payload can be a function of the query's input. Responses use the tRPC envelope
 * `{ result: { data: { json } } }`, and a `batch=1` request carries
 * comma-separated procedure names and gets an array back.
 *
 * `discover.watchedAnnouncementIds` and `discover.savedShows` must be in
 * `stubs` when a screen reads them: Discover and the map expect lists, and the
 * feed-shaped `discover.*` fallback crashes the route into the error boundary.
 */
export async function stubTrpc(page: Page, stubs: Record<string, unknown>): Promise<void> {
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

    const query = JSON.parse(url.searchParams.get('input') ?? 'null');
    const inputOf = (i: number): unknown => (isBatch ? query?.[i] : query)?.json;

    const dataFor = (proc: string, i: number): unknown => {
      const stub = stubs[proc];
      if (typeof stub === 'function') return stub(inputOf(i));
      if (proc in stubs) return stub;
      if (proc.startsWith('discover.')) {
        if (proc === 'discover.mapFeed') return [];
        return { items: [], hasRegions: false, nextCursor: null };
      }
      if (
        proc === 'performers.list' ||
        proc === 'performers.followed' ||
        proc === 'venues.list' ||
        proc === 'venues.followed'
      ) {
        return [];
      }
      return null;
    };

    const results = procedures.map((p, i) => ({
      result: { data: { json: dataFor(p, i) } },
    }));

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}
