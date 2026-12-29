import { generateKeyPairSync } from 'node:crypto';
import { defineConfig } from '@playwright/test';

const customChromium = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const port = Number(process.env.PLAYWRIGHT_PORT ?? 3003);

// Local runs use `next dev --experimental-https` for HMR + iteration.
// CI runs against a built app via `next start` (HTTP) — dev-mode on-demand
// compilation makes pages take 30+ seconds on first hit on the CI runner,
// causing per-test timeouts. The build is produced in a separate CI step.
const isCI = process.env.CI === 'true';
const protocol = isCI ? 'http' : 'https';
// Workers > 1 are safe: each worker partitions on its own
// `e2e-w<index>@showbook.dev` user via /api/test/{login,seed}?worker=N.
// Shared (read-only-after-setup) data — venues, performers,
// announcements — is seeded once by `tests/global.setup.ts`.
const workers = Number(process.env.PLAYWRIGHT_WORKERS ?? 4);

// A stand-in for Apple's Music API (tests/fake-apple-music), with a signing key
// made for this run that both servers get. (A reused
// server keeps its own settings; only the README screenshots use one.)
const fakeApplePort = port + 1000;
const appleMusicEnv = {
  APPLE_MUSIC_API_URL: `http://127.0.0.1:${fakeApplePort}`,
  APPLE_MUSIC_TEAM_ID: 'FAKETEAM00',
  APPLE_MUSIC_KEY_ID: 'FAKEKEY000',
  APPLE_MUSIC_PRIVATE_KEY: Buffer.from(
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
  ).toString('base64'),
};

const sharedUse = {
  baseURL: `${protocol}://localhost:${port}`,
  ignoreHTTPSErrors: true,
  screenshot: 'only-on-failure' as const,
  trace: 'retain-on-failure' as const,
  ...(customChromium
    ? { launchOptions: { executablePath: customChromium } }
    : {}),
};

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  workers,
  // A stray test.only would otherwise shrink just the one CI shard that
  // holds it (shards run explicit test lists, see scripts/e2e-shard-plan.mjs).
  forbidOnly: isCI,
  // CI retries absorb timing flakes (server cold-start, network blips on
  // shared GitHub runners). Local runs keep retries off so flakes surface.
  retries: isCI ? 2 : 0,
  // CI: custom progress reporter prints `Executing X of Y tests (Z failed)`
  // after each test; HTML report is kept for the artifact upload step.
  // Local: default `list` reporter for full per-test detail.
  reporter: isCI
    ? [
        ['./tests/reporters/progress-reporter.ts'],
        ['html', { open: 'never' }],
      ]
    : 'list',
  use: sharedUse,
  projects: [
    {
      name: 'setup',
      testMatch: /global\.setup\.ts$/,
      use: sharedUse,
    },
    {
      name: 'desktop-dark',
      use: { ...sharedUse, viewport: { width: 1440, height: 900 } },
      dependencies: ['setup'],
    },
    {
      name: 'mobile',
      use: { ...sharedUse, viewport: { width: 390, height: 844 } },
      dependencies: ['setup'],
      // The responsive audit and resize sweep set their own viewports and
      // run on desktop-dark only (AUDIT_PROJECT). Without this, their
      // skipped mobile copies count as tests when CI splits the shards, and
      // the shards that get them finish early while others run every audit.
      testIgnore: /(responsive-audit|resize-sweep)\.spec\.ts$/,
    },
  ],
  webServer: [
    {
      command: `node tests/fake-apple-music/server.mjs ${fakeApplePort}`,
      url: `${appleMusicEnv.APPLE_MUSIC_API_URL}/fake/health`,
      env: appleMusicEnv,
      reuseExistingServer: false,
    },
    {
      command: isCI
        ? 'MEDIA_STORAGE_MODE=local pnpm start:e2e'
        : 'MEDIA_STORAGE_MODE=local pnpm dev:e2e',
      port,
      // The README screenshot script starts one server for the web and mobile
      // captures and opts in here; every other run gets a fresh server.
      reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === '1',
      // The first request after `next start` boots needs ~5–10s in CI, so
      // give the server room before Playwright opens its first page.
      timeout: 120_000,
      env: {
        ...appleMusicEnv,
        // Seals the Apple Music token.
        TOKEN_KEY: '0'.repeat(64),
      },
    },
  ],
});
