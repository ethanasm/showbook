/**
 * Map pin geometry and colour. Pure, unit-tested in Node.
 *
 * Datebook pins are a solid disc in the kind's *ink* (not the solid
 * `kindColor`), ringed in the page `bg`, with the show count in `bg` on top.
 * The solid kind colours fail 4.5:1 for that count label in places (white on
 * light festival about 4.47, dark text on dark comedy about 4.0, white on
 * dark concert about 3.5); every ink clears it in both themes and matches the
 * web Map and the mockups. A selected pin gains an `accent` ring and an
 * outer `ink` ring.
 */

import { kindInk, type ThemeMode } from './theme-utils';

/** Pins of one show are this wide; the disc grows with the count to the max. */
export const PIN_MIN_DIAMETER = 20;
export const PIN_MAX_DIAMETER = 48;
/** The `bg` ring that lifts a pin off the map. */
export const PIN_RING = 3;
/** Selected: an accent ring, then an ink ring outside it. */
export const PIN_SELECTED_ACCENT_RING = 4;
export const PIN_SELECTED_INK_RING = 3;

export function pinDiameter(count: number): number {
  const n = Number.isFinite(count) && count > 0 ? count : 1;
  return Math.round(Math.max(PIN_MIN_DIAMETER, Math.min(PIN_MAX_DIAMETER, 16 + n * 3)));
}

/** Full footprint of the marker view, rings included. */
export function pinFootprint(count: number, selected: boolean): number {
  const rings = selected ? PIN_SELECTED_ACCENT_RING + PIN_SELECTED_INK_RING : PIN_RING;
  return pinDiameter(count) + 2 * rings;
}

/** Counts show from two shows up; a lone show is a plain disc. */
export function pinShowsCount(count: number): boolean {
  return Number.isFinite(count) && count >= 2;
}

export function pinCountFontSize(count: number): number {
  return pinDiameter(count) >= 32 ? 14 : 12;
}

export interface PinColors {
  fill: string;
  label: string;
  ring: string;
}

/** Disc fill, count label and ring for a kind in a theme. `bg` is that theme's page colour. */
export function pinColors(kind: string, mode: ThemeMode, bg: string): PinColors {
  return { fill: kindInk(kind, mode), label: bg, ring: bg };
}
