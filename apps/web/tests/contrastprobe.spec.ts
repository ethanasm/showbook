import { test, expect } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

function lum(rgb: number[]) {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: number[], b: number[]) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
// Computed colours come back as `rgb()`, `rgba()` or `color(srgb r g b / a)`
// (channels 0-1). Normalise to 0-255 plus alpha so translucent tints are
// composited over their ancestors instead of mis-read as opaque.
function parse(s: string): { rgb: number[]; a: number } | null {
  const nums = (s.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  if (nums.length < 3) return null;
  const isSrgb = s.startsWith('color(srgb');
  const rgb = nums.slice(0, 3).map((v) => (isSrgb ? v * 255 : v));
  return { rgb, a: nums.length > 3 ? nums[3] : 1 };
}
function over(top: { rgb: number[]; a: number }, under: number[]) {
  return top.rgb.map((v, i) => v * top.a + under[i] * (1 - top.a));
}

test('light-theme fills keep readable foregrounds', async ({ page }) => {
  test.setTimeout(180000);
  await loginAndSeedAsWorker(page);
  await page.goto('/preferences');
  await page.waitForLoadState('networkidle');
  await page.getByRole('main').getByRole('button', { name: 'Light', exact: true }).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const routes = ['/preferences', '/shows?view=upcoming', '/discover', '/home'];
  const NOT_RENDERED = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TITLE', 'HEAD', 'META', 'LINK']);
  const bad: string[] = [];
  for (const r of routes) {
    await page.goto(r);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1200);
    const results = await page.$$eval(
      '*',
      (nodes, skip) =>
        nodes
          .filter(
            (n) =>
              !skip.includes(n.tagName.toUpperCase()) &&
              (n.textContent ?? '').trim().length > 0 &&
              n.children.length === 0,
          )
          .map((n) => {
            const chain: string[] = [];
            let el: Element | null = n;
            while (el) {
              chain.push(getComputedStyle(el).backgroundColor);
              el = el.parentElement;
            }
            return {
              color: getComputedStyle(n).color,
              chain,
              text: (n.textContent ?? '').trim().slice(0, 30),
            };
          }),
      [...NOT_RENDERED],
    );
    for (const x of results) {
      const c = parse(x.color);
      if (!c) continue;
      // Composite backgrounds from the root down; the page ground is the
      // theme --bg, so start from white (light theme) when nothing is opaque.
      let bg = [255, 255, 255];
      for (const layer of [...x.chain].reverse()) {
        const p = parse(layer);
        if (p && p.a > 0) bg = over(p, bg);
      }
      const cr = ratio(over(c, bg), bg);
      if (cr < 1.6) bad.push(`${r} "${x.text}" ${x.color} = ${cr.toFixed(2)}`);
    }
  }
  expect(bad, bad.slice(0, 25).join('\n')).toEqual([]);
});
