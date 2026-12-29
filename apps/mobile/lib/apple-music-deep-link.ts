/**
 * Where to send someone for a playlist we made in their Apple Music library.
 *
 * The iPhone Music app can't open a private playlist from a user's library: it
 * looks the id up in Apple's catalog and says "Item Not Available". The library
 * itself is as close as a link gets
 * (https://developer.apple.com/forums/thread/692903). A public playlist is in
 * the catalog, so its link opens, as does either kind of link elsewhere.
 */

export interface AppleMusicOpenPlan {
  /** Links to try in order. */
  urls: string[];
  /** The link stops at the library, so the user has to find the playlist. */
  libraryOnly: boolean;
}

export function buildAppleMusicOpenPlan(playlistUrl: string, os: string): AppleMusicOpenPlan {
  if (os !== 'ios' || !playlistUrl.includes('/library/')) {
    return { urls: [playlistUrl], libraryOnly: false };
  }
  return {
    urls: ['music://music.apple.com/library', 'https://music.apple.com/library'],
    libraryOnly: true,
  };
}
