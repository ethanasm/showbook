#!/usr/bin/env node
// Exports the sign-in tickets and cards from the web page (SigninStage.tsx) as
// transparent WebP pictures for the phone app, so both apps show the same art.
// Needs a running web server:
//
//   pnpm --filter web dev:e2e
//   node scripts/export-signin-art.mjs [https://localhost:3003]
//
// Each picture is upright, at SCALE pixels per board pixel, with PAD board
// pixels around it for the shadow. apps/mobile/components/SigninArt.tsx places
// them and must use the same PAD and sizes (printed below).
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(resolve(root, 'apps/web/package.json'))('@playwright/test');

const BASE = process.argv[2] ?? 'https://localhost:3003';
const OUT = resolve(root, 'apps/mobile/images/signin');
const SCALE = 2;
const PAD = 60;

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
});
const page = await browser.newPage({
  // Under 900 wide, so the art has the phone layout's ticket lengths.
  viewport: { width: 880, height: 1600 },
  deviceScaleFactor: SCALE,
  ignoreHTTPSErrors: true,
  reducedMotion: 'reduce',
});
await page.goto(`${BASE}/signin`);
await page.evaluate(() => document.fonts.ready);
await page.locator('.signin-art__photo img').evaluate((img) => img.decode());
mkdirSync(OUT, { recursive: true });

const names = await page
  .locator('[data-art]')
  .evaluateAll((els) => els.map((el) => el.dataset.art));
for (const name of names) {
  // One piece alone on a transparent page, upright, at one board pixel per CSS pixel.
  const size = await page.evaluate(
    ({ name, pad }) => {
      const el = document.querySelector(`[data-art="${name}"]`).cloneNode(true);
      const art = document.createElement('div');
      art.className = 'signin-art';
      art.style.cssText = '--u:1px;position:static;width:auto;height:auto';
      const lift = document.createElement('div');
      if (el.classList.contains('signin-art__ticket')) lift.className = 'signin-art__lift';
      lift.style.cssText = `position:absolute;inset:auto;left:${pad}px;top:${pad}px`;
      el.style.cssText = 'position:relative;left:0;top:0;transform:none';
      lift.append(el);
      art.append(lift);
      window.signinBody ??= document.body;
      const body = document.createElement('body');
      body.style.cssText = getComputedStyle(window.signinBody).cssText;
      body.style.background = 'transparent';
      body.style.fontFamily = getComputedStyle(window.signinBody).fontFamily;
      body.append(art);
      document.documentElement.style.background = 'transparent';
      document.body.replaceWith(body);
      const picture = { w: el.offsetWidth, h: el.offsetHeight };
      // Put the page back for the next piece.
      window.signinRestore = () => document.body.replaceWith(window.signinBody);
      return picture;
    },
    { name, pad: PAD },
  );
  await page.locator('img').evaluateAll((imgs) => Promise.all(imgs.map((i) => i.decode())));
  const png = await page.screenshot({
    omitBackground: true,
    clip: { x: 0, y: 0, width: size.w + 2 * PAD, height: size.h + 2 * PAD },
  });
  const webp = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas.toDataURL('image/webp', 0.86).split(',')[1];
  }, png.toString('base64'));
  const file = Buffer.from(webp, 'base64');
  writeFileSync(resolve(OUT, `${name}.webp`), file);
  process.stdout.write(`${name}: ${size.w} x ${size.h}, ${Math.round(file.length / 1024)} KB\n`);
  await page.evaluate(() => window.signinRestore());
}
await browser.close();
