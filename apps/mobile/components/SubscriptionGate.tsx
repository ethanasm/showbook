/**
 * Holds an account that has to subscribe on `/subscribe`, wherever it was, and
 * lets it go once it has. An account whose status isn't known yet, or can't be
 * asked for offline, is let through: the server refuses it anyway. The status
 * is null while the subscription is off. Renders nothing.
 */

import React from 'react';
import { AppState } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { needsSubscription } from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';

const PAYWALL = '/subscribe';

export function SubscriptionGate(): null {
  const { token } = useAuth();
  const { online } = useNetwork();
  const router = useRouter();
  const pathname = usePathname();
  const { data, refetch } = trpc.subscription.status.useQuery(undefined, {
    enabled: Boolean(token) && online,
  });
  const locked = Boolean(token) && needsSubscription(data);
  const wasLocked = React.useRef(false);

  React.useEffect(() => {
    const released = wasLocked.current && !locked && Boolean(token);
    wasLocked.current = locked;
    if (locked && pathname !== PAYWALL) {
      if (router.canDismiss()) router.dismissAll();
      router.replace(PAYWALL);
    } else if (released && pathname === PAYWALL) {
      router.replace('/');
    }
  }, [locked, token, pathname, router]);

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
