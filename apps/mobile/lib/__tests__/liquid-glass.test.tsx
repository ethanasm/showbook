/**
 * Unit tests for the Liquid Glass gates in lib/liquid-glass.ts. Deps are
 * injected through `__setGlassDepsForTest`, so neither react-native nor
 * expo-glass-effect loads under Node.
 */

import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — bundled type stubs are not installed for react-test-renderer; tests stay JS-typed.
import TestRenderer from 'react-test-renderer';

import {
  __setGlassDepsForTest,
  getGlassDeps,
  glassSurfacesEnabled,
  hasLiquidGlass,
  shouldUseNativeTabs,
  useGlassSurfaces,
  usesNativeTabs,
  watchReduceTransparency,
  withAlpha,
  type GlassDeps,
} from '../liquid-glass';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function makeDeps(overrides: Partial<GlassDeps> = {}): GlassDeps & {
  emit: (enabled: boolean) => void;
  removed: () => number;
} {
  let listener: ((enabled: boolean) => void) | null = null;
  let removed = 0;
  return {
    os: 'ios',
    isPad: false,
    isLiquidGlassAvailable: () => true,
    isGlassEffectAPIAvailable: () => true,
    isReduceTransparencyEnabled: () => Promise.resolve(false),
    onReduceTransparencyChanged: (l) => {
      listener = l;
      return {
        remove: () => {
          removed += 1;
          listener = null;
        },
      };
    },
    ...overrides,
    emit: (enabled) => listener?.(enabled),
    removed: () => removed,
  };
}

afterEach(() => {
  __setGlassDepsForTest(null);
});

describe('hasLiquidGlass', () => {
  it('is true on iOS with both glass checks passing', () => {
    assert.equal(hasLiquidGlass(makeDeps()), true);
  });

  it('is false off iOS whatever the checks say', () => {
    assert.equal(hasLiquidGlass(makeDeps({ os: 'android' })), false);
    assert.equal(hasLiquidGlass(makeDeps({ os: 'web' })), false);
  });

  it('is false before iOS 26 (components missing)', () => {
    assert.equal(hasLiquidGlass(makeDeps({ isLiquidGlassAvailable: () => false })), false);
  });

  it('is false on an iOS 26 beta without the glass API', () => {
    assert.equal(hasLiquidGlass(makeDeps({ isGlassEffectAPIAvailable: () => false })), false);
  });

  it('is false when a check throws', () => {
    const deps = makeDeps({
      isLiquidGlassAvailable: () => {
        throw new Error('native module missing');
      },
    });
    assert.equal(hasLiquidGlass(deps), false);
  });

  it('defaults to the injected deps', () => {
    __setGlassDepsForTest(makeDeps());
    assert.equal(hasLiquidGlass(), true);
    __setGlassDepsForTest(makeDeps({ os: 'android' }));
    assert.equal(hasLiquidGlass(), false);
  });
});

describe('shouldUseNativeTabs', () => {
  it('is true on an iPhone with Liquid Glass', () => {
    assert.equal(shouldUseNativeTabs(makeDeps()), true);
  });

  it('is false on iPad, which keeps the JS bar and rail', () => {
    assert.equal(shouldUseNativeTabs(makeDeps({ isPad: true })), false);
  });

  it('is false without Liquid Glass', () => {
    assert.equal(shouldUseNativeTabs(makeDeps({ isLiquidGlassAvailable: () => false })), false);
    assert.equal(shouldUseNativeTabs(makeDeps({ os: 'android' })), false);
  });

  it('defaults to the injected deps', () => {
    __setGlassDepsForTest(makeDeps({ isPad: true }));
    assert.equal(shouldUseNativeTabs(), false);
  });
});

describe('getGlassDeps', () => {
  it('returns the override when set', () => {
    const deps = makeDeps();
    __setGlassDepsForTest(deps);
    assert.equal(getGlassDeps(), deps);
  });

  it('falls back to no glass when react-native cannot load (plain Node)', () => {
    const deps = getGlassDeps();
    assert.equal(hasLiquidGlass(deps), false);
    assert.equal(deps.isPad, false);
    // The fallback's accessibility hooks are inert.
    deps.onReduceTransparencyChanged(() => {}).remove();
    return deps.isReduceTransparencyEnabled().then((v) => assert.equal(v, false));
  });
});

describe('glassSurfacesEnabled', () => {
  it('needs glass and Reduce Transparency off', () => {
    assert.equal(glassSurfacesEnabled(true, false), true);
    assert.equal(glassSurfacesEnabled(true, true), false);
    assert.equal(glassSurfacesEnabled(false, false), false);
  });
});

function render(): { value: () => boolean; first: () => boolean; unmount: () => void } {
  const seen: boolean[] = [];
  function Probe(): null {
    seen.push(useGlassSurfaces());
    return null;
  }
  let root: { unmount: () => void } | undefined;
  TestRenderer.act(() => {
    root = TestRenderer.create(<Probe />);
  });
  return {
    value: () => seen[seen.length - 1] ?? false,
    first: () => seen[0] ?? false,
    unmount: () => TestRenderer.act(() => root?.unmount()),
  };
}

async function flush(): Promise<void> {
  await TestRenderer.act(async () => {
    await Promise.resolve();
  });
}

describe('useGlassSurfaces', () => {
  it('is on with glass, and follows Reduce Transparency live', async () => {
    const deps = makeDeps();
    __setGlassDepsForTest(deps);
    const probe = render();
    await flush();
    assert.equal(probe.value(), true);

    TestRenderer.act(() => deps.emit(true));
    assert.equal(probe.value(), false);
    TestRenderer.act(() => deps.emit(false));
    assert.equal(probe.value(), true);
    probe.unmount();
  });

  it('starts off when Reduce Transparency is already on', async () => {
    __setGlassDepsForTest(makeDeps({ isReduceTransparencyEnabled: () => Promise.resolve(true) }));
    const probe = render();
    await flush();
    assert.equal(probe.value(), false);
    probe.unmount();
  });

  it('renders a later surface in its final state on the first frame', async () => {
    const deps = makeDeps({ isReduceTransparencyEnabled: () => Promise.resolve(true) });
    __setGlassDepsForTest(deps);
    watchReduceTransparency(deps);
    await flush();
    // A sheet opening after the answer must not start as glass and flip.
    const probe = render();
    assert.equal(probe.first(), false);
    probe.unmount();
  });

  it('shares one native subscription across surfaces', async () => {
    let subscriptions = 0;
    const deps = makeDeps();
    const subscribe = deps.onReduceTransparencyChanged;
    deps.onReduceTransparencyChanged = (l) => {
      subscriptions += 1;
      return subscribe(l);
    };
    __setGlassDepsForTest(deps);
    const a = render();
    const b = render();
    await flush();
    assert.equal(subscriptions, 1);
    a.unmount();
    b.unmount();
    // The watch lives for the app; resetting the deps releases it.
    __setGlassDepsForTest(null);
    assert.equal(deps.removed(), 1);
  });

  it('keeps glass when the setting cannot be read', async () => {
    __setGlassDepsForTest(
      makeDeps({ isReduceTransparencyEnabled: () => Promise.reject(new Error('nope')) }),
    );
    const probe = render();
    await flush();
    assert.equal(probe.value(), true);
    probe.unmount();
  });

  it('is off without glass and never subscribes', async () => {
    let subscribed = false;
    __setGlassDepsForTest(
      makeDeps({
        os: 'android',
        onReduceTransparencyChanged: () => {
          subscribed = true;
          return { remove: () => {} };
        },
      }),
    );
    const probe = render();
    await flush();
    assert.equal(probe.value(), false);
    assert.equal(subscribed, false);
    probe.unmount();
  });
});

describe('usesNativeTabs', () => {
  it('is read once at import, and is false under plain Node', () => {
    assert.equal(usesNativeTabs, false);
  });
});

describe('withAlpha', () => {
  it('converts long and short hex', () => {
    assert.equal(withAlpha('#FFF8E7', 0.5), 'rgba(255, 248, 231, 0.5)');
    assert.equal(withAlpha('#0c0', 1), 'rgba(0, 204, 0, 1)');
  });

  it('clamps alpha', () => {
    assert.equal(withAlpha('#000000', 2), 'rgba(0, 0, 0, 1)');
    assert.equal(withAlpha('#000000', -1), 'rgba(0, 0, 0, 0)');
  });

  it('returns other colour strings unchanged', () => {
    assert.equal(withAlpha('rgba(1, 2, 3, 0.4)', 0.5), 'rgba(1, 2, 3, 0.4)');
    assert.equal(withAlpha('transparent', 0.5), 'transparent');
  });
});
