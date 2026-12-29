/**
 * Drop every Spotify field from a data export, at any depth. Used for an
 * account that has no Spotify and no Spotify data, so the file doesn't name a
 * service that account can't see.
 */
export function withoutSpotifyFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutSpotifyFields) as T;
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !/spotify/i.test(key))
      .map(([key, child]) => [key, withoutSpotifyFields(child)]),
  ) as T;
}
