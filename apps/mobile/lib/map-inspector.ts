/**
 * Map venue inspector: shape per width class and the phone sheet's detents.
 *
 * Datebook (plan section 3.2, Map row):
 *   phone   bottom sheet across the map, three detents (peek, half, full)
 *   medium  the same sheet, capped at 480 and anchored bottom-left as a card
 *   tablet  a floating 360pt side panel, top-right, sized to its content
 *
 * The inspector is not modal: the map stays live around it, so tapping
 * another pin swaps what it shows. Pure module, unit-tested in Node.
 */

import type { Breakpoint } from './responsive';

export type InspectorDetent = 'peek' | 'half' | 'full';

export type InspectorShape =
  | { kind: 'sheet'; anchored: 'stretch' }
  | { kind: 'sheet'; anchored: 'left'; width: number; inset: number }
  | { kind: 'panel'; width: number; inset: number };

export const INSPECTOR_MEDIUM_MAX_WIDTH = 480;
export const INSPECTOR_PANEL_WIDTH = 360;
/** Gap between a floating inspector and the edge of the map. */
export const INSPECTOR_INSET = 16;
/** Peek: handle plus the venue header row. */
export const INSPECTOR_PEEK_HEIGHT = 112;
/** Room left above a full-height sheet so a strip of map stays tappable. */
export const INSPECTOR_FULL_TOP_GAP = 24;
const HALF_FRACTION = 0.55;
/** Drag release faster than this (pt per ms) moves one detent in its direction. */
const FLICK_VELOCITY = 0.5;

const ORDER: readonly InspectorDetent[] = ['peek', 'half', 'full'];

function finiteOrZero(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function inspectorShape(bp: Breakpoint, mapWidth: number): InspectorShape {
  if (bp === 'tablet') {
    return { kind: 'panel', width: INSPECTOR_PANEL_WIDTH, inset: INSPECTOR_INSET };
  }
  if (bp === 'medium') {
    const room = finiteOrZero(mapWidth) - 2 * INSPECTOR_INSET;
    return {
      kind: 'sheet',
      anchored: 'left',
      width: Math.max(0, Math.min(INSPECTOR_MEDIUM_MAX_WIDTH, room)),
      inset: INSPECTOR_INSET,
    };
  }
  return { kind: 'sheet', anchored: 'stretch' };
}

/** Height the sheet may use: the map area, less the inset of a floating card. */
export function sheetAvailableHeight(shape: InspectorShape, mapHeight: number): number {
  const h = finiteOrZero(mapHeight);
  if (shape.kind === 'sheet' && shape.anchored === 'left') {
    return Math.max(0, h - 2 * shape.inset);
  }
  return h;
}

/** Tallest a tablet panel may grow before its list scrolls. */
export function panelMaxHeight(shape: InspectorShape, mapHeight: number): number {
  const inset = shape.kind === 'sheet' && shape.anchored === 'stretch' ? 0 : shape.inset;
  return Math.max(0, finiteOrZero(mapHeight) - 2 * inset);
}

export function detentHeight(detent: InspectorDetent, available: number): number {
  const h = finiteOrZero(available);
  const peek = Math.min(INSPECTOR_PEEK_HEIGHT, h);
  const full = Math.max(peek, h - INSPECTOR_FULL_TOP_GAP);
  if (detent === 'peek') return peek;
  if (detent === 'full') return full;
  return Math.min(full, Math.max(peek, Math.round(h * HALF_FRACTION)));
}

/** Where a sheet opens. An aggregate carries a filter rail and a zoom button, so it opens taller. */
export function initialDetent(isAggregate: boolean): InspectorDetent {
  return isAggregate ? 'full' : 'half';
}

/** Tapping the handle walks half, full, peek, then back to half. */
export function nextDetent(detent: InspectorDetent): InspectorDetent {
  if (detent === 'half') return 'full';
  if (detent === 'full') return 'peek';
  return 'half';
}

/** One step taller (`up`) or shorter, stopping at the ends. Screen-reader increment / decrement. */
export function stepDetent(detent: InspectorDetent, direction: 'up' | 'down'): InspectorDetent {
  const i = ORDER.indexOf(detent);
  const j = direction === 'up' ? Math.min(ORDER.length - 1, i + 1) : Math.max(0, i - 1);
  return ORDER[j]!;
}

/**
 * Detent to settle on after a drag ends at `height`. `velocityY` is the
 * gesture's vertical speed in pt/ms, positive downward. A flick moves one
 * detent from the nearest-below or nearest-above stop; otherwise the
 * nearest detent wins.
 */
export function snapDetent(height: number, velocityY: number, available: number): InspectorDetent {
  const heights = ORDER.map((d) => detentHeight(d, available));
  const h = Number.isFinite(height) ? height : heights[1]!;
  const v = Number.isFinite(velocityY) ? velocityY : 0;
  if (v > FLICK_VELOCITY) {
    for (let i = ORDER.length - 1; i >= 0; i -= 1) {
      if (heights[i]! < h - 1) return ORDER[i]!;
    }
    return 'peek';
  }
  if (v < -FLICK_VELOCITY) {
    for (let i = 0; i < ORDER.length; i += 1) {
      if (heights[i]! > h + 1) return ORDER[i]!;
    }
    return 'full';
  }
  let best = 0;
  for (let i = 1; i < ORDER.length; i += 1) {
    if (Math.abs(heights[i]! - h) < Math.abs(heights[best]! - h)) best = i;
  }
  return ORDER[best]!;
}

/** Clamp a live drag between the peek and full heights. */
export function clampSheetHeight(height: number, available: number): number {
  const min = detentHeight('peek', available);
  const max = detentHeight('full', available);
  if (!Number.isFinite(height)) return min;
  return Math.min(max, Math.max(min, height));
}

const DETENT_WORDS: Record<InspectorDetent, string> = {
  peek: 'peek',
  half: 'half height',
  full: 'full height',
};

/** Accessible name for the sheet handle: where it is and what a tap does. */
export function handleLabel(detent: InspectorDetent): string {
  return `Venue details at ${DETENT_WORDS[detent]}. Tap to show ${DETENT_WORDS[nextDetent(detent)]}.`;
}

/** Visits read newest first on the past layer, earliest first otherwise. */
export function visitsOrderLabel(layer: 'all' | 'past' | 'upcoming' | 'discoverable'): string {
  return layer === 'past' ? 'Newest first' : 'Earliest first';
}

/** The slice of React Native's `BackHandler` the inspector uses. */
export interface HardwareBackSource {
  addEventListener(
    event: 'hardwareBackPress',
    handler: () => boolean | null | undefined,
  ): { remove(): void };
}

/**
 * Android's back button closes the inspector instead of leaving the Map.
 * Returns the unsubscribe for a focus effect, or undefined off Android,
 * where there is no hardware back. The caller runs it from
 * `useFocusEffect`, so it only listens while the Map screen is focused:
 * the inspector stays mounted under a pushed screen or behind another tab,
 * and a listener added after React Navigation's runs first, so an unscoped
 * one would swallow back presses meant for whatever is on top.
 */
export function closeOnHardwareBack(
  os: string,
  backHandler: HardwareBackSource,
  onClose: () => void,
): (() => void) | undefined {
  if (os !== 'android') return undefined;
  const sub = backHandler.addEventListener('hardwareBackPress', () => {
    onClose();
    return true;
  });
  return () => sub.remove();
}
