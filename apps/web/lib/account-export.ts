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

/** Whether an export holds anything that came from the user's Spotify. */
export function hasSpotifyData(data: {
  shows: readonly { spotifyPrepTrackCount: number | null; spotifyPostTrackCount: number | null }[];
  spotifyPlaylists: readonly unknown[];
  spotifySkippedArtists: readonly unknown[];
  spotifyYearPlaylists: Record<string, string> | null;
  integrations: { spotify: { connected: boolean } };
}): boolean {
  return (
    data.integrations.spotify.connected ||
    data.spotifyPlaylists.length > 0 ||
    data.spotifySkippedArtists.length > 0 ||
    Object.keys(data.spotifyYearPlaylists ?? {}).length > 0 ||
    data.shows.some((s) => s.spotifyPrepTrackCount !== null || s.spotifyPostTrackCount !== null)
  );
}
