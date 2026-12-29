/** Apple Music's manage screen, for every account that has it switched on. */

import React from 'react';
import { FeatureGate } from '../../components/FeatureGate';
import { MusicIntegrationScreen } from '../../components/MusicIntegrationScreen';
import { useAppleMusicConnection } from '@/lib/apple-music-connection';
import { trpc } from '@/lib/trpc';

export default function AppleMusicIntegrationRoute(): React.JSX.Element {
  return (
    <FeatureGate feature="appleMusic" title="Apple Music">
      <AppleMusicIntegration />
    </FeatureGate>
  );
}

function AppleMusicIntegration(): React.JSX.Element {
  const utils = trpc.useUtils();
  const connection = useAppleMusicConnection();
  const disconnect = trpc.appleMusic.disconnect.useMutation({
    onSuccess: () => {
      // Disconnecting also turns public playlists off.
      void utils.account.access.invalidate();
      return utils.appleMusic.invalidate();
    },
  });
  return (
    <MusicIntegrationScreen
      service="appleMusic"
      connection={{ ...connection, accountLabel: 'Account' }}
      disconnect={{ run: () => disconnect.mutateAsync(), isPending: disconnect.isPending }}
    />
  );
}
