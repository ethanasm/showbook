/**
 * Unit tests for the responsive helpers.
 *
 * These run under plain Node via tsx, which can't transform react-native's
 * Flow-typed index.js. responsive.ts loads RN through a wrapped require()
 * so this test file can import its pure helpers directly without crashing.
 *
 * `useBreakpoint` is a thin wrapper over `breakpointForWidth(width)` —
 * exercising the pure function across the boundary covers the hook's
 * behaviour at the three transitions called out in the spec:
 *   - phone below 600pt, medium 600-899pt, tablet at/above 900pt
 *   - 'phone' fallback when Dimensions returns 0/0
 * The hook's re-fire on dimension change is structurally guaranteed by
 * Dimensions.addEventListener('change') in the real RN runtime; we assert
 * the underlying transform produces different breakpoints across width
 * values to catch regressions in the resolver.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FORM_SHEET_MAX_HEIGHT_FRACTION,
  FORM_SHEET_REFERENCE_HEIGHT,
  SHEET_CHROME,
  fitSheetHeight,
  FULL_BLEED_ROUTES,
  padsSideSafeArea,
  FORM_SHEET_WIDTH,
  MEDIUM_MIN_WIDTH,
  TAB_BAR_MEDIUM_MAX_WIDTH,
  SPLIT_SIDEBAR_MAX_WIDTH,
  SPLIT_SIDEBAR_MIN_WIDTH,
  TABLET_MIN_WIDTH,
  breakpointForWidth,
  contentColumnStyle,
  contentMaxWidth,
  formSheetSize,
  nextMeasuredHeight,
  gridColumns,
  isLargeScreen,
  nextSize,
  resolveSnapPoint,
  sheetPresentation,
  splitSidebarWidth,
  tabBarSideInset,
  useBreakpoint,
  useLayout,
} from '../responsive';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../app');

describe('TABLET_MIN_WIDTH', () => {
  it('is 900', () => {
    assert.equal(TABLET_MIN_WIDTH, 900);
  });
});

describe('isLargeScreen', () => {
  it('is true at the 900-pt threshold', () => {
    assert.equal(isLargeScreen(900), true);
  });

  it('is true above 900', () => {
    assert.equal(isLargeScreen(1024), true);
    assert.equal(isLargeScreen(1366), true);
  });

  it('is false below 900', () => {
    assert.equal(isLargeScreen(899), false);
    assert.equal(isLargeScreen(390), false);
  });

  it('is false for zero / negative / non-finite', () => {
    assert.equal(isLargeScreen(0), false);
    assert.equal(isLargeScreen(-100), false);
    assert.equal(isLargeScreen(Number.NaN), false);
  });
});

describe('MEDIUM_MIN_WIDTH', () => {
  it('is 600', () => {
    assert.equal(MEDIUM_MIN_WIDTH, 600);
  });
});

describe('breakpointForWidth (drives useBreakpoint)', () => {
  it('returns "phone" below 600pt', () => {
    for (const w of [320, 375, 507, 590, 599]) {
      assert.equal(breakpointForWidth(w), 'phone', String(w));
    }
  });

  it('returns "medium" from 600pt to 899pt', () => {
    for (const w of [600, 678, 744, 820, 834, 899]) {
      assert.equal(breakpointForWidth(w), 'medium', String(w));
    }
  });

  it('returns "tablet" at 900pt and above', () => {
    for (const w of [900, 981, 1024, 1133, 1366]) {
      assert.equal(breakpointForWidth(w), 'tablet', String(w));
    }
  });

  it('re-fires across width transitions (orientation flip)', () => {
    assert.equal(breakpointForWidth(820), 'medium');
    assert.equal(breakpointForWidth(1180), 'tablet');
    assert.equal(breakpointForWidth(430), 'phone');
    assert.equal(breakpointForWidth(932), 'tablet');
  });

  it('falls back to "phone" for zero, negative or non-finite widths', () => {
    assert.equal(breakpointForWidth(0), 'phone');
    assert.equal(breakpointForWidth(-50), 'phone');
    assert.equal(breakpointForWidth(Number.NaN), 'phone');
    assert.equal(breakpointForWidth(Number.POSITIVE_INFINITY), 'phone');
  });
});

describe('contentMaxWidth', () => {
  it('is undefined on phone', () => {
    assert.equal(contentMaxWidth('phone', 'list'), undefined);
    assert.equal(contentMaxWidth('phone', 'form'), undefined);
  });

  it('caps lists at 720 and forms at 640 on medium and tablet', () => {
    assert.equal(contentMaxWidth('medium', 'list'), 720);
    assert.equal(contentMaxWidth('tablet', 'list'), 720);
    assert.equal(contentMaxWidth('medium', 'form'), 640);
    assert.equal(contentMaxWidth('tablet', 'form'), 640);
  });

  it('caps narrow at 480 on medium and tablet, and not at all on phone', () => {
    assert.equal(contentMaxWidth('medium', 'narrow'), 480);
    assert.equal(contentMaxWidth('tablet', 'narrow'), 480);
    assert.equal(contentMaxWidth('phone', 'narrow'), undefined);
  });
});

describe('contentColumnStyle', () => {
  it('is a full-width, centred column with the kind cap off phone', () => {
    assert.deepEqual(contentColumnStyle('list', 'medium'), {
      width: '100%',
      alignSelf: 'center',
      maxWidth: 720,
    });
    assert.equal(contentColumnStyle('form', 'tablet').maxWidth, 640);
    assert.equal(contentColumnStyle('narrow', 'tablet').maxWidth, 480);
  });

  it('has no cap on phone, for every kind', () => {
    for (const kind of ['form', 'list', 'narrow'] as const) {
      assert.deepEqual(contentColumnStyle(kind, 'phone'), {
        width: '100%',
        alignSelf: 'center',
        maxWidth: undefined,
      });
    }
  });

  it('carries no flex, so it is safe as a contentContainerStyle', () => {
    assert.equal('flex' in contentColumnStyle('list', 'tablet'), false);
  });
});

describe('nextMeasuredHeight (fit sheets)', () => {
  it('takes the first real measurement', () => {
    assert.equal(nextMeasuredHeight(null, 248), 248);
  });

  it('takes a measurement that moved by a point or more', () => {
    assert.equal(nextMeasuredHeight(248, 296), 296);
    assert.equal(nextMeasuredHeight(248, 247), 247);
  });

  it('keeps the current height for sub-point jitter', () => {
    assert.equal(nextMeasuredHeight(248, 248.4), 248);
    assert.equal(nextMeasuredHeight(248, 247.6), 248);
  });

  it('ignores zero, negative and unreadable measurements', () => {
    assert.equal(nextMeasuredHeight(null, 0), null);
    assert.equal(nextMeasuredHeight(248, -4), 248);
    assert.equal(nextMeasuredHeight(248, Number.NaN), 248);
  });
});

describe('gridColumns', () => {
  it('fits as many tiles as the width allows', () => {
    assert.equal(gridColumns(390, 110, 6), 3);
    assert.equal(gridColumns(820, 110, 6), 7);
  });

  it('counts the gap between tiles, not after the last one', () => {
    assert.equal(gridColumns(110, 110, 6), 1);
    assert.equal(gridColumns(226, 110, 6), 2);
    assert.equal(gridColumns(225, 110, 6), 1);
  });

  it('is at least 1', () => {
    assert.equal(gridColumns(50, 110, 6), 1);
    assert.equal(gridColumns(0, 110, 6), 1);
  });

  it('returns 1 for non-finite or non-positive inputs', () => {
    assert.equal(gridColumns(Number.NaN, 110, 6), 1);
    assert.equal(gridColumns(Number.POSITIVE_INFINITY, 110, 6), 1);
    assert.equal(gridColumns(390, 0, 6), 1);
    assert.equal(gridColumns(390, -10, 6), 1);
    assert.equal(gridColumns(390, Number.NaN, 6), 1);
    assert.equal(gridColumns(390, 110, Number.NaN), 1);
    assert.equal(gridColumns(390, 110, -1), 1);
  });

  it('accepts a zero gap', () => {
    assert.equal(gridColumns(400, 100, 0), 4);
  });
});

describe('sheetPresentation', () => {
  it('is a bottom sheet on phone and a form sheet otherwise', () => {
    assert.equal(sheetPresentation('phone'), 'bottom');
    assert.equal(sheetPresentation('medium'), 'form');
    assert.equal(sheetPresentation('tablet'), 'form');
  });
});

describe('resolveSnapPoint', () => {
  it('resolves percentages against the given height', () => {
    assert.equal(resolveSnapPoint('50%', 812), 406);
    assert.equal(resolveSnapPoint('44.5%', 1000), 445);
  });
  it('caps absolute values at the height', () => {
    assert.equal(resolveSnapPoint(300, 812), 300);
    assert.equal(resolveSnapPoint(2000, 812), 812);
  });
  it('falls back to half the height for an unreadable snap point', () => {
    assert.equal(resolveSnapPoint('tall', 800), 400);
  });
});

describe('formSheetSize', () => {
  it('is 540 wide; percentages resolve against the 844pt phone reference', () => {
    assert.equal(FORM_SHEET_WIDTH, 540);
    assert.equal(FORM_SHEET_MAX_HEIGHT_FRACTION, 0.8);
    assert.equal(FORM_SHEET_REFERENCE_HEIGHT, 844);
    // ShowActionSheet's 58% on an 820x1180 iPad: 0.58 * 844, not 0.58 * 1180.
    assert.deepEqual(formSheetSize(820, 1180, '58%'), { width: 540, height: 490 });
    assert.deepEqual(formSheetSize(1366, 1024, '44%'), { width: 540, height: 371 });
  });

  it('uses an absolute snap point as given', () => {
    assert.deepEqual(formSheetSize(820, 1180, 400), { width: 540, height: 400 });
  });

  it('caps the height at 80% of a short window', () => {
    // 80% of 844 = 675pt; capped at 80% of a 500pt window = 400.
    assert.deepEqual(formSheetSize(1024, 500, '80%'), { width: 540, height: 400 });
    assert.deepEqual(formSheetSize(1366, 1024, 2000), { width: 540, height: 819 });
  });

  it('leaves a margin when the window is narrower than the sheet', () => {
    assert.deepEqual(formSheetSize(560, 800, 300), { width: 528, height: 300 });
  });

  it('never returns a negative or non-finite size', () => {
    assert.deepEqual(formSheetSize(0, 0, 300), { width: 0, height: 0 });
    assert.deepEqual(formSheetSize(Number.NaN, 800, Number.NaN), { width: 0, height: 0 });
    assert.deepEqual(formSheetSize(820, 1180, -5), { width: 540, height: 0 });
  });
});

describe('fitSheetHeight', () => {
  it('is body + chrome on a form sheet (no blank band under the last row)', () => {
    assert.deepEqual(SHEET_CHROME, { bottom: 48, form: 40 });
    // ShowActionSheet, past show: 8pt top padding + 3 rows x 48pt.
    assert.equal(fitSheetHeight(152, 'form', 1180), 192);
  });

  it('adds the bottom safe-area inset on a bottom sheet', () => {
    // Five rows on a watching show with a ticket URL, iPhone with a home indicator.
    assert.equal(fitSheetHeight(248, 'bottom', 844, 34), 330);
    assert.equal(fitSheetHeight(248, 'bottom', 667), 296);
  });

  it('caps at 90% (bottom) / 80% (form) of the window; the body scrolls past that', () => {
    assert.equal(fitSheetHeight(2000, 'bottom', 667, 0), 600);
    assert.equal(fitSheetHeight(2000, 'form', 1024), 819);
  });

  it('rounds up fractional (font-scaled) content and ignores junk input', () => {
    assert.equal(fitSheetHeight(150.2, 'form', 1180), 191);
    assert.equal(fitSheetHeight(Number.NaN, 'form', 1180), 40);
    assert.equal(fitSheetHeight(100, 'bottom', 844, Number.NaN), 148);
    assert.equal(fitSheetHeight(100, 'bottom', -1), 0);
  });
});

describe('tabBarSideInset', () => {
  it('centres a 560 bar on medium', () => {
    assert.equal(TAB_BAR_MEDIUM_MAX_WIDTH, 560);
    assert.equal(tabBarSideInset('medium', 820), 130);
    assert.equal(tabBarSideInset('medium', 744), 92);
  });

  it('is zero on phone, tablet and when the window is narrower than the cap', () => {
    assert.equal(tabBarSideInset('phone', 390), 0);
    assert.equal(tabBarSideInset('tablet', 1366), 0);
    assert.equal(tabBarSideInset('medium', 500), 0);
    assert.equal(tabBarSideInset('medium', Number.NaN), 0);
  });
});

describe('splitSidebarWidth', () => {
  it('clamps to the 320pt floor at the narrow end of tablet', () => {
    // Smallest windows that count as tablet (900 threshold, Pro Max
    // landscape): 32% would dip below a readable card width.
    assert.equal(splitSidebarWidth(900), SPLIT_SIDEBAR_MIN_WIDTH);
    assert.equal(splitSidebarWidth(932), SPLIT_SIDEBAR_MIN_WIDTH);
  });

  it('is proportional (~32%) in the middle of the range', () => {
    // 13" iPad portrait / 11" iPad landscape.
    assert.equal(splitSidebarWidth(1024), Math.round(1024 * 0.32));
    assert.equal(splitSidebarWidth(1180), Math.round(1180 * 0.32));
  });

  it('clamps to the 380pt cap on wide landscape', () => {
    assert.equal(splitSidebarWidth(1366), SPLIT_SIDEBAR_MAX_WIDTH);
  });

  it('detail pane keeps the majority of the window at every tablet width', () => {
    for (const width of [900, 932, 1024, 1180, 1366]) {
      const sidebar = splitSidebarWidth(width);
      assert.ok(
        width - sidebar > sidebar,
        `detail pane (${width - sidebar}) should out-measure the sidebar (${sidebar}) at ${width}pt`,
      );
    }
  });

  it('falls back to the floor for zero / negative / non-finite widths', () => {
    assert.equal(splitSidebarWidth(0), SPLIT_SIDEBAR_MIN_WIDTH);
    assert.equal(splitSidebarWidth(-50), SPLIT_SIDEBAR_MIN_WIDTH);
    assert.equal(splitSidebarWidth(Number.NaN), SPLIT_SIDEBAR_MIN_WIDTH);
  });
});

describe('nextSize', () => {
  it('returns the same object when width and height are unchanged', () => {
    const prev = { width: 820, height: 1180 };
    assert.equal(nextSize(prev, { width: 820, height: 1180 }), prev);
  });

  it('returns the new size when width or height changed', () => {
    const prev = { width: 820, height: 1180 };
    assert.deepEqual(nextSize(prev, { width: 1180, height: 820 }), { width: 1180, height: 820 });
    assert.deepEqual(nextSize(prev, { width: 820, height: 1000 }), { width: 820, height: 1000 });
  });
});

describe('hooks', () => {
  it('useBreakpoint and useLayout are exported as functions', () => {
    assert.equal(typeof useBreakpoint, 'function');
    assert.equal(typeof useLayout, 'function');
  });
});

describe('padsSideSafeArea', () => {
  it('pads ordinary screens', () => {
    assert.equal(padsSideSafeArea('(tabs)'), true);
    assert.equal(padsSideSafeArea('search'), true);
    assert.equal(padsSideSafeArea('[id]'), true);
  });

  it('leaves the media lightbox edge to edge', () => {
    assert.equal(padsSideSafeArea('media/[id]'), false);
  });

  it('names only routes that exist', () => {
    for (const route of FULL_BLEED_ROUTES) {
      assert.ok(existsSync(join(APP_DIR, `${route}.tsx`)), `app/${route}.tsx is missing`);
    }
  });
});

describe('tabBarSideInset with side safe areas', () => {
  it('centres the column in the width left after the side insets', () => {
    // 820 wide with an 84pt right inset: (820 - 84 - 560) / 2.
    assert.equal(tabBarSideInset('medium', 820, 84), 88);
  });

  it('ignores negative or unreadable insets', () => {
    assert.equal(tabBarSideInset('medium', 820, -10), 130);
    assert.equal(tabBarSideInset('medium', 820, Number.NaN), 130);
  });

  it('stays zero off medium', () => {
    assert.equal(tabBarSideInset('tablet', 951, 84), 0);
  });
});
