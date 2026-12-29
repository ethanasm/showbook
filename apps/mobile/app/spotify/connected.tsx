/**
 * `showbook://spotify/connected` as a route. `openAuthSessionAsync` reads that
 * URL itself (`lib/spotify-connection.ts`), but Android also hands it to the
 * router, which would show "Unmatched Route". Go straight back.
 */

import React from 'react';
import { useRouter } from 'expo-router';

export default function SpotifyConnectedRoute(): null {
  const router = useRouter();
  React.useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);
  return null;
}
