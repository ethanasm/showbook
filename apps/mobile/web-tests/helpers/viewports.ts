import { breakpointForWidth, type Breakpoint } from '../../lib/responsive';

// The iPhone and iPad window sizes the size-class audit loads every route at
// (plan Task 3.4). The class comes from the window width (lib/responsive.ts):
// phone under 600, medium 600 to 899, tablet 900 and up.

export type SizeClass = Breakpoint;

export interface AuditViewport {
  width: number;
  height: number;
  /** What the size stands for. */
  device: string;
}

export const SIZE_CLASS_VIEWPORTS: readonly AuditViewport[] = [
  { width: 320, height: 700, device: 'iPad Slide Over / small iPhone' },
  { width: 390, height: 844, device: 'iPhone 14/15' },
  { width: 507, height: 1024, device: 'iPad 13 inch Split View, one third' },
  { width: 678, height: 1024, device: 'iPad 13 inch Split View, half' },
  { width: 744, height: 1133, device: 'iPad mini portrait' },
  { width: 820, height: 1180, device: 'iPad 10.9/11 inch portrait' },
  { width: 1180, height: 820, device: 'iPad 10.9/11 inch landscape' },
  { width: 981, height: 1024, device: 'iPad 13 inch Split View, two thirds' },
  { width: 1024, height: 1366, device: 'iPad 13 inch portrait' },
  { width: 1366, height: 1024, device: 'iPad 13 inch landscape' },
];

/** The app's own rule, so the audit can't drift from it. */
export const sizeClassFor = (width: number): SizeClass => breakpointForWidth(width);

/** `390x844`: the key used in test titles and the fixme registry. */
export const viewportKey = (v: { width: number; height: number }): string => `${v.width}x${v.height}`;

/** iPad 10.9/11 inch landscape, the tablet size tablet-split-view.spec.ts drives. */
export const IPAD_11_LANDSCAPE = { width: 1180, height: 820 } as const;
/** iPad 10.9/11 inch portrait, the medium size the rotation case starts at. */
export const IPAD_11_PORTRAIT = { width: 820, height: 1180 } as const;
