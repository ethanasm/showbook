import { test, expect, type Page } from '@playwright/test';
import { loginAsWorker } from './helpers/auth';

// Task 2.10 checklist: every control on these pages is reachable at one
// width per class the Datebook plan names for screen tasks.
const CONTROL_WIDTHS = [390, 820, 1366] as const;

async function expectInViewportReachable(page: Page, name: RegExp | string, role: 'link' | 'button') {
  const el = page.getByRole(role, { name, exact: typeof name === 'string' }).first();
  await el.scrollIntoViewIfNeeded();
  await expect(el).toBeVisible();
  const box = await el.boundingBox();
  expect(box, `${role} ${String(name)} has a box`).not.toBeNull();
  const vw = page.viewportSize()!.width;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 0.5);
  if (vw < 900) {
    // Touch targets: 44px tall under 900.
    expect(box!.height, `${role} ${String(name)} height`).toBeGreaterThanOrEqual(44);
  }
}

test.describe('Sign-in page', () => {
  test('renders editorial layout and Google CTA', async ({ page }) => {
    await page.goto('/signin');

    // Hero copy
    await expect(page.getByText(/Personal Live-Show Tracker/i)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/worth\s+remembering/i);
    await expect(page.getByText(/private logbook/i)).toBeVisible();

    // Kind chips
    for (const kind of ['Concerts', 'Theatre', 'Comedy', 'Festivals']) {
      await expect(page.getByText(kind, { exact: true })).toBeVisible();
    }

    // Google sign-in button
    const button = page.getByRole('button', { name: /sign in with google/i });
    await expect(button).toBeVisible();
    await expect(button.locator('img')).toHaveAttribute('src', /google-g\.svg/);

    await page.screenshot({
      path: 'test-results/screenshots/signin-desktop.png',
      fullPage: true,
    });
  });

  test('ticket stack on yellow: three tickets from 900, two below', async ({ page, viewport }) => {
    await page.goto('/signin');
    const wide = (viewport?.width ?? 0) >= 900;

    await expect(page.getByText('Wolf Parade', { exact: true })).toBeVisible();
    await expect(page.getByText('Hairspray', { exact: true })).toBeVisible();
    if (wide) {
      await expect(page.getByText('Jeff Arcuri', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText('Jeff Arcuri', { exact: true })).toBeHidden();
    }

    // The stage is the brand yellow and decorative only.
    const stage = page.locator('.signin__stage');
    await expect(stage).toHaveAttribute('aria-hidden', 'true');
    const [stageBg, accent] = await stage.evaluate((el) => [
      getComputedStyle(el).backgroundColor,
      getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    ]);
    expect(accent.toUpperCase()).toBe('#FFD166');
    expect(stageBg).toBe('rgb(255, 209, 102)');
  });

  for (const width of CONTROL_WIDTHS) {
    test(`every sign-in control is reachable at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/signin?error=AccessDenied');
      await expect(page.locator('.signin__error')).toBeVisible();
      await expectInViewportReachable(page, /sign in with google/i, 'button');
      await expectInViewportReachable(page, 'Privacy', 'link');
      await expectInViewportReachable(page, 'Terms', 'link');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    });
  }

  test('Google logo SVG is served', async ({ page }) => {
    const res = await page.request.get('/google-g.svg');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/svg/);
  });

  test('renders themed error banner for ?error=AccessDenied', async ({ page }) => {
    // NextAuth redirects allowlist-rejected users to /signin?error=AccessDenied.
    // The page must show a themed error and still expose the Google CTA.
    await page.goto('/signin?error=AccessDenied');

    // Scoped to the panel because Next.js injects its own route-announcer
    // with role="alert" at the document root.
    const banner = page.locator('.signin__error');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(banner).toContainText(/allowlist/i);

    // Banner inherits theme tokens — sanity-check it sits on a non-default
    // background (the surface variable, not the browser-default white).
    const bg = await banner.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(bg).not.toBe('rgba(0, 0, 0, 0)');
    expect(bg).not.toBe('rgb(255, 255, 255)');

    // Sign-in button still works as a recovery affordance.
    await expect(
      page.getByRole('button', { name: /sign in with google/i }),
    ).toBeVisible();
  });

  test('renders generic themed error for unknown ?error= codes', async ({ page }) => {
    await page.goto('/signin?error=Verification');
    await expect(page.locator('.signin__error')).toContainText(/no longer valid/i);

    await page.goto('/signin?error=SomethingUnknown');
    await expect(page.locator('.signin__error')).toContainText(/something went wrong/i);
  });
});

test.describe('MCP consent page', () => {
  const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
  // 43 base64url chars: the shape of a SHA-256 PKCE challenge.
  const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

  async function registerClient(page: Page, name: string): Promise<string> {
    const res = await page.request.post('/api/oauth/register', {
      data: { client_name: name, redirect_uris: [REDIRECT] },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const body = (await res.json()) as { client_id: string };
    return body.client_id;
  }

  function authorizeUrl(clientId: string): string {
    const q = new URLSearchParams({
      client_id: clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
      state: 'e2e-state',
    });
    return `/oauth/authorize?${q.toString()}`;
  }

  test('renders the real client name and every control at each width', async ({ page }) => {
    const clientName = `E2E Consent Client ${test.info().parallelIndex}`;
    const clientId = await registerClient(page, clientName);
    await loginAsWorker(page);

    for (const width of CONTROL_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(authorizeUrl(clientId));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `Connect ${clientName} to Showbook?`,
      );
      await expect(page.getByText('claude.ai', { exact: true })).toBeVisible();
      await expectInViewportReachable(page, 'Deny', 'button');
      await expectInViewportReachable(page, 'Approve', 'button');
      await expectInViewportReachable(page, 'Showbook home', 'link');
      await expectInViewportReachable(page, 'Privacy', 'link');
      await expectInViewportReachable(page, 'Terms', 'link');

      const card = await page.locator('.mcp-consent').boundingBox();
      expect(card!.width).toBeLessThanOrEqual(width >= 600 ? 480 : width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    }
  });

  test('unknown client shows the error card', async ({ page }) => {
    await loginAsWorker(page);
    await page.goto(authorizeUrl('not-a-real-client'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Can.t connect this app/);
    await expect(page.getByText(/Unknown client/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Showbook home' })).toBeVisible();
  });
});

test.describe('Public prose pages', () => {
  const PAGES = [
    { path: '/privacy', title: /Privacy policy/ },
    { path: '/terms', title: /Terms of service/ },
    { path: '/account-deletion', title: /Delete your Showbook account/ },
  ];

  for (const { path, title } of PAGES) {
    test(`${path} is a 68ch column with its controls reachable`, async ({ page }) => {
      for (const width of CONTROL_WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
        await expectInViewportReachable(page, 'Showbook home', 'link');
        await expectInViewportReachable(page, 'Privacy', 'link');
        await expectInViewportReachable(page, 'Terms', 'link');

        const { colWidth, fontSize, maxCh } = await page.locator('.legal-doc').evaluate((el) => {
          const cs = getComputedStyle(el);
          const probe = document.createElement('span');
          probe.style.cssText = 'position:absolute;visibility:hidden;width:68ch';
          el.appendChild(probe);
          const ch68 = probe.getBoundingClientRect().width;
          probe.remove();
          return { colWidth: el.getBoundingClientRect().width, fontSize: cs.fontSize, maxCh: ch68 };
        });
        expect(fontSize).toBe('16px');
        expect(colWidth).toBeLessThanOrEqual(maxCh + 0.5);
        if (width < 600) expect(colWidth).toBeLessThanOrEqual(width - 32 + 0.5);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      }
    });
  }
});
