import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT_DIR, RUN, capture, open, prepare } from './helpers/readme-capture';

// App Store and Google Play listing screenshots, at the exact pixel sizes the
// consoles accept: the app under a one-line caption. Run through
// `pnpm screenshots:store`, which switches Spotify off for the account, as it
// is for a new one, and leaves Apple Music off. No map screen: the web bundle has no map.

const FIGTREE = readFileSync(
  join(__dirname, '../node_modules/@expo-google-fonts/figtree/600SemiBold/Figtree_600SemiBold.ttf'),
).toString('base64');

/** Put the captured screen under its caption, at the same outer size. */
async function frame(page: Page, file: string, caption: string, theme: 'dark' | 'light') {
  const { width, height } = page.viewportSize()!;
  const shot = readFileSync(join(OUT_DIR, `${file}.png`)).toString('base64');
  const dark = theme === 'dark';
  // about:blank, so none of the app's own styles or routes apply.
  await page.goto('about:blank');
  await page.setContent(`<style>
    @font-face { font-family: Figtree; src: url(data:font/ttf;base64,${FIGTREE}); }
    body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; display: flex;
      flex-direction: column; align-items: center; font-family: Figtree;
      background: ${dark ? '#FFD166' : '#1B1D24'}; color: ${dark ? '#17130A' : '#F5F5F7'}; }
    h1 { margin: ${height * 0.045}px ${width * 0.07}px ${height * 0.03}px; font-size: ${Math.min(width * 0.075, 56)}px;
      line-height: 1.15; letter-spacing: -0.02em; font-weight: 600; text-align: center; text-wrap: balance; }
    img { width: 86%; border-radius: 26px 26px 0 0; }
  </style><h1>${caption}</h1><img src="data:image/png;base64,${shot}">`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.images[0]?.complete);
  await page.screenshot({ path: join(OUT_DIR, `${file}.png`) });
}

const DEVICES = [
  // Apple 6.3 inch: 1206 x 2622.
  { name: 'iphone', viewport: { width: 402, height: 874 }, scale: 3 },
  // Apple 13 inch, landscape: 2752 x 2064.
  { name: 'ipad', viewport: { width: 1180, height: 885 }, scale: 2752 / 1180 },
  // Google Play refuses anything longer than 2:1: 1080 x 1920.
  { name: 'android', viewport: { width: 405, height: 720 }, scale: 8 / 3 },
];

test.describe('Store screenshots', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');
  test.describe.configure({ mode: 'parallel' });
  test.use({ ignoreHTTPSErrors: true });

  let ids: Awaited<ReturnType<typeof prepare>>;
  test.beforeAll(async () => {
    ids = await prepare();
  });

  const SCREENS: { name: string; caption: string; theme: 'dark' | 'light'; go: (page: Page) => Promise<void> }[] = [
    {
      name: '1-home',
      caption: 'Every show you’ve seen, and the ones coming up',
      theme: 'dark',
      go: async (page) => {
        await open(page, 'dark', '/');
        await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 20_000 });
      },
    },
    {
      name: '2-setlist',
      caption: 'Relive the night, song by song',
      theme: 'dark',
      go: async (page) => {
        await open(page, 'dark', `/show/${ids.fontainesPast}`);
        await page.getByTestId('show-tab-setlist').click({ timeout: 20_000 });
        await expect(page.getByText('Starburster').first()).toBeVisible();
      },
    },
    {
      name: '3-predicted-setlist',
      caption: 'Know the setlist before doors',
      theme: 'light',
      go: async (page) => {
        await open(page, 'light', `/show/${ids.mitskiUpcoming}`);
        await page.getByTestId('show-tab-setlist').click({ timeout: 20_000 });
        await expect(page.getByText('My Love Mine All Mine').first()).toBeVisible();
      },
    },
    {
      name: '4-discover',
      caption: 'New shows from the venues you follow',
      theme: 'light',
      go: async (page) => {
        await open(page, 'light', '/discover');
        await expect(page.getByText('Caroline Polachek').first()).toBeVisible({ timeout: 20_000 });
      },
    },
    {
      name: '5-shows',
      caption: 'Your whole history in one place',
      theme: 'dark',
      go: async (page) => {
        await open(page, 'dark', '/shows');
        const show = page.getByText('Fontaines D.C.').first();
        await expect(show).toBeVisible({ timeout: 20_000 });
        // A tablet has the show beside the list; leave no empty pane.
        if (await page.getByText('Select a show').isVisible()) {
          await show.click();
          await page.getByTestId('show-tab-setlist').click();
          await expect(page.getByText('Starburster').first()).toBeVisible();
        }
      },
    },
    {
      name: '6-photos',
      caption: 'Keep the photos with the show',
      theme: 'dark',
      go: async (page) => {
        await open(page, 'dark', `/show/${ids.fontainesPast}`);
        await page.getByTestId('show-tab-media').click({ timeout: 20_000 });
        await expect(page.locator('img[src*="media-uploads"]').first()).toBeVisible({ timeout: 20_000 });
      },
    },
  ];

  for (const device of DEVICES) {
    test.describe(device.name, () => {
      test.use({ viewport: device.viewport, deviceScaleFactor: device.scale });
      for (const screen of SCREENS) {
        test(screen.name, async ({ page }) => {
          await page.emulateMedia({ colorScheme: screen.theme });
          await screen.go(page);
          await expect(page.getByText(/spotify|apple music/i)).toHaveCount(0);
          const file = `store-${device.name}-${screen.name}`;
          await capture(page, file);
          await frame(page, file, screen.caption, screen.theme);
        });
      }
    });
  }

  // Google Play also wants a 1024 x 500 banner and a 512 x 512 icon.
  const ICON = `data:image/png;base64,${readFileSync(join(__dirname, '../assets/icon.png')).toString('base64')}`;
  for (const art of [
    { name: 'feature-graphic', width: 1024, height: 500, text: 'Every show you’ve seen, and the ones coming up' },
    { name: 'icon', width: 512, height: 512, text: '' },
  ]) {
    test(`play ${art.name}`, async ({ browser }) => {
      const page = await browser.newPage({ viewport: { width: art.width, height: art.height }, deviceScaleFactor: 1 });
      const side = art.text ? 300 : 512;
      await page.setContent(`<style>
        @font-face { font-family: Figtree; src: url(data:font/ttf;base64,${FIGTREE}); }
        body { margin: 0; height: ${art.height}px; display: flex; align-items: center; justify-content: center;
          gap: 40px; background: #0C0C0C; color: #F5F5F7; font: 600 48px/1.15 Figtree; letter-spacing: -0.02em; }
        p { margin: 0; width: 480px; } b { display: block; color: #FFD166; font-size: 72px; }
      </style><img src="${ICON}" width="${side}" height="${side}">
      ${art.text ? `<p><b>showbook</b>${art.text}</p>` : ''}`);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(OUT_DIR, `store-android-${art.name}.png`) });
      await page.close();
    });
  }
});
