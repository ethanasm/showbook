import { useSyncExternalStore } from 'react';
import { BREAKPOINTS, type WidthClass } from './breakpoints';

// Range syntax, so a fractional CSS width under browser zoom (899.5)
// falls on one side of each edge, matching the shell's bar queries.
const QUERIES = [
  `(width >= ${BREAKPOINTS.medium}px)`,
  `(width >= ${BREAKPOINTS.expanded}px)`,
  `(width >= ${BREAKPOINTS.wide}px)`,
] as const;

/** The width class at a point in time, derived from the three edge queries. */
function currentClass(mqs: readonly MediaQueryList[]): WidthClass {
  if (mqs[2].matches) return 'wide';
  if (mqs[1].matches) return 'expanded';
  if (mqs[0].matches) return 'medium';
  return 'compact';
}

function subscribe(onChange: () => void): () => void {
  const mqs = QUERIES.map((q) => window.matchMedia(q));
  for (const mq of mqs) mq.addEventListener('change', onChange);
  return () => {
    for (const mq of mqs) mq.removeEventListener('change', onChange);
  };
}

function getSnapshot(): WidthClass {
  return currentClass(QUERIES.map((q) => window.matchMedia(q)));
}

function getServerSnapshot(): WidthClass {
  return 'wide';
}

/**
 * The current width class. Subscribes to `matchMedia`, so dragging a
 * window across a breakpoint re-renders live. A client render (a client
 * navigation, or any mount after hydration) reads the real width on its
 * first render, so a phone never paints the wide layout first. The server
 * render and hydration use `'wide'`, then React re-renders with the real
 * value, so there is no hydration mismatch.
 */
export function useWidthClass(): WidthClass {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
