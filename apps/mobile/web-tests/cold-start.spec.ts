import { test, expect } from '@playwright/test';
import { seedSession, stubTrpc } from './signin-states-helpers';

// A link can start the app on any screen, before the session saved on the phone
// has been read. What that screen asks for has to wait for it: the server refuses
// a request without a session, and the app then says that it expired.

for (const [path, asksFor] of [
  ['/me', 'spotify.connectionStatus'],
  ['/show/show-1', 'shows.detail'],
] as const) {
  test(`starting on ${path} waits for the saved session`, async ({ page }) => {
    await seedSession(page, { firstRunComplete: true });
    await stubTrpc(page);
    const refused: string[] = [];
    await page.route('**/api/trpc/**', async (route) => {
      const url = new URL(route.request().url());
      if (route.request().headers().authorization) return route.fallback();
      const paths = url.pathname.split('/api/trpc/')[1]!.split(',');
      refused.push(...paths);
      const errors = paths.map((name) => ({
        error: {
          json: {
            message: 'UNAUTHORIZED',
            code: -32001,
            data: { code: 'UNAUTHORIZED', httpStatus: 401, path: name },
          },
        },
      }));
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify(url.searchParams.get('batch') === '1' ? errors : errors[0]),
      });
    });
    const asked = page.waitForResponse(
      (r) => r.url().includes(asksFor) && Boolean(r.request().headers().authorization),
      { timeout: 20_000 },
    );
    await page.goto(path);
    await asked;
    await page.waitForLoadState('networkidle');
    expect(refused).toEqual([]);
    await expect(page.getByText('Session expired')).toHaveCount(0);
  });
}
