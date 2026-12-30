/** Open a playlist in its service's app, or on the web without it. */

import { Linking, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import type { MusicService } from './account-access';
import { buildAppleMusicOpenPlan } from './apple-music-deep-link';
import { buildSpotifyOpenPlan, type SpotifyOpenPlan } from './setlist-intel/spotify-deep-link';

/** Whether `openPlaylist` can only open the library, not the playlist. */
export function opensLibraryOnly(service: MusicService, url: string): boolean {
  return service === 'appleMusic' && buildAppleMusicOpenPlan(url, Platform.OS).libraryOnly;
}

export async function openPlaylist(service: MusicService, url: string): Promise<void> {
  if (service === 'appleMusic') {
    // The phone opens these in the Music app where there is one. The in-app
    // browser would show a signed-out page instead.
    for (const link of buildAppleMusicOpenPlan(url, Platform.OS).urls) {
      try {
        await Linking.openURL(link);
        return;
      } catch {
        // Nothing opens this one.
      }
    }
    return;
  }
  await openInSpotify(buildSpotifyOpenPlan(url));
}

/** Open a Spotify link in its app, or in the browser without it. */
export async function openInSpotify(plan: SpotifyOpenPlan): Promise<void> {
  // Try the native deep link directly rather than asking `canOpenURL`, which
  // is only true for schemes declared up front. `openURL` rejects when no app
  // handles it, which is the signal to fall back to the web URL.
  if (plan.primary && plan.primary !== plan.fallback) {
    try {
      await Linking.openURL(plan.primary);
      return;
    } catch {
      // Spotify app not installed.
    }
  }
  if (plan.fallback) {
    try {
      await WebBrowser.openBrowserAsync(plan.fallback);
    } catch {
      await Linking.openURL(plan.fallback);
    }
  }
}
