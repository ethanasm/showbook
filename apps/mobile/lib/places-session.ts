/**
 * Google Places autocomplete session tokens.
 *
 * Google bills an autocomplete session as a unit: every keystroke request
 * of one typing session plus the details call that ends it, as long as
 * they all carry the same token. So a search box mints ONE token when the
 * user starts typing, sends it with every `enrichment.searchPlaces`
 * request and with the `placeDetails` / `venues.createFromPlace` call made
 * on a pick, and never sends it again after that.
 *
 * Pure (no RN/Expo imports) so it runs under node:test. The token itself
 * comes from `expo-crypto` through `lib/places-token.ts`, which callers
 * pass in as `mint`.
 */

/** Google expires a session after a few idle minutes; start a new one. */
export const PLACES_SESSION_IDLE_MS = 3 * 60_000;

/** What `sessionToken` must match on the API (`PLACES_SESSION_TOKEN_PATTERN`). */
export const PLACES_SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export interface PlacesSessionOptions {
  /** Mints a token; a UUID v4 in the app. */
  mint: () => string;
  now?: () => number;
  idleMs?: number;
}

export interface PlacesSession {
  /**
   * The token for the next autocomplete request. Starts a new session
   * when there is none, when the last one ended with a pick, or when the
   * box sat idle past `idleMs`.
   */
  current(): string;
  /**
   * The token for the details / createFromPlace call that ends the
   * session. It is never handed out again.
   */
  end(): string;
  /** Drop the session (box cleared or closed). */
  reset(): void;
}

export function createPlacesSession(opts: PlacesSessionOptions): PlacesSession {
  const now = opts.now ?? Date.now;
  const idleMs = opts.idleMs ?? PLACES_SESSION_IDLE_MS;
  let token: string | null = null;
  let lastUsedAt = 0;

  return {
    current() {
      const t = now();
      if (token === null || t - lastUsedAt > idleMs) token = opts.mint();
      lastUsedAt = t;
      return token;
    },
    end() {
      // A pick with no open session (nothing was typed) still gets a
      // token of its own, so the details call is well formed.
      const spent = token ?? opts.mint();
      token = null;
      return spent;
    },
    reset() {
      token = null;
    },
  };
}
