import { test, expect, type Page } from '@playwright/test';
import { loginAsWorker } from './helpers/auth';
import { expectNoHorizontalOverflow, oauthAuthorizeQuery } from './helpers/audit';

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

// Links inside a sentence, so not held to the 44px touch height.
async function expectLegalLinks(page: Page) {
  for (const name of ['terms', 'privacy policy', 'Need help?']) {
    const link = page.getByRole('link', { name, exact: true });
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport({ ratio: 1 });
  }
}

test.describe('Sign-in page', () => {
  test('renders editorial layout and Google CTA', async ({ page }) => {
    await page.goto('/signin');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your life in shows.');
    await expect(page.getByText(/What you saw, what they played/)).toBeVisible();

    const legal = page.locator('.signin__legal');
    await expect(legal.getByRole('link', { name: 'terms' })).toHaveAttribute('href', '/terms');
    await expect(legal.getByRole('link', { name: 'privacy policy' })).toHaveAttribute('href', '/privacy');

    // Google sign-in button
    const button = page.getByRole('button', { name: /sign in with google/i });
    await expect(button).toBeVisible();
    await expect(button.locator('img')).toHaveAttribute('src', /google-g\.svg/);

    await page.screenshot({
      path: 'test-results/screenshots/signin-desktop.png',
      fullPage: true,
    });
  });

  test('the tickets: decorative, on yellow, and still with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/signin');
    const stage = page.locator('.signin__stage');
    await expect(stage).toHaveAttribute('aria-hidden', 'true');
    await expect(stage.locator('a, button')).toHaveCount(0);
    for (const name of ['Concert', 'Theatre', 'Comedy', 'Festival']) {
      await expect(stage.getByText(name, { exact: true })).toBeVisible();
    }
    const photo = stage.locator('img');
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    expect(await stage.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);

    await expect(page.locator('.signin')).toHaveCSS('background-color', 'rgb(255, 209, 102)');
  });

  test('the headline and buttons stay clear of the tickets on desktop', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [width, height] of [[900, 700], [1024, 768], [1440, 900], [1920, 1080]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto('/signin');
      // The tickets are rotated, so ask what is painted at each right edge
      // instead of comparing bounding boxes.
      await page.addStyleTag({ content: '[data-art] { pointer-events: auto !important; }' });
      const covered = await page.locator('.signin__title, .signin__subtitle, .signin__body button').evaluateAll((els) =>
        els.flatMap((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const boxes = el.matches('button') ? [el.getBoundingClientRect()] : Array.from(range.getClientRects());
          return boxes
            .filter((r) =>
              [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2].some((y) =>
                document.elementsFromPoint(r.right - 1, y).some((hit) => hit.closest('[data-art]')),
              ),
            )
            .map(() => (el.textContent ?? '').trim());
        }),
      );
      expect(covered, `covered by a ticket at ${width}`).toEqual([]);
      await expectNoHorizontalOverflow(page);
    }
  });

  // The home page has the same top part.
  for (const path of ['/signin', '/']) {
    test(`no ticket leaves the window and there is no hole beside the text on ${path}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const [width, height] of [[900, 700], [1024, 768], [1280, 720], [1440, 900], [1718, 873], [1920, 600], [1920, 1080], [2560, 1300], [3440, 1440]] as const) {
        await page.setViewportSize({ width, height });
        await page.goto(path);
        const { edge, text, left, right } = await page.evaluate(() => {
          const title = document.createRange();
          title.selectNodeContents(document.querySelector('.signin__title')!);
          const button = document.querySelector('.signin__body button, .signin__body a')!;
          const art = Array.from(document.querySelectorAll('[data-art]'), (el) => el.getBoundingClientRect());
          return {
            edge: title.getBoundingClientRect().left,
            text: Math.max(title.getBoundingClientRect().right, button.getBoundingClientRect().right),
            left: Math.min(...art.map((r) => r.left)),
            right: Math.max(...art.map((r) => r.right)),
          };
        });
        expect(right, `right edge of the tickets at ${width}`).toBeLessThanOrEqual(width);
        expect(left, `tickets clear of the text at ${width}`).toBeGreaterThan(text);
        expect(left - text, `gap beside the text at ${width}`).toBeLessThan(Math.min(width * 0.1, 100));
        if (width === 3440) expect(Math.abs(edge - (width - right)), 'text and tickets are centred').toBeLessThan(20);
      }
    });
  }

  for (const width of CONTROL_WIDTHS) {
    test(`every sign-in control is reachable at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/signin?error=AccessDenied');
      await expect(page.locator('.signin__error')).toBeVisible();
      await expectInViewportReachable(page, /sign in with google/i, 'button');
      await expectLegalLinks(page);
      await expectNoHorizontalOverflow(page);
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

    await page.goto('/signin?error=EmailTaken');
    await expect(page.locator('.signin__error')).toContainText(/already a Showbook account/i);

    await page.goto('/signin?error=SomethingUnknown');
    await expect(page.locator('.signin__error')).toContainText(/something went wrong/i);
  });
});

test.describe('MCP consent page', () => {
  // `/api/oauth/register` is rate limited per IP (10/h, in memory), so reuse
  // the one client the responsive audit registers per Playwright run.
  const CLIENT_NAME = 'Responsive audit client';

  test('renders the real client name and every control at each width', async ({ page }) => {
    const query = await oauthAuthorizeQuery(page);
    await loginAsWorker(page);

    for (const width of CONTROL_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/oauth/authorize?${query}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `Connect ${CLIENT_NAME} to Showbook?`,
      );
      await expect(page.getByText('localhost:9876', { exact: true })).toBeVisible();
      await expectInViewportReachable(page, 'Deny', 'button');
      await expectInViewportReachable(page, 'Approve', 'button');
      await expectInViewportReachable(page, 'Showbook home', 'link');
      await expectInViewportReachable(page, 'Privacy', 'link');
      await expectInViewportReachable(page, 'Terms', 'link');

      // The brand link moves into the card: the shell header is hidden and
      // exactly one "Showbook home" link remains.
      await expect(page.locator('.public-shell__header')).toBeHidden();
      await expect(page.getByRole('link', { name: 'Showbook home' })).toHaveCount(1);

      const card = await page.locator('.mcp-consent').boundingBox();
      expect(card!.width).toBeLessThanOrEqual(width >= 600 ? 480 : width);
      await expectNoHorizontalOverflow(page);
    }
  });

  for (const [label, approve] of [['Approve', true], ['Deny', false]] as const) {
    test(`${label} posts the same decision body as before`, async ({ page }) => {
      const query = await oauthAuthorizeQuery(page);
      await loginAsWorker(page);

      let posted: { params: Record<string, string>; approve: boolean } | null = null;
      await page.route('**/api/oauth/authorize', async (route) => {
        posted = route.request().postDataJSON();
        expect(route.request().method()).toBe('POST');
        await route.fulfill({ json: { error: 'stubbed by test' } });
      });

      await page.goto(`/oauth/authorize?${query}`);
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page.locator('.mcp-consent__error')).toHaveText('stubbed by test');

      expect(posted).not.toBeNull();
      expect(posted!.approve).toBe(approve);
      expect(posted!.params).toEqual(Object.fromEntries(new URLSearchParams(query)));
    });
  }

  test('unknown client shows the error card', async ({ page }) => {
    await loginAsWorker(page);
    await page.goto('/oauth/authorize?client_id=not-a-real-client');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Can.t connect this app/);
    await expect(page.getByText(/Unknown client/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Showbook home' })).toHaveCount(1);
  });
});

test.describe('Public prose pages', () => {
  const PAGES = [
    { path: '/privacy', title: /Privacy policy/ },
    { path: '/terms', title: /Terms of service/ },
    { path: '/account-deletion', title: /Delete your Showbook account/ },
    { path: '/support', title: /Showbook support/ },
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
        await expectInViewportReachable(page, 'Support', 'link');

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
        // The header brand sits on the column's left edge, not centred.
        const brandX = (await page.getByRole('link', { name: 'Showbook home' }).boundingBox())!.x;
        const colX = (await page.locator('.legal-doc').boundingBox())!.x;
        expect(Math.abs(brandX - colX)).toBeLessThanOrEqual(1);
        expect(colWidth).toBeLessThanOrEqual(maxCh + 0.5);
        if (width < 600) expect(colWidth).toBeLessThanOrEqual(width - 32 + 0.5);
        await expectNoHorizontalOverflow(page);
      }
    });
  }
});
