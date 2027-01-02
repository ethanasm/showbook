/**
 * Holds an account that has to subscribe on `/subscribe`, wherever it was, and
 * lets it go once it has. An account whose status isn't known yet, or can't be
 * asked for offline, is let through: the server refuses it anyway. The status
 * is null while the subscription is off. Thanks someone it lets go for
 * subscribing (web twin: `ThanksForSubscribing.tsx`), else renders nothing.
 */

import React from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { canSubscribe, subscriptionThanks } from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { warmCacheForOfflineUse } from '@/lib/cache/warmup';
import { useNetwork } from '@/lib/network';
import { gateMove, isHeld, PAYWALL } from '@/lib/subscription-gate';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useSubscription } from '@/lib/useSubscription';
import { Button } from './design-system';
import { Sheet } from './Sheet';
import { useAppleRenewals } from './useApplePurchase';

export function SubscriptionGate(): React.JSX.Element {
  const { token } = useAuth();
  const { online } = useNetwork();
  const router = useRouter();
  const pathname = usePathname();
  const { data, refetch } = trpc.subscription.status.useQuery(undefined, {
    enabled: Boolean(token) && online,
  });
  const { status: paying, plan, planAsOf } = useSubscription({ enabled: Boolean(token) && online });
  useAppleRenewals(token ? paying : null);
  const { client } = trpc.useUtils();
  const queryClient = useQueryClient();
  const signedIn = Boolean(token);
  const locked = isHeld({ signedIn, online, status: data });
  const wasLocked = React.useRef(false);
  // Not for someone whose failed payment went through.
  const hadNone = React.useRef(false);
  const { colors } = useTheme().tokens;
  const thanks = signedIn ? subscriptionThanks(paying, 'Me') : null;
  const [thanking, setThanking] = React.useState(false);

  React.useEffect(() => {
    const move = gateMove({ held: locked, wasHeld: wasLocked.current, signedIn, pathname });
    wasLocked.current = locked;
    if (locked) hadNone.current = canSubscribe(data);
    if (move === 'hold') {
      if (router.canDismiss()) router.dismissAll();
      router.replace(PAYWALL);
    } else if (move === 'release') {
      router.replace('/');
      // Being let go offline says nothing about subscribing.
      setThanking(online && hadNone.current && subscriptionThanks(data, 'Me') !== null);
      // The download after signing in was refused.
      if (online) void warmCacheForOfflineUse({ client, queryClient }).catch(() => undefined);
    }
  }, [locked, data, signedIn, online, pathname, router, client, queryClient]);

  // With Free, Pass and Pro nothing is held, so the change itself is what shows
  // it. Not from an answer kept from an earlier launch: that may be days old.
  // An account may have no email, so the answer is kept, not the address alone.
  const couldBuy = React.useRef<{ email: string | null } | null>(null);
  const [openedAt] = React.useState(Date.now);
  React.useEffect(() => {
    if (!signedIn || !plan) couldBuy.current = null;
    else if (canSubscribe(plan.subscription)) couldBuy.current = planAsOf > openedAt ? plan.subscription : null;
    else if (couldBuy.current && couldBuy.current.email === plan.subscription.email) {
      couldBuy.current = null;
      setThanking(subscriptionThanks(plan.subscription, 'Me') !== null);
    }
  }, [signedIn, plan, planAsOf, openedAt]);

  // They may have subscribed on the website since.
  React.useEffect(() => {
    if (!locked) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => sub.remove();
  }, [locked, refetch]);

  // Always mounted: a sheet that opens as it mounts closes itself again.
  return (
    <Sheet open={thanking && thanks !== null} onClose={() => setThanking(false)} fit estimatedContentHeight={260} bodyStyle={styles.body}>
      <View style={styles.thanks} testID="subscription-thanks">
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          {thanks?.title}
        </Text>
        {thanks?.lines.map((line) => (
          <Text key={line} style={[styles.line, { color: colors.muted }]}>
            {line}
          </Text>
        ))}
        <Button label="Done" onPress={() => setThanking(false)} fullWidth testID="subscription-thanks-done" />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20 },
  thanks: { gap: 12, paddingTop: 4 },
  title: TYPE_RAMP.headliner,
  line: TYPE_RAMP.body,
});
