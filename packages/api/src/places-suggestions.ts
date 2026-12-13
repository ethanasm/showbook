/**
 * Short-lived memory of the names Google's autocomplete just returned.
 *
 * The details call no longer asks Google for `displayName` (a Pro-SKU field
 * that billed every call at $17/1k instead of $5/1k), so a venue's name has
 * to come from the autocomplete suggestion the user picked. The suggestion
 * was produced by this server moments earlier, so the server remembers it
 * for a few minutes instead of trusting the client to echo it back: venues
 * are shared rows, and a client-supplied name would let one user choose what
 * everyone else sees a place called.
 *
 * In-process on purpose (single-process deployment, minutes-long entries).
 * A miss, e.g. after a restart between search and pick, falls back to the
 * name the client sent.
 */

const TTL_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 2_000;

const names = new Map<string, { name: string; expiresAt: number }>();

export function rememberPlaceSuggestions(
  suggestions: ReadonlyArray<{ placeId: string; displayName: string }>,
  now: number = Date.now(),
): void {
  for (const s of suggestions) {
    if (!s.placeId || !s.displayName) continue;
    // Re-insert so the Map's insertion order doubles as recency.
    names.delete(s.placeId);
    names.set(s.placeId, { name: s.displayName, expiresAt: now + TTL_MS });
  }
  while (names.size > MAX_ENTRIES) {
    const oldest = names.keys().next().value;
    if (oldest === undefined) break;
    names.delete(oldest);
  }
}

export function recallPlaceName(placeId: string, now: number = Date.now()): string | null {
  const hit = names.get(placeId);
  if (!hit) return null;
  if (hit.expiresAt <= now) {
    names.delete(placeId);
    return null;
  }
  return hit.name;
}

/** Tests only. */
export function _resetPlaceSuggestions(): void {
  names.clear();
}
