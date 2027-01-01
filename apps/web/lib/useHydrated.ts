import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False on the server and during hydration, true from then on. For anything
 * worked out from the clock: the server's time zone isn't the browser's, and
 * the first render has to match the server's HTML.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

/**
 * The time to render with: the browser's own once hydrated, and until then
 * noon on the day the server rendered the page for, which is the same calendar
 * day and hour on both sides. Noon keeps whole-day differences clear of the
 * hour a clock change adds or removes.
 */
export function renderClock(hydrated: boolean, serverToday: string): Date {
  return hydrated ? new Date() : new Date(`${serverToday}T12:00:00`);
}
