/**
 * The music services this account can have, each with its switch, for Me and
 * the service's own screen. Off hides the service everywhere; the connection
 * stays until it is disconnected. A service the account can't have is left
 * out, so nothing names it.
 */

import type { MusicService } from '@/lib/account-access';
import { useAuth } from '@/lib/auth';
import { CACHE_DEFAULTS } from '@/lib/cache/useCachedQuery';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';

/** Apple Music first: every account can have it. */
const ORDER: readonly MusicService[] = ['appleMusic', 'spotify'];

export interface MusicServiceSwitch {
  service: MusicService;
  on: boolean;
}

export function useMusicServices(): {
  services: MusicServiceSwitch[];
  /** True once the server has it. */
  setOn: (service: MusicService, on: boolean) => Promise<boolean>;
  /** Offline, or a change is on its way. */
  disabled: boolean;
} {
  const { token } = useAuth();
  const network = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const access = trpc.account.access.useQuery(undefined, {
    enabled: Boolean(token),
    staleTime: 60_000,
    gcTime: CACHE_DEFAULTS.gcTime,
  });
  const change = trpc.account.setMusicService.useMutation({
    onSuccess: async () => {
      await utils.account.access.invalidate();
      void utils.spotify.connectionStatus.invalidate();
      void utils.appleMusic.connectionStatus.invalidate();
    },
    onError: () => showToast({ kind: 'error', text: "Couldn't change that. Try again." }),
  });

  const music = access.data?.music;
  const services = ORDER.filter((service) => music?.[service].available).map((service) => ({
    service,
    on:
      change.isPending && change.variables.service === service
        ? change.variables.on
        : music![service].on,
  }));
  return {
    services,
    // A failure has already been shown by `onError`.
    setOn: (service, on) =>
      change.mutateAsync({ service, on }).then(
        () => true,
        () => false,
      ),
    disabled: change.isPending || !network.online,
  };
}
