// Browser globals for node:test under jsdom.
// Loaded via `node --import tsx --import ./test-setup.ts --test ...`.

// Keep the fire-and-forget Wikidata enrichment hook in
// matchOrCreatePerformer offline during tests (it has no API key to gate
// on, unlike Spotify). Prod/dev leave this unset.
process.env.WIKIDATA_ENRICHMENT_DISABLED ??= '1';

import 'global-jsdom/register';
import { Module } from 'node:module';

// Stub CSS imports so component files that `import './foo.css'` don't
// crash node:test (which has no CSS handler). Both tsx CJS and ESM
// paths funnel through Module._extensions, so this single hook suffices.
const M = Module as unknown as { _extensions: Record<string, (mod: unknown, filename: string) => void> };
M._extensions['.css'] = (mod) => {
  (mod as { exports: unknown }).exports = {};
};

class MockObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

if (!('IntersectionObserver' in globalThis)) {
  (globalThis as { IntersectionObserver: unknown }).IntersectionObserver = MockObserver;
}
if (!('ResizeObserver' in globalThis)) {
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = MockObserver;
}

// Always install the stub, even when jsdom provides matchMedia: jsdom 31.3
// added a native one that evaluates width queries against its 1024px
// window, which flips components using useWidthClass to the expanded
// layout. Tests expect the compact default (every query reports false)
// and install their own stub when they need another answer.
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}
