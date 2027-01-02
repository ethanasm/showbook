/**
 * Raises a banner when forwarded tickets are waiting for review.
 *
 * Forwarded mail arrives with nobody signed in, so this is how the app says
 * something landed: one banner per increase in the count, with a Review
 * action that opens `/integrations/email`. Dismissing it sticks until
 * another ticket arrives, and it never shows on the review screen itself.
 * Web twin: the notice on the Shows page.
 * Renders nothing.
 */

import React from 'react';
import { usePathname, useRouter } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { FORWARDING_ROUTE, bannerText, isReviewRoute, shouldAnnounce } from '@/lib/email-forwarding';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';

const RECHECK_MS = 5 * 60_000;

export function ForwardedTicketsBanner(): null {
  const { token } = useAuth();
  const network = useNetwork();
  const router = useRouter();
  const onReviewScreen = isReviewRoute(usePathname());
  const { showBanner, dismissBanner } = useFeedback();
  const waiting =
    trpc.emailForwarding.pendingCount.useQuery(undefined, {
      enabled: Boolean(token) && network.online,
      staleTime: 60_000,
      refetchInterval: RECHECK_MS,
    }).data;
  const count = (waiting?.count ?? 0) + (waiting?.unread ?? 0);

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
    if (onReviewScreen) {
      // Already looking at them: drop the banner and count these as seen.
      clear();
      announcedRef.current = count;
      return;
    }
    if (!shouldAnnounce(count, announcedRef.current, onReviewScreen)) return;
    clear();
    announcedRef.current = count;
    bannerIdRef.current = showBanner({
      kind: 'info',
      text: bannerText(count),
      action: {
        label: 'Review',
        onPress: () => {
          clear();
          router.push(FORWARDING_ROUTE);
        },
      },
    });
  }, [count, onReviewScreen, showBanner, dismissBanner, router]);

  return null;
}
