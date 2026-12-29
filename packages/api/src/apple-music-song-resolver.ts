/**
 * Title → Apple Music catalog song, kept in memory for 24 hours. A catalog
 * belongs to one country, so the storefront is part of the key.
 */

import { searchCatalogSongs, type AppleMusicSong } from './apple-music';
import { matchScore } from './song-match';

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;
const CONCURRENCY = 5;

const cache = new Map<string, { song: AppleMusicSong | null; expiresAt: number }>();

export function __resetAppleMusicSongCacheForTests(): void {
  cache.clear();
}

/** The catalog song, or null when Apple Music has none by that artist. */
export async function lookupAppleMusicSong(
  storefront: string,
  artist: string,
  title: string,
): Promise<AppleMusicSong | null> {
  const key = [storefront, artist, title].map((s) => s.trim().toLowerCase()).join('|');
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.song;

  let song: AppleMusicSong | null = null;
  let best = 0;
  for (const candidate of await searchCatalogSongs(storefront, `${artist} ${title}`)) {
    const score = matchScore(candidate, { title, artist });
    if (score > best) {
      best = score;
      song = candidate;
    }
  }
  cache.delete(key);
  cache.set(key, { song, expiresAt: Date.now() + TTL_MS });
  if (cache.size > MAX_ENTRIES) {
    // A Map iterates in insertion order, so the first key is the oldest.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return song;
}

/**
 * Look up many titles by one artist, a few at a time. Results are in the
 * order asked. The first failure stops the batch and is thrown: a playlist or
 * count built from half the answers would be wrong, and what was found stays
 * cached for the retry.
 */
export async function lookupAppleMusicSongs(
  storefront: string,
  artist: string,
  titles: readonly string[],
): Promise<(AppleMusicSong | null)[]> {
  const songs: (AppleMusicSong | null)[] = titles.map(() => null);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < titles.length) {
      const at = next++;
      try {
        songs[at] = await lookupAppleMusicSong(storefront, artist, titles[at]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return songs;
}
