import { test, expect } from '@playwright/test';
import { seedSession, stubTrpc } from './signin-states-helpers';

// A link can start the app on any screen, before the session saved on the phone
// has been read.

for (const path of ['/me', '/show/show-1', '/integrations/spotify']) {
  test(`starting on ${path} asks the server nothing without the saved session`, async ({ page }) => {
    await seedSession(page, { firstRunComplete: true });
    await stubTrpc(page);
    const sent: { url: string; auth: string | undefined }[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/trpc/')) sent.push({ url: r.url(), auth: r.headers().authorization });
    });
    await page.goto(path);
    await expect.poll(() => sent.length, { timeout: 20_000 }).toBeGreaterThan(2);
    await page.waitForLoadState('networkidle');
    expect(sent.filter(({ auth }) => !auth).map(({ url }) => new URL(url).pathname)).toEqual([]);
  });
}
