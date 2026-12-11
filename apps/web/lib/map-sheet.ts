/**
 * Bottom-sheet detents for the Map venue inspector under 900 wide.
 *
 *   peek   the venue name and the Follow / Log a visit actions
 *   half   half the map, so pins stay visible above it
 *   full   the whole map area less a small gap at the top
 */
export type SheetDetent = 'peek' | 'half' | 'full';

export const SHEET_DETENTS: readonly SheetDetent[] = ['peek', 'half', 'full'];

/** Peek height in px: handle, header and the action row. */
export const SHEET_PEEK_PX = 208;
/** Gap left above the sheet at the full detent, in px. */
export const SHEET_TOP_GAP_PX = 12;

/** Pixel height of each detent inside an area `areaPx` tall. */
export function detentHeights(areaPx: number): Record<SheetDetent, number> {
  const area = Math.max(0, areaPx);
  const full = Math.max(0, area - SHEET_TOP_GAP_PX);
  const peek = Math.min(SHEET_PEEK_PX, full);
  const half = Math.min(full, Math.max(peek, Math.round(area / 2)));
  return { peek, half, full };
}

/** The detent whose height is nearest `heightPx`. Ties go to the smaller. */
export function nearestDetent(heightPx: number, areaPx: number): SheetDetent {
  const heights = detentHeights(areaPx);
  let best: SheetDetent = 'peek';
  let bestDist = Infinity;
  for (const d of SHEET_DETENTS) {
    const dist = Math.abs(heights[d] - heightPx);
    if (dist < bestDist) {
      best = d;
      bestDist = dist;
    }
  }
  return best;
}

/** One step up (toward full) or down (toward peek), clamped at the ends. */
export function stepDetent(current: SheetDetent, dir: 1 | -1): SheetDetent {
  const i = SHEET_DETENTS.indexOf(current);
  const next = Math.max(0, Math.min(SHEET_DETENTS.length - 1, i + dir));
  return SHEET_DETENTS[next]!;
}

/** The handle cycles peek, half, full, then back to peek. */
export function cycleDetent(current: SheetDetent): SheetDetent {
  const i = SHEET_DETENTS.indexOf(current);
  return SHEET_DETENTS[(i + 1) % SHEET_DETENTS.length]!;
}

/** Pin radius in px for a venue with `count` shows: 12 for one, up to 28. */
export function pinRadius(count: number): number {
  return Math.max(12, Math.min(28, 10 + Math.max(0, count) * 2));
}
