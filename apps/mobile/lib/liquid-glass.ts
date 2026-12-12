/**
 * Liquid Glass gating (iOS 26+).
 *
 * Glass is a navigation and controls layer: the tab bar, floating map
 * controls, top-bar buttons and sheets. Content (lists, cards, tickets)
 * stays opaque. Everything here decides whether a surface may use it;
 * the components fall back to today's solid Datebook surfaces otherwise.
 *
 * Two answers, kept apart on purpose:
 *
 *   - `shouldUseNativeTabs`: the system tab bar (`expo-router`'s native
 *     tabs, a real `UITabBarController`), which picks up Liquid Glass on
 *     its own. iPhone only. On iPad the system bar moves to the top of the
 *     window and has no left icon rail, so iPad keeps the JS bar (medium)
 *     and rail (tablet). It reads only values that never change while the
 *     app runs (OS, idiom, glass support), because swapping the navigator
 *     remounts every tab and drops its state. Keying on the idiom rather
 *     than the window width means an iPhone whose window widens (iPhone
 *     Duo inner screen, landscape) keeps the same navigator.
 *   - `useGlassSurfaces`: whether our own `GlassView` surfaces render. Same
 *     support check, minus the iPad rule, and off while Reduce Transparency
 *     is on (the solid surface reads better than a frosted grey one). This
 *     one follows the setting live.
 *
 * Android, the Expo web bundle and iOS before 26 get `false` from both.
 *
 * `expo-glass-effect` and `react-native` load through a wrapped require()
 * (see lib/responsive.ts for the same pattern) so the unit tests can
 * import this module under plain Node and inject their own deps.
 */

import { useEffect, useState } from 'react';

export interface GlassDeps {
  /** `Platform.OS`. */
  os: string;
  /** `Platform.isPad` (iOS only; false elsewhere). */
  isPad: boolean;
  /** `expo-glass-effect`'s `isLiquidGlassAvailable`. */
  isLiquidGlassAvailable: () => boolean;
  /** `expo-glass-effect`'s `isGlassEffectAPIAvailable` (guards early iOS 26 betas). */
  isGlassEffectAPIAvailable: () => boolean;
  /** `AccessibilityInfo.isReduceTransparencyEnabled`. */
  isReduceTransparencyEnabled: () => Promise<boolean>;
  /** Subscribe to `AccessibilityInfo`'s `reduceTransparencyChanged`. */
  onReduceTransparencyChanged: (listener: (enabled: boolean) => void) => { remove: () => void };
}

const NO_GLASS: GlassDeps = {
  os: 'unknown',
  isPad: false,
  isLiquidGlassAvailable: () => false,
  isGlassEffectAPIAvailable: () => false,
  isReduceTransparencyEnabled: () => Promise.resolve(false),
  onReduceTransparencyChanged: () => ({ remove: () => {} }),
};

let depsOverride: GlassDeps | null = null;
let cachedDeps: GlassDeps | null = null;

function loadDeps(): GlassDeps {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as typeof import('react-native');
    const os = rn.Platform.OS;
    if (os !== 'ios') return { ...NO_GLASS, os };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const glass = require('expo-glass-effect') as typeof import('expo-glass-effect');
    const a11y = rn.AccessibilityInfo;
    return {
      os,
      isPad: Boolean((rn.Platform as { isPad?: boolean }).isPad),
      isLiquidGlassAvailable: glass.isLiquidGlassAvailable,
      isGlassEffectAPIAvailable: glass.isGlassEffectAPIAvailable,
      isReduceTransparencyEnabled: () => a11y.isReduceTransparencyEnabled(),
      onReduceTransparencyChanged: (listener) =>
        a11y.addEventListener('reduceTransparencyChanged', listener),
    };
  } catch {
    return NO_GLASS;
  }
}

/** The runtime deps (or the test override). */
export function getGlassDeps(): GlassDeps {
  if (depsOverride) return depsOverride;
  cachedDeps ??= loadDeps();
  return cachedDeps;
}

/** Test hook: inject deps, or pass null to go back to the real ones. */
export function __setGlassDepsForTest(deps: GlassDeps | null): void {
  depsOverride = deps;
}

/** iOS with the Liquid Glass components present. Never throws. */
export function hasLiquidGlass(deps: GlassDeps = getGlassDeps()): boolean {
  if (deps.os !== 'ios') return false;
  try {
    return deps.isLiquidGlassAvailable() && deps.isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
}

/** The system tab bar: Liquid Glass on an iPhone. See the header for why not iPad. */
export function shouldUseNativeTabs(deps: GlassDeps = getGlassDeps()): boolean {
  return hasLiquidGlass(deps) && !deps.isPad;
}

/** Our own glass surfaces: Liquid Glass present and Reduce Transparency off. */
export function glassSurfacesEnabled(available: boolean, reduceTransparency: boolean): boolean {
  return available && !reduceTransparency;
}

/**
 * Whether `GlassView` surfaces render right now. Starts from the support
 * check, then turns off (and back on) with Reduce Transparency.
 */
export function useGlassSurfaces(): boolean {
  const deps = getGlassDeps();
  const available = hasLiquidGlass(deps);
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    if (!available) return undefined;
    let live = true;
    deps
      .isReduceTransparencyEnabled()
      .then((enabled) => {
        if (live) setReduceTransparency(enabled);
      })
      .catch(() => {
        // Unknown: keep glass on, the system still softens it.
      });
    const sub = deps.onReduceTransparencyChanged((enabled) => {
      if (live) setReduceTransparency(enabled);
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [available, deps]);

  return glassSurfacesEnabled(available, reduceTransparency);
}

/**
 * `#rrggbb` (or `#rgb`) plus an alpha as `rgba(...)`, for tinting glass
 * with a theme surface colour. Anything else is returned unchanged.
 */
export function withAlpha(color: string, alpha: number): string {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  const parts = short
    ? short.slice(1).map((c) => parseInt(c + c, 16))
    : long
      ? long.slice(1).map((c) => parseInt(c, 16))
      : null;
  if (!parts) return color;
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${a})`;
}
