import { defineConfig } from '@playwright/test';

const port = Number(process.env.JOURNEY_PORT ?? 3014);

/**
 * Journeys through the real app: real server, Postgres and job worker, no
 * mocked first-party answers. `pnpm test:journey` (needs `pnpm build` first).
 * docs/specs/journey-tests.md.
 */
export default defineConfig({
  testDir: './journeys',
  testMatch: /\.journey\.ts$/,
  outputDir: './test-results/journeys',
  globalSetup: './journeys/global-setup.mjs',
  // One story at a time: they share a clock, faults and the worker.
  workers: 1,
  // A save that works on the second try is the bug these look for.
  retries: 0,
  forbidOnly: process.env.CI === 'true',
  reporter: [['list'], ['json', { outputFile: 'test-results/journeys/index.json' }]],
  use: {
    baseURL: `http://localhost:${port}`,
    actionTimeout: 10_000,
    viewport: { width: 1280, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
      : {}),
  },
});
