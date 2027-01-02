import { useEffect, useState } from 'react';

/** The time, kept within a few seconds while the screen is open. */
export function useNow(everyMs = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, everyMs);
    // A browser slows timers in a hidden tab.
    const page = typeof document === 'undefined' ? null : document;
    page?.addEventListener?.('visibilitychange', tick);
    return () => {
      clearInterval(id);
      page?.removeEventListener?.('visibilitychange', tick);
    };
  }, [everyMs]);
  return now;
}
