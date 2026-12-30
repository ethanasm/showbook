import type { Page } from '@playwright/test';

// Shared setup for the Task 4.9 specs (sign-in, first run, system states).

export const SIGNIN_STATES_USER = {
  id: 'signin-states-user',
  email: 'ethan.tester@showbook.dev',
  name: 'Ethan Tester',
  image: null,
};

/** The three mobile width classes the Datebook plan checks every screen at. */
export const WIDTHS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'medium', width: 820, height: 1180 },
  { name: 'tablet', width: 1366, height: 1024 },
] as const;

/**
 * Seed a session through the localStorage-backed expo-secure-store shim.
 * `firstRunComplete: false` leaves the first-run flag unset, so the auth
 * gate routes to the welcome screen.
 */
export async function seedSession(
  page: Page,
  { firstRunComplete }: { firstRunComplete: boolean },
): Promise<void> {
  await page.addInitScript(
    ({ userJson, done }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', 'signin-states-token');
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      if (done) {
        window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      }
    },
    { userJson: JSON.stringify(SIGNIN_STATES_USER), done: firstRunComplete },
  );
}

export interface StubOptions {
  /** Per-procedure payloads. A function receives the procedure's input. */
  stubs?: Record<string, unknown>;
  /** Procedures that answer with a tRPC error instead of data. */
  errors?: string[];
  /** Procedures whose response is held back for this many ms. */
  delays?: Record<string, number>;
}

/** Stub every tRPC request. Unlisted procedures answer with empty data. */
export async function stubTrpc(page: Page, opts: StubOptions = {}): Promise<void> {
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const base = (url.pathname.split('/api/trpc/')[1] ?? '').split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? base.split(',') : [base];

    const delay = Math.max(0, ...procedures.map((p) => opts.delays?.[p] ?? 0));
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));

    const dataFor = (proc: string): unknown => {
      if (opts.stubs && proc in opts.stubs) return opts.stubs[proc];
      if (proc === 'discover.watchedAnnouncementIds') return [];
      if (proc === 'discover.savedShows') return [];
      if (proc.startsWith('discover.')) return { items: [], hasRegions: false, nextCursor: null };
      if (
        proc === 'shows.list' ||
        proc === 'performers.list' ||
        proc === 'performers.followed' ||
        proc === 'venues.list' ||
        proc === 'venues.followed' ||
        proc === 'enrichment.searchPlaces'
      ) {
        return [];
      }
      // Same shape as the router: `{ preferences, regions }`. The index gate
      // reads `preferences.completedOnboardingAt` to skip the wizard.
      if (proc === 'preferences.get') return { preferences: { completedOnboardingAt: null }, regions: [] };
      return null;
    };

    const results = procedures.map((p) =>
      opts.errors?.includes(p)
        ? {
            error: {
              json: {
                message: 'Something broke on the server',
                code: -32603,
                data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: p },
              },
            },
          }
        : { result: { data: { json: dataFor(p) } } },
    );
    const failed = procedures.some((p) => opts.errors?.includes(p));
    await route.fulfill({
      status: failed ? 500 : 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

/**
 * Flip NetInfo's web build offline. Playwright's `setOffline` does not fire
 * the events NetInfo listens for, so dispatch them directly.
 */
export async function goOffline(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    if (connection) connection.dispatchEvent(new Event('change'));
    window.dispatchEvent(new Event('offline'));
  });
}

/** Widest element that overflows the viewport horizontally, or null. */
export async function horizontalOverflow(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) {
      return `document scrollWidth ${document.documentElement.scrollWidth} > ${vw}`;
    }
    const root = document.getElementById('root');
    if (root && root.scrollWidth > vw + 1) return `#root scrollWidth ${root.scrollWidth} > ${vw}`;
    return null;
  });
}
