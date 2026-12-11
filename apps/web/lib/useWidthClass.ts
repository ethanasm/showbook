import { useEffect, useState } from 'react';
import { BREAKPOINTS, type WidthClass } from './breakpoints';

const QUERIES = [
  `(min-width: ${BREAKPOINTS.medium}px)`,
  `(min-width: ${BREAKPOINTS.expanded}px)`,
  `(min-width: ${BREAKPOINTS.wide}px)`,
] as const;

/** The width class at a point in time, derived from the three edge queries. */
function currentClass(mqs: readonly MediaQueryList[]): WidthClass {
  if (mqs[2].matches) return 'wide';
  if (mqs[1].matches) return 'expanded';
  if (mqs[0].matches) return 'medium';
  return 'compact';
}

/**
 * The current width class. Subscribes to `matchMedia`, so dragging a
 * window across a breakpoint re-renders live. The server value is
 * `'wide'`; the effect resyncs on mount.
 */
export function useWidthClass(): WidthClass {
  const [widthClass, setWidthClass] = useState<WidthClass>('wide');
  useEffect(() => {
    const mqs = QUERIES.map((q) => window.matchMedia(q));
    const sync = () => setWidthClass(currentClass(mqs));
    sync();
    for (const mq of mqs) mq.addEventListener('change', sync);
    return () => {
      for (const mq of mqs) mq.removeEventListener('change', sync);
    };
  }, []);
  return widthClass;
}
