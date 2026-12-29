/** Open a playlist in its service's app, or on the web without it. */

import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import type { MusicService } from './account-access';
import { buildSpotifyOpenPlan } from './setlist-intel/spotify-deep-link';

export async function openPlaylist(service: MusicService, url: string): Promise<void> {
  if (service === 'appleMusic') {
    // The phone opens this link in the Music app where there is one. The
    // in-app browser would show a signed-out page instead.
    await Linking.openURL(url).catch(() => undefined);
    return;
  }
  const plan = buildSpotifyOpenPlan(url);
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
