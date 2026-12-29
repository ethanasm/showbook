/**
 * Spotify's manage screen. Spotify is a per-account switch: without it the
 * route shows one neutral line and the flow never mounts.
 */

import React from 'react';
import { FeatureGate } from '../../components/FeatureGate';
import { MusicIntegrationScreen } from '../../components/MusicIntegrationScreen';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import { trpc } from '@/lib/trpc';

export default function SpotifyIntegrationRoute(): React.JSX.Element {
  return (
    // The title shows only while access is unknown or off, so it names nothing.
    <FeatureGate feature="spotify" title="Integration">
      <SpotifyIntegration />
    </FeatureGate>
  );
}

function SpotifyIntegration(): React.JSX.Element {
  const utils = trpc.useUtils();
  const { connection, ...flow } = useSpotifyConnection();
  const disconnect = trpc.spotify.disconnect.useMutation({
    onSuccess: () => utils.spotify.connectionStatus.invalidate(),
  });
  const connected = connection.status === 'connected' ? connection : null;
  return (
    <MusicIntegrationScreen
      service="spotify"
      connection={{
        ...flow,
        status: connection.status,
        accountLabel: `as ${connected?.displayName ?? connected?.spotifyUserId ?? 'Spotify'}`,
        accountDetail: connected?.product ? `Plan · ${connected.product}` : null,
      }}
      disconnect={{ run: () => disconnect.mutateAsync(), isPending: disconnect.isPending }}
    />
  );
}
