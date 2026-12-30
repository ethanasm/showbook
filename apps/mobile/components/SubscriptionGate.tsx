/**
 * Holds an account that has to subscribe on `/subscribe`, wherever it was, and
 * lets it go once it has. An account whose status isn't known yet, or can't be
 * asked for offline, is let through: the server refuses it anyway. The status
 * is null while the subscription is off. Renders nothing.
 */

import React from 'react';
import { AppState } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { warmCacheForOfflineUse } from '@/lib/cache/warmup';
import { useNetwork } from '@/lib/network';
import { gateMove, isHeld, PAYWALL } from '@/lib/subscription-gate';
import { trpc } from '@/lib/trpc';
import { useAppleRenewals } from './useApplePurchase';

export function SubscriptionGate(): null {
  const { token } = useAuth();
  const { online } = useNetwork();
  const router = useRouter();
  const pathname = usePathname();
  const { data, refetch } = trpc.subscription.status.useQuery(undefined, {
    enabled: Boolean(token) && online,
  });
  useAppleRenewals(token ? data : null);
  const { client } = trpc.useUtils();
  const queryClient = useQueryClient();
  const signedIn = Boolean(token);
  const locked = isHeld({ signedIn, online, status: data });
  const wasLocked = React.useRef(false);

  React.useEffect(() => {
    const move = gateMove({ held: locked, wasHeld: wasLocked.current, signedIn, pathname });
    wasLocked.current = locked;
    if (move === 'hold') {
      if (router.canDismiss()) router.dismissAll();
      router.replace(PAYWALL);
    } else if (move === 'release') {
      router.replace('/');
      // The download after signing in was refused.
      if (online) void warmCacheForOfflineUse({ client, queryClient }).catch(() => undefined);
    }
  }, [locked, signedIn, online, pathname, router, client, queryClient]);

  // They may have subscribed on the website since.
  React.useEffect(() => {
    if (!locked) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => sub.remove();
  }, [locked, refetch]);

  return null;
}
