import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PAST_ID, THEATRE_ID, UPCOMING_ID, stubShowDetail } from './show-detail-fixtures';

// Before / after captures for Task 4.3 (show detail, editors and media).
// Opt-in: runs only when SHOT_DIR is set, so `pnpm mobile:web:test`
// skips it. SHOT_TAG prefixes each file (before / after).
//
//   SHOT_DIR=/tmp/shots SHOT_TAG=after pnpm --filter mobile web:test show-detail-screenshots

const SHOT_DIR = process.env.SHOT_DIR;
const SHOT_TAG = process.env.SHOT_TAG ?? 'after';

const ROUTES: { name: string; path: string }[] = [
  { name: '01-overview-upcoming', path: `/show/${UPCOMING_ID}` },
  { name: '02-setlist-upcoming', path: `/show/${UPCOMING_ID}?tab=setlist` },
  { name: '03-overview-past', path: `/show/${PAST_ID}` },
  { name: '04-setlist-past', path: `/show/${PAST_ID}?tab=setlist` },
  { name: '05-media-past', path: `/show/${PAST_ID}?tab=media` },
  { name: '06-notes-past', path: `/show/${PAST_ID}?tab=notes` },
  { name: '07-overview-theatre', path: `/show/${THEATRE_ID}` },
  { name: '08-edit', path: `/show/${PAST_ID}/edit` },
  { name: '09-setlist-editor', path: `/show/${PAST_ID}/setlist` },
  { name: '10-upload', path: `/show/${PAST_ID}/upload` },
  { name: '11-tag', path: `/show/${PAST_ID}/tag/media-1` },
  { name: '12-viewer', path: `/media/media-1?showId=${PAST_ID}` },
];

const FRAMES: { name: string; width: number; height: number; scheme: 'light' | 'dark' }[] = [
  { name: '390-light', width: 390, height: 844, scheme: 'light' },
  { name: '390-dark', width: 390, height: 844, scheme: 'dark' },
  { name: '820-light', width: 820, height: 1180, scheme: 'light' },
  { name: '1366-light', width: 1366, height: 1024, scheme: 'light' },
  { name: '1366-dark', width: 1366, height: 1024, scheme: 'dark' },
];

test.describe('show detail screenshots', () => {
  test.skip(!SHOT_DIR, 'set SHOT_DIR to capture');

  for (const frame of FRAMES) {
    test.describe(frame.name, () => {
      test.use({
        viewport: { width: frame.width, height: frame.height },
        colorScheme: frame.scheme,
        deviceScaleFactor: 1,
      });
      for (const route of ROUTES) {
        test(route.name, async ({ page }) => {
          mkdirSync(SHOT_DIR as string, { recursive: true });
          await stubShowDetail(page);
          await page.goto(route.path);
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(1200);
          await page.screenshot({
            path: join(SHOT_DIR as string, `${SHOT_TAG}-${frame.name}-${route.name}.png`),
            animations: 'disabled',
          });
        });
      }
    });
  }
});
