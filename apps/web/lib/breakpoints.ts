/**
 * The four web width classes. One set replaces every stray breakpoint.
 * CSS uses the literal values (`@media (min-width: 900px)`); JS reads
 * width only through `useWidthClass()`.
 *
 *   compact   under 600     phones
 *   medium    600 to 899    tablets in portrait, half-width windows
 *   expanded  900 to 1199   small laptops, tablets in landscape
 *   wide      1200 and up   desktops
 */
export type WidthClass = 'compact' | 'medium' | 'expanded' | 'wide';

export const BREAKPOINTS = { medium: 600, expanded: 900, wide: 1200 } as const;

/** Classify a viewport width. Non-finite or negative widths are `compact`. */
export function widthClassFor(width: number): WidthClass {
  if (!(width >= BREAKPOINTS.medium)) return 'compact';
  if (width < BREAKPOINTS.expanded) return 'medium';
  if (width < BREAKPOINTS.wide) return 'expanded';
  return 'wide';
}
