/**
 * Raises a banner when forwarded tickets are waiting for review.
 *
 * Forwarded mail arrives with nobody signed in, so this is how the app says
 * something landed: one banner per increase in the count, with a Review
 * action that opens `/integrations/email`. Dismissing it sticks until
 * another ticket arrives. Web twin: the notice on the Shows page.
 * Renders nothing.
 */

import React from 'react';
import { useRouter } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { bannerText, shouldAnnounce } from '@/lib/email-forwarding';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';

const RECHECK_MS = 5 * 60_000;

export function ForwardedTicketsBanner(): null {
  const { token } = useAuth();
  const network = useNetwork();
  const router = useRouter();
  const { showBanner, dismissBanner } = useFeedback();
  const count =
    trpc.emailForwarding.pendingCount.useQuery(undefined, {
      enabled: Boolean(token) && network.online,
      staleTime: 60_000,
      refetchInterval: RECHECK_MS,
    }).data?.count ?? 0;

  const announcedRef = React.useRef(0);
  const bannerIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const clear = () => {
      if (bannerIdRef.current) dismissBanner(bannerIdRef.current);
      bannerIdRef.current = null;
    };
    if (count === 0) {
      clear();
      announcedRef.current = 0;
      return;
    }
    if (!shouldAnnounce(count, announcedRef.current)) return;
    clear();
    announcedRef.current = count;
    bannerIdRef.current = showBanner({
      kind: 'info',
      text: bannerText(count),
      action: {
        label: 'Review',
        onPress: () => {
          clear();
          router.push('/integrations/email');
        },
      },
    });
  }, [count, showBanner, dismissBanner, router]);

  return null;
}
