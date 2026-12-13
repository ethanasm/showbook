/**
 * Remembers which lazy image lookups found nothing, so the image proxies do
 * not repeat a Ticketmaster search on every render of a performer or show
 * that has no match.
 *
 * This is an optimisation, not a limit. It is per process and forgets on
 * restart; the durable bound on a user's Ticketmaster calls is the per-user
 * daily share the Ticketmaster client takes from (`takeTicketmasterCall`).
 * Without this cache a logbook full of unmatched performers would spend that
 * share on avatars and leave none for search.
 */

const MISS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;

const misses = new Map<string, number>();

export function recentlyMissed(key: string, now: number = Date.now()): boolean {
  const at = misses.get(key);
  if (at === undefined) return false;
  if (now - at >= MISS_TTL_MS) {
    misses.delete(key);
    return false;
  }
  return true;
}

export function rememberMiss(key: string, now: number = Date.now()): void {
  // Maps iterate in insertion order, so the first key is the oldest.
  if (misses.size >= MAX_ENTRIES && !misses.has(key)) {
    const oldest = misses.keys().next().value;
    if (oldest !== undefined) misses.delete(oldest);
  }
  misses.delete(key);
  misses.set(key, now);
}

export function _resetLazyMisses(): void {
  misses.clear();
}
