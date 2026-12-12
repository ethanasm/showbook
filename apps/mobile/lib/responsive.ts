/**
 * Responsive helpers — three width classes from the window width:
 * phone (< 600pt), medium (600-899pt) and tablet (>= 900pt). The class
 * follows the window, not the device, and updates on rotation, Split View
 * and Stage Manager resizes. Medium layouts are built per screen; until a
 * screen does, medium takes its phone path.
 *
 * Single source of truth for the width class (phone / medium / tablet).
 * The tab shell renders on every class, but at "tablet" the Shows tab
 * composes a two-pane list / detail split (components/SplitViewLayout)
 * instead of pushing detail as a stack route. The threshold matches the
 * design source's iPad-portrait floor; iPhone Pro Max landscape (~932pt)
 * DOES count as "tablet" by this rule, which is the intended behaviour —
 * a sidebar + detail pair fits fine at that width.
 *
 * Crossing a class boundary while the app runs (rotation, Split View) must
 * not remount the screen or drop its state: see the rule on `useLayout`.
 *
 * Why the require() dance for react-native: this module is imported by
 * the test runner (apps/mobile/lib/__tests__/responsive.test.ts) in plain
 * Node via tsx, where react-native cannot be transformed (Flow types in
 * its index.js trip esbuild). Wrapping the load lets pure exports
 * (`isLargeScreen`, `breakpointForWidth`) be tested directly while the
 * hook still subscribes to Dimensions in the real app runtime.
 */

import { useEffect, useState } from 'react';

export type Breakpoint = 'phone' | 'medium' | 'tablet';

export const MEDIUM_MIN_WIDTH = 600;
export const TABLET_MIN_WIDTH = 900;

export function isLargeScreen(width: number): boolean {
  return Number.isFinite(width) && width >= TABLET_MIN_WIDTH;
}

/**
 * The class for a window width. Switch layouts on it without switching
 * element trees, or keep the state above the switch: see `useLayout`.
 */
export function breakpointForWidth(width: number): Breakpoint {
  if (!Number.isFinite(width) || width <= 0) return 'phone';
  if (isLargeScreen(width)) return 'tablet';
  return width >= MEDIUM_MIN_WIDTH ? 'medium' : 'phone';
}

/**
 * Column kinds: `form` (640: forms, settings, single-column detail), `list`
 * (720: timelines and feeds) and `narrow` (480: the centred sign-in, first
 * run, offline and over-quota screens).
 */
export type ContentColumnKind = 'form' | 'list' | 'narrow';

const CONTENT_MAX_WIDTH: Record<ContentColumnKind, number> = { form: 640, list: 720, narrow: 480 };

/** Readable column cap: undefined on phone (full width), else 640 form / 720 list / 480 narrow. */
export function contentMaxWidth(bp: Breakpoint, kind: ContentColumnKind): number | undefined {
  if (bp === 'phone') return undefined;
  return CONTENT_MAX_WIDTH[kind];
}

/** What `contentColumnStyle` returns: plain values, so it needs no react-native types. */
export interface ContentColumnStyle {
  width: '100%';
  alignSelf: 'center';
  maxWidth: number | undefined;
}

/**
 * The capped, centred column as a style. `ContentColumn` uses it, and so
 * does a scroller's `contentContainerStyle` when the content can't be
 * wrapped in a View, as with a FlatList's rows: the scroller stays full
 * width, the cap sits on its content, and the side margins scroll with the
 * list. See components/design-system/ContentColumn.tsx for which to use where.
 */
export function contentColumnStyle(kind: ContentColumnKind, bp: Breakpoint): ContentColumnStyle {
  return { width: '100%', alignSelf: 'center', maxWidth: contentMaxWidth(bp, kind) };
}

/**
 * Columns for a grid of tiles at least `minTile` wide separated by `gap`:
 * the largest n >= 1 with n*minTile + (n-1)*gap <= width, i.e.
 * floor((width + gap) / (minTile + gap)).
 */
export function gridColumns(width: number, minTile: number, gap: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(minTile) || !Number.isFinite(gap)) return 1;
  if (width <= 0 || minTile <= 0 || gap < 0) return 1;
  return Math.max(1, Math.floor((width + gap) / (minTile + gap)));
}

export function sheetPresentation(bp: Breakpoint): 'bottom' | 'form' {
  return bp === 'phone' ? 'bottom' : 'form';
}

/** Centred form sheet on medium and tablet: 540pt wide, at most 80% of the window tall. */
export const FORM_SHEET_WIDTH = 540;
export const FORM_SHEET_MAX_HEIGHT_FRACTION = 0.8;
/**
 * Percentage snap points are tuned for a phone. A form sheet resolves them
 * against this phone height (iPhone 14/15, 844pt) rather than the iPad
 * window, so "44%" stays the ~370pt card its content was laid out for.
 */
export const FORM_SHEET_REFERENCE_HEIGHT = 844;
/** Breathing room either side of a form sheet when the window is barely wider than it. */
const FORM_SHEET_SIDE_MARGIN = 16;

function finiteOrZero(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Resolve a Sheet snap point ("50%" or an absolute pt value) against a
 * height. Absolute values are capped at that height; anything unreadable
 * falls back to half of it.
 */
export function resolveSnapPoint(snapPoint: string | number, height: number): number {
  if (typeof snapPoint === 'number') return Math.min(snapPoint, height);
  const percentMatch = snapPoint.match(/^(\d+(?:\.\d+)?)%$/);
  if (percentMatch) {
    const percent = Number(percentMatch[1]);
    if (Number.isFinite(percent)) return Math.round(height * (percent / 100));
  }
  return Math.round(height * 0.5);
}

/**
 * Size of the centred form sheet for a window and a Sheet snap point.
 * Width is 540, less a margin when the window is narrower. Height: a
 * percentage resolves against `FORM_SHEET_REFERENCE_HEIGHT`, an absolute
 * pt value is used as given; either way it is capped at 80% of the window.
 */
export function formSheetSize(
  windowWidth: number,
  windowHeight: number,
  snapPoint: string | number,
): { width: number; height: number } {
  const w = finiteOrZero(windowWidth);
  const h = finiteOrZero(windowHeight);
  const requested =
    typeof snapPoint === 'number'
      ? snapPoint
      : resolveSnapPoint(snapPoint, FORM_SHEET_REFERENCE_HEIGHT);
  return {
    width: Math.min(FORM_SHEET_WIDTH, Math.max(0, w - 2 * FORM_SHEET_SIDE_MARGIN)),
    height: Math.min(finiteOrZero(requested), Math.floor(h * FORM_SHEET_MAX_HEIGHT_FRACTION)),
  };
}

/**
 * Vertical chrome a Sheet adds around its body, in pt, including the
 * hairline border(s). Bottom: 10 top padding + 5 handle + 14 handle gap +
 * 18 bottom padding + 1 top hairline. Form: 20 + 18 padding + 2 hairlines.
 * Keep in step with the paddings in `components/Sheet.tsx`.
 */
export const SHEET_CHROME = { bottom: 48, form: 40 } as const;
/** A content-fitted bottom sheet stops at 90% of the window, then its body scrolls. */
export const FIT_BOTTOM_SHEET_MAX_HEIGHT_FRACTION = 0.9;

/**
 * Height of a Sheet sized to its body (`Sheet`'s `contentHeight`), rather
 * than to a snap point: body + chrome, plus the bottom safe-area inset on
 * a bottom sheet so the last row clears the home indicator. Capped at 90%
 * of the window (bottom) or 80% (form); past the cap the body scrolls.
 */
export function fitSheetHeight(
  contentHeight: number,
  presentation: 'bottom' | 'form',
  windowHeight: number,
  bottomInset = 0,
): number {
  const content = finiteOrZero(contentHeight);
  const h = finiteOrZero(windowHeight);
  if (presentation === 'form') {
    return Math.min(
      Math.ceil(content + SHEET_CHROME.form),
      Math.floor(h * FORM_SHEET_MAX_HEIGHT_FRACTION),
    );
  }
  return Math.min(
    Math.ceil(content + SHEET_CHROME.bottom + finiteOrZero(bottomInset)),
    Math.floor(h * FIT_BOTTOM_SHEET_MAX_HEIGHT_FRACTION),
  );
}

/**
 * The body height a content-fitted sheet should use after its ScrollView
 * reports `measured`: the measurement when it moved by a point or more,
 * otherwise `current` (so a sub-point jitter can't loop setState). Zero or
 * unreadable measurements keep `current`.
 */
export function nextMeasuredHeight(current: number | null, measured: number): number | null {
  if (!Number.isFinite(measured) || measured <= 0) return current;
  if (current !== null && Math.abs(measured - current) < 1) return current;
  return measured;
}

/** The bottom tab bar's cells are capped at this width on `medium`. */
export const TAB_BAR_MEDIUM_MAX_WIDTH = 560;

/**
 * Horizontal padding that centres the bottom tab bar's cells in a
 * `TAB_BAR_MEDIUM_MAX_WIDTH` column on `medium`. The bar's background still
 * spans the window. Zero on phone (full width) and tablet (left rail).
 * `sideInsets` is the window's left plus right safe-area inset: the tab
 * navigator sits inside the side safe-area wrapper, so its bar is that much
 * narrower than the window and the column centres in what's left.
 */
export function tabBarSideInset(bp: Breakpoint, width: number, sideInsets = 0): number {
  if (bp !== 'medium' || !Number.isFinite(width)) return 0;
  const padding = Number.isFinite(sideInsets) && sideInsets > 0 ? sideInsets : 0;
  return Math.max(0, Math.floor((width - padding - TAB_BAR_MEDIUM_MAX_WIDTH) / 2));
}

export const SPLIT_SIDEBAR_MIN_WIDTH = 320;
export const SPLIT_SIDEBAR_MAX_WIDTH = 380;
const SPLIT_SIDEBAR_FRACTION = 0.32;

/**
 * Width of the Shows split-view list sidebar for a given window width:
 * ~32% of the window, clamped to 320–380pt — the iPad-sidebar register
 * (Apple's split-view sidebars sit around 320pt). The floor keeps
 * ShowCard headliners from truncating; the cap stops the sidebar from
 * stretching cards into a sparse, hard-to-scan strip on a 13" iPad in
 * landscape (1366pt → 380 + 986 split).
 */
export function splitSidebarWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return SPLIT_SIDEBAR_MIN_WIDTH;
  return Math.min(
    SPLIT_SIDEBAR_MAX_WIDTH,
    Math.max(SPLIT_SIDEBAR_MIN_WIDTH, Math.round(width * SPLIT_SIDEBAR_FRACTION)),
  );
}

/**
 * Routes that draw edge to edge and inset their own controls, so the
 * navigators' side safe-area wrapper (`components/SideSafeAreaLayout`)
 * leaves them alone. The media lightbox pages by the full window width; side
 * padding would make every swipe drift and clip each photo.
 */
export const FULL_BLEED_ROUTES: ReadonlySet<string> = new Set(['media/[id]']);

/**
 * Whether a Stack screen's content is padded clear of the window's side safe
 * areas. iPhone Duo reports its sensor column as an 84pt right inset on both
 * of its screens; most other devices report none in portrait, where the
 * padding is zero.
 */
export function padsSideSafeArea(routeName: string): boolean {
  return !FULL_BLEED_ROUTES.has(routeName);
}

interface DimensionsApi {
  Dimensions: {
    get: (target: 'window' | 'screen') => { width: number; height: number };
    addEventListener: (
      type: 'change',
      listener: (info: { window: { width: number; height: number } }) => void,
    ) => { remove: () => void };
  };
}

let _rn: DimensionsApi | null = null;
let _rnTried = false;
function loadRN(): DimensionsApi | null {
  if (_rnTried) return _rn;
  _rnTried = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    _rn = require('react-native') as DimensionsApi;
  } catch {
    _rn = null;
  }
  return _rn;
}

export interface WindowSize {
  width: number;
  height: number;
}

/** Returns `prev` when `next` has the same width and height, so setState bails out. */
export function nextSize(prev: WindowSize, next: WindowSize): WindowSize {
  return prev.width === next.width && prev.height === next.height
    ? prev
    : { width: next.width, height: next.height };
}

/**
 * The window size, its class, and a re-render when either changes.
 *
 * Rotation and resizes rule: crossing a class boundary (most often 900pt,
 * when an 11 inch iPad turns from portrait to landscape) must not remount
 * the screen. A screen that returns a different element tree per class,
 * e.g. `breakpoint === 'tablet' ? <SplitViewLayout list={<List/>} /> :
 * <List/>`, unmounts `<List/>` and mounts a new one when the window crosses
 * 900, so every piece of state inside it is lost: an open sheet closes, the
 * selection and filters reset, the scroll jumps to the top. Either
 *   - keep that state (sheet, selection, filter, scroll position) above the
 *     layout switch and pass it down, or
 *   - keep one element tree and switch only styles (widths, flex direction,
 *     whether the detail pane renders beside the list).
 * A screen with a split or two-column layout adds a rotation case to the
 * size-class audit (`rotationCase` in web-tests/helpers/rotation.ts), which
 * opens a sheet at 820x1180 and checks it is still open at 1180x820.
 */
export function useLayout(): { breakpoint: Breakpoint; width: number; height: number } {
  const [size, setSize] = useState<WindowSize>(() => {
    const rn = loadRN();
    return rn ? rn.Dimensions.get('window') : { width: 0, height: 0 };
  });
  useEffect(() => {
    const rn = loadRN();
    if (!rn) return;
    // A resize between the first render and this effect would be missed, so
    // re-read the window before subscribing.
    setSize((prev) => nextSize(prev, rn.Dimensions.get('window')));
    const sub = rn.Dimensions.addEventListener('change', ({ window }) => {
      setSize((prev) => nextSize(prev, window));
    });
    return () => sub.remove();
  }, []);
  return { breakpoint: breakpointForWidth(size.width), width: size.width, height: size.height };
}

export function useBreakpoint(): Breakpoint {
  return useLayout().breakpoint;
}

/** `contentColumnStyle` for the current window, for a scroller's `contentContainerStyle`. */
export function useContentColumnStyle(kind: ContentColumnKind): ContentColumnStyle {
  return contentColumnStyle(kind, useLayout().breakpoint);
}
