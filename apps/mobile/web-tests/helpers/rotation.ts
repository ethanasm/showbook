import { expect, test, type Page } from '@playwright/test';
import { FORM_SHEET_WIDTH } from '../../lib/responsive';
import { UPCOMING_SHOW } from './fixtures';
import { openLineup } from '../add-helpers';
import { knownCaseFailure } from './size-class-fixme';
import { openRoute, settle, SIZE_CLASS_ROUTES, type Box, type Screen } from './size-class';
import { IPAD_11_LANDSCAPE, IPAD_11_PORTRAIT } from './viewports';

// Rotation cases for size-classes.spec.ts. An 11 inch iPad turning from
// portrait (820x1180, medium) to landscape (1180x820, tablet) crosses the
// 900pt class boundary without a reload. A sheet opened before the turn
// must still be open after it, centred and 540 wide, at the same height.
// A screen that swaps its element tree at 900 (a split view on tablet, a
// single column below) remounts and loses the sheet; see the rule on
// `useLayout` in lib/responsive.ts.
//
// A screen that adopts a split or two-column layout (Tasks 4.1, 4.3, 4.4,
// 4.8, and 4.2's Shows) adds one line to ROTATION_CASES:
//
//   rotationCase('rotation-show-action-sheet', 'shows', openSheet('More actions for The Midnight')),
//
// The route comes from SIZE_CLASS_ROUTES (its task labels the test), and
// `open` is whatever opens the sheet on that screen. A sheet that holds
// input passes `fill` (types into it before the turn) and `check` (asserts
// the input is still there after it): a sheet that remounts comes back
// open but empty, which the visibility check alone would miss.

export interface RotationCase {
  /** Test name and KNOWN_CASE_FAILURES key. */
  name: string;
  /** SIZE_CLASS_ROUTES name of the screen. */
  route: string;
  screen: Screen;
  /** Opens the sheet that has to survive. */
  open: (page: Page) => Promise<void>;
  /** Extra tRPC stubs over the route's own. */
  stubs?: Record<string, unknown>;
  /** Types into the open sheet before the turn. */
  fill?: (page: Page) => Promise<void>;
  /** Asserts what `fill` typed survived the turn. */
  check?: (page: Page) => Promise<void>;
}

/** A rotation case on a SIZE_CLASS_ROUTES route; its screen and task come from the route. */
export function rotationCase(
  name: string,
  route: string,
  open: RotationCase['open'],
  extra: Pick<RotationCase, 'stubs' | 'fill' | 'check'> = {},
): RotationCase {
  const r = SIZE_CLASS_ROUTES.find((x) => x.name === route);
  if (!r) throw new Error(`rotationCase ${name}: unknown route ${route}`);
  return { name, route, screen: r.screen, open, ...extra };
}

/** Open a sheet by pressing the button with this accessible name. */
export const openSheet = (buttonName: string) => async (page: Page) => {
  await page.getByRole('button', { name: buttonName }).first().click();
};

export const ROTATION_CASES: RotationCase[] = [
  rotationCase('rotation-show-action-sheet', 'shows', openSheet('More actions for The Midnight')),
  rotationCase('rotation-home-action-sheet', 'home', async (page) => {
    // Home's rows have no More button; a long press opens their actions.
    const box = (await page.getByTestId(/^home-row-/).first().boundingBox())!;
    await page.mouse.move(box.x + 90, box.y + 30);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
  }),
  rotationCase('rotation-show-detail-sheet', 'show-detail', openSheet('Show options')),
  // Show detail swaps its tree at 900 (ticket column + tabs vs stacked).
  // Mark ticketed is a form: what the user typed must survive the turn.
  rotationCase(
    'rotation-show-detail-mark-ticketed',
    'show-detail',
    async (page) => {
      await page.getByTestId('have-tickets-row').click();
    },
    {
      stubs: { 'shows.detail': { ...UPCOMING_SHOW, state: 'watching' } },
      fill: async (page) => {
        await page.getByTestId('mark-ticketed-seat-input').fill('Row G Seat 12');
        await page.getByTestId('mark-ticketed-price-input').fill('120.50');
      },
      check: async (page) => {
        await expect(page.getByTestId('mark-ticketed-seat-input')).toHaveValue('Row G Seat 12');
        await expect(page.getByTestId('mark-ticketed-price-input')).toHaveValue('120.50');
      },
    },
  ),
  rotationCase('rotation-discover-sheet', 'discover', (page) => page.getByText('The Midnight').first().click()),
  // Task 4.6: Add is two columns on tablet (form + preview). Get to the
  // ticket step, add a blank lineup row and open its More sheet.
  rotationCase('rotation-add-lineup-sheet', 'add', async (page) => {
    await openLineup(page);
    await page.getByTestId('lineup-editor-add').click();
    await openSheet('More actions for this artist')(page);
  }),
  // Task 4.8: the detail pages go two-column at 840pt, which the turn crosses.
  rotationCase('rotation-venue-show-sheet', 'venue-detail', openSheet('More actions for The Midnight')),
  rotationCase('rotation-artist-show-sheet', 'artist-detail', openSheet('More actions for The Midnight')),
];

/** Poll until the box passes `check`, and return it. */
export async function settledBox(page: Page, testId: string, check: (box: Box) => boolean): Promise<Box> {
  let last: Box | null = null;
  await expect
    .poll(
      async () => {
        last = await page.getByTestId(testId).boundingBox();
        return last !== null && check(last);
      },
      { timeout: 5_000, message: `${testId} box never settled` },
    )
    .toBe(true)
    .catch((err: Error) => {
      throw new Error(`${err.message}\nlast box: ${JSON.stringify(last)}`);
    });
  return last!;
}

export const centredFormSheet = (w: number, h: number) => (b: Box) =>
  Math.abs(b.width - FORM_SHEET_WIDTH) < 2 &&
  Math.abs(b.x + b.width / 2 - w / 2) < 2 &&
  Math.abs(b.y + b.height / 2 - h / 2) < 2;

/**
 * Run a rotation case. Everything before the turn (the route renders, the
 * sheet opens as a centred form sheet) must pass. For a case listed in
 * KNOWN_CASE_FAILURES the expected failure is armed after that, right
 * before the survival assertion, and the case ends there: survival is the
 * only assertion allowed to fail, and once it passes Playwright reports
 * "expected to fail, but passed", the signal to delete the entry.
 */
export async function runRotationCase(page: Page, c: RotationCase): Promise<void> {
  await page.setViewportSize(IPAD_11_PORTRAIT);
  const route = SIZE_CLASS_ROUTES.find((r) => r.name === c.route)!;
  await openRoute(page, c.stubs ? { ...route, stubs: { ...route.stubs, ...c.stubs } } : route);
  await c.open(page);
  const panel = page.getByTestId('sheet-panel');
  await expect(panel, 'the sheet opens').toBeVisible({ timeout: 5_000 });
  const before = await settledBox(
    page,
    'sheet-panel',
    centredFormSheet(IPAD_11_PORTRAIT.width, IPAD_11_PORTRAIT.height),
  );
  if (c.fill) await c.fill(page);

  await page.setViewportSize(IPAD_11_LANDSCAPE);
  // Wait for the re-layout to finish before judging: a sheet that is still
  // painted in the first frame after the resize and then unmounted (the
  // screen re-parenting into the split view) must fail, not pass on that
  // frame.
  await settle(page);

  const known = knownCaseFailure(c.name);
  if (known) {
    test.info().annotations.push({ type: 'expected failure', description: known });
    test.fail(true, known);
  }
  await expect(panel, 'the sheet survives the rotation').toBeVisible();
  if (known) return;

  const after = await settledBox(
    page,
    'sheet-panel',
    centredFormSheet(IPAD_11_LANDSCAPE.width, IPAD_11_LANDSCAPE.height),
  );
  // A fitted sheet sizes to its rows, so turning the window must not resize
  // it, only move it.
  expect(Math.abs(after.height - before.height), 'sheet height across the rotation').toBeLessThan(2);
  if (c.check) await c.check(page);
}
