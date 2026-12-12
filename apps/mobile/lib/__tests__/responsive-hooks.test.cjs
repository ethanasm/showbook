/**
 * useLayout / useBreakpoint / useContentColumnStyle against a mocked
 * Dimensions (the react-native stub components use, see
 * components/__tests__/_setup-rn-mocks.cjs). Covers what the pure tests in
 * responsive.test.ts can't: the re-read of the window on mount, the
 * 'change' subscription, and its removal on unmount.
 */

require('../../components/__tests__/_setup-rn-mocks.cjs');

const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const RN = require('react-native');
const { useBreakpoint, useContentColumnStyle, useLayout } = require('../responsive.ts');

let window;
let getCalls;
let listeners;
let removed;
let original;

beforeEach(() => {
  original = { get: RN.Dimensions.get, addEventListener: RN.Dimensions.addEventListener };
  window = { width: 390, height: 844 };
  getCalls = 0;
  listeners = [];
  removed = 0;
  RN.Dimensions.get = () => {
    getCalls += 1;
    return { ...window, scale: 2, fontScale: 1 };
  };
  RN.Dimensions.addEventListener = (type, listener) => {
    assert.equal(type, 'change');
    listeners.push(listener);
    return {
      remove() {
        removed += 1;
        listeners = listeners.filter((l) => l !== listener);
      },
    };
  };
});

afterEach(() => {
  RN.Dimensions.get = original.get;
  RN.Dimensions.addEventListener = original.addEventListener;
});

function probe(hook) {
  const seen = [];
  function Probe() {
    seen.push(hook());
    return null;
  }
  let renderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(React.createElement(Probe));
  });
  return { seen, renderer, last: () => seen[seen.length - 1] };
}

function resize(next) {
  window = next;
  TestRenderer.act(() => {
    for (const l of listeners) l({ window: next, screen: next });
  });
}

describe('useLayout', () => {
  it('reads the window and its class on the first render', () => {
    const { seen } = probe(useLayout);
    assert.deepEqual(seen[0], { breakpoint: 'phone', width: 390, height: 844 });
  });

  it('re-reads the window on mount, catching a resize before the effect ran', () => {
    // The first render reads 390; the window turns before the effect runs.
    let first = true;
    RN.Dimensions.get = () => {
      getCalls += 1;
      if (first) {
        first = false;
        return { width: 390, height: 844 };
      }
      return { width: 1180, height: 820 };
    };
    const { seen, last } = probe(useLayout);
    assert.equal(seen[0].breakpoint, 'phone');
    assert.deepEqual(last(), { breakpoint: 'tablet', width: 1180, height: 820 });
    assert.equal(getCalls, 2);
  });

  it('does not re-render when the re-read on mount finds the same size', () => {
    const { seen } = probe(useLayout);
    assert.equal(getCalls, 2);
    assert.equal(seen.length, 1);
  });

  it('follows Dimensions change events across the class boundaries', () => {
    const { last } = probe(useLayout);
    assert.equal(listeners.length, 1);
    resize({ width: 820, height: 1180 });
    assert.deepEqual(last(), { breakpoint: 'medium', width: 820, height: 1180 });
    resize({ width: 1180, height: 820 });
    assert.deepEqual(last(), { breakpoint: 'tablet', width: 1180, height: 820 });
  });

  it('ignores a change event with the same size', () => {
    const { seen } = probe(useLayout);
    const renders = seen.length;
    resize({ width: 390, height: 844 });
    assert.equal(seen.length, renders);
  });

  it('removes its subscription on unmount', () => {
    const { renderer } = probe(useLayout);
    assert.equal(listeners.length, 1);
    TestRenderer.act(() => renderer.unmount());
    assert.equal(removed, 1);
    assert.equal(listeners.length, 0);
  });
});

describe('useBreakpoint', () => {
  it('is the class of the current window', () => {
    const { last } = probe(useBreakpoint);
    assert.equal(last(), 'phone');
    resize({ width: 744, height: 1133 });
    assert.equal(last(), 'medium');
  });
});

describe('useContentColumnStyle', () => {
  it('is uncapped on phone and capped by kind off phone', () => {
    const { last } = probe(() => useContentColumnStyle('list'));
    assert.deepEqual(last(), { width: '100%', alignSelf: 'center', maxWidth: undefined });
    resize({ width: 1366, height: 1024 });
    assert.deepEqual(last(), { width: '100%', alignSelf: 'center', maxWidth: 720 });
  });
});
