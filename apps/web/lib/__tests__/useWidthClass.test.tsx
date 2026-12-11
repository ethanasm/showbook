import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { renderHook, render, cleanup, act } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { useWidthClass } from '../useWidthClass';
import { useIsMobile } from '../useIsMobile';

type Listener = (e: { matches: boolean }) => void;

/** Install a fake matchMedia driven by a mutable viewport width. */
function installMatchMedia(initial: number) {
  const state = { width: initial };
  const listeners = new Set<{ q: string; cb: Listener }>();
  const evaluate = (q: string) => {
    const min = /min-width:\s*(\d+)px/.exec(q);
    const max = /max-width:\s*(\d+)px/.exec(q);
    const ge = /width\s*>=\s*(\d+(?:\.\d+)?)px/.exec(q);
    const lt = /width\s*<\s*(\d+(?:\.\d+)?)px/.exec(q);
    if (min) return state.width >= Number(min[1]);
    if (max) return state.width <= Number(max[1]);
    if (ge) return state.width >= Number(ge[1]);
    if (lt) return state.width < Number(lt[1]);
    return false;
  };
  (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({
    get matches() {
      return evaluate(q);
    },
    addEventListener: (_: string, cb: Listener) => listeners.add({ q, cb }),
    removeEventListener: (_: string, cb: Listener) => {
      for (const l of listeners) if (l.cb === cb) listeners.delete(l);
    },
  });
  return {
    resize(width: number) {
      state.width = width;
      for (const l of [...listeners]) l.cb({ matches: evaluate(l.q) });
    },
    listenerCount: () => listeners.size,
  };
}

afterEach(() => cleanup());

describe('useWidthClass', () => {
  it('resyncs to the real width on mount', () => {
    installMatchMedia(390);
    const { result } = renderHook(() => useWidthClass());
    assert.equal(result.current, 'compact');
  });

  it('classifies each edge', () => {
    const cases: Array<[number, string]> = [
      [599, 'compact'],
      [600, 'medium'],
      [899, 'medium'],
      [900, 'expanded'],
      [1199, 'expanded'],
      [1200, 'wide'],
    ];
    for (const [w, expected] of cases) {
      installMatchMedia(w);
      const { result, unmount } = renderHook(() => useWidthClass());
      assert.equal(result.current, expected, `${w}`);
      unmount();
    }
  });

  it('reads the real width on the first client render (no wide flash)', () => {
    installMatchMedia(390);
    const seen: string[] = [];
    function Probe() {
      seen.push(useWidthClass());
      return null;
    }
    render(<Probe />);
    assert.equal(seen[0], 'compact');
    assert.ok(!seen.includes('wide'), seen.join(','));
  });

  it('renders wide on the server, whatever the client width', () => {
    installMatchMedia(390);
    function Probe() {
      return <span>{useWidthClass()}</span>;
    }
    assert.match(renderToString(<Probe />), /wide/);
  });

  it('puts a fractional width just under an edge in the class below it', () => {
    installMatchMedia(899.5);
    const { result } = renderHook(() => useWidthClass());
    assert.equal(result.current, 'medium');
  });

  it('re-renders when the width crosses a breakpoint and unsubscribes on unmount', () => {
    const mm = installMatchMedia(1440);
    const { result, unmount } = renderHook(() => useWidthClass());
    assert.equal(result.current, 'wide');
    act(() => mm.resize(820));
    assert.equal(result.current, 'medium');
    act(() => mm.resize(1024));
    assert.equal(result.current, 'expanded');
    unmount();
    assert.equal(mm.listenerCount(), 0);
  });
});

describe('useIsMobile', () => {
  it('defaults to a 899px threshold', () => {
    const mm = installMatchMedia(899);
    const { result } = renderHook(() => useIsMobile());
    assert.equal(result.current, true);
    act(() => mm.resize(900));
    assert.equal(result.current, false);
  });

  it('honours a custom maxWidth', () => {
    installMatchMedia(700);
    const { result } = renderHook(() => useIsMobile(600));
    assert.equal(result.current, false);
  });
});
