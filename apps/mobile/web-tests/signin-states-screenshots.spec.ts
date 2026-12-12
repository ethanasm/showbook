import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { WIDTHS, goOffline, seedSession, stubTrpc, type StubOptions } from './signin-states-helpers';

// Before / after capture for Task 4.9 (sign-in, first run, system states).
// Skipped unless SIGNIN_SHOTS_DIR is set, so it stays out of the normal
// `pnpm web:test` run:
//
//   SIGNIN_SHOTS_DIR=/abs/dir SIGNIN_SHOTS_VARIANT=before pnpm web:test signin-states-screenshots

const OUT_DIR = process.env.SIGNIN_SHOTS_DIR;
const VARIANT = process.env.SIGNIN_SHOTS_VARIANT ?? 'after';

const PLACES = [
  { placeId: 'p-sf', displayName: 'San Francisco', formattedAddress: 'San Francisco, CA, USA' },
  { placeId: 'p-sj', displayName: 'San Jose', formattedAddress: 'San Jose, CA, USA' },
  { placeId: 'p-sd', displayName: 'San Diego', formattedAddress: 'San Diego, CA, USA' },
];

const GB = 1024 * 1024 * 1024;

interface Scene {
  name: string;
  path: string;
  session: 'none' | 'first-run' | 'signed-in';
  ready?: RegExp;
  trpc?: StubOptions;
  act?: (page: Page) => Promise<void>;
}

const SCENES: Scene[] = [
  { name: 'signin', path: '/', session: 'none', ready: /Sign in with Google/i },
  {
    name: 'signin-error',
    path: '/',
    session: 'none',
    ready: /Sign in with Google/i,
    act: async (page) => {
      await page.getByText('Sign in with Google').first().click();
      await page.waitForTimeout(800);
    },
  },
  { name: 'welcome', path: '/', session: 'first-run', ready: /Welcome/i },
  { name: 'step-notifications', path: '/first-run/notifications', session: 'first-run', ready: /on-sale/i },
  { name: 'step-location', path: '/first-run/location', session: 'first-run', ready: /near you/i },
  { name: 'step-region-picker', path: '/first-run/region', session: 'first-run', ready: /home base/i },
  {
    name: 'step-region-results',
    path: '/first-run/region',
    session: 'first-run',
    ready: /home base/i,
    trpc: { stubs: { 'enrichment.searchPlaces': PLACES } },
    act: async (page) => {
      await page.getByTestId('region-city-input').fill('San');
      await expect(page.getByText('San Jose').first()).toBeVisible({ timeout: 5_000 });
    },
  },
  {
    name: 'step-region-lookup-failed',
    path: '/first-run/region?lat=37.77&lng=-122.42',
    session: 'first-run',
    ready: /pick a city/i,
  },
  { name: 'step-gmail', path: '/first-run/gmail', session: 'first-run', ready: /past tickets/i },
  {
    name: 'over-quota',
    path: '/over-quota',
    session: 'signed-in',
    ready: /used/i,
    trpc: {
      stubs: {
        'media.getQuota': {
          used: { userBytes: 4.9 * GB, globalBytes: 10 * GB, showBytes: 0 },
          limits: { userBytes: 5 * GB, globalBytes: 100 * GB, showBytes: 1 * GB },
        },
      },
    },
  },
  {
    name: 'over-quota-unavailable',
    path: '/over-quota',
    session: 'signed-in',
    ready: /unavailable/i,
    trpc: { errors: ['media.getQuota'] },
  },
  // The gate skips this screen in the E2E web bundle; the route renders it.
  { name: 'offline-cold', path: '/_offline', session: 'none', ready: /offline/i },
  {
    // A show missing every field crashes show detail into the root
    // ErrorBoundary's default fallback.
    name: 'error-boundary',
    path: '/show/broken-show',
    session: 'signed-in',
    ready: /Something went wrong/i,
    trpc: { stubs: { 'shows.detail': { id: 'broken-show', showPerformers: 'not-a-list' } } },
  },
  {
    name: 'offline-banner',
    path: '/',
    session: 'signed-in',
    act: async (page) => {
      await expect(page.getByRole('tablist').first()).toBeVisible({ timeout: 15_000 });
      await goOffline(page);
      await expect(page.getByText(/You're offline/i).first()).toBeVisible({ timeout: 10_000 });
    },
  },
  {
    name: 'offline-search',
    path: '/search',
    session: 'signed-in',
    act: async (page) => {
      await page.waitForTimeout(1500);
      await goOffline(page);
      await expect(page.getByText(/offline/i).first()).toBeVisible({ timeout: 10_000 });
    },
  },
];

async function capture(page: Page, scene: Scene, file: string): Promise<void> {
  if (scene.session !== 'none') {
    await seedSession(page, { firstRunComplete: scene.session === 'signed-in' });
  }
  await stubTrpc(page, scene.trpc);
  await page.goto(scene.path);
  if (scene.ready) {
    await expect(page.getByText(scene.ready).first()).toBeVisible({ timeout: 15_000 });
  }
  if (scene.act) await scene.act(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file, animations: 'disabled' });
}

test.describe('Task 4.9 screenshots', () => {
  test.skip(!OUT_DIR, 'SIGNIN_SHOTS_DIR not set');

  test.beforeAll(() => {
    if (OUT_DIR) mkdirSync(OUT_DIR, { recursive: true });
  });

  for (const scene of SCENES) {
    for (const w of WIDTHS) {
      for (const scheme of ['light', 'dark'] as const) {
        // Dark at every width for the phone only; iPad widths in light.
        if (scheme === 'dark' && w.name !== 'phone') continue;
        test(`${scene.name} ${w.name} ${scheme}`, async ({ page }) => {
          await page.setViewportSize({ width: w.width, height: w.height });
          await page.emulateMedia({ colorScheme: scheme });
          const file = join(
            OUT_DIR as string,
            `${scene.name}-${w.width}x${w.height}-${scheme}-${VARIANT}.png`,
          );
          await capture(page, scene, file);
        });
      }
    }
  }
});
