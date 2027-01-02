/**
 * The free pass on a show's own page. Nothing while Free, Pass and Pro are off,
 * which they are on the live site. Web twin: `apps/web/components/ShowPassCard.tsx`.
 */

import React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { showPassCard } from '@showbook/shared';
import { Eye, ShieldCheck, TicketCheck } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useSubscription } from '@/lib/useSubscription';
import { ProCard, ProLink, ProText } from './ProParts';

export function ShowPassCard({
  showId,
  date,
  over,
}: {
  showId: string;
  date: string | null;
  over: boolean;
}): React.JSX.Element | null {
  const router = useRouter();
  const { online } = useNetwork();
  const { plan } = useSubscription({ enabled: online && !over });
  const card = showPassCard(plan, { id: showId, date, over });
  if (!card) return null;
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 20 }}>
      <ProCard title={card.title} icon={card.active ? TicketCheck : undefined} testID="show-pass-card">
        <ProText>{card.text}</ProText>
        <ProLink
          label={card.link}
          icon={card.active ? ShieldCheck : Eye}
          onPress={() =>
            router.push(
              card.to === 'pass'
                ? { pathname: '/pass', params: { show: showId, from: 'show' } }
                : { pathname: '/subscribe', params: { show: showId } },
            )
          }
          testID="show-pass-link"
        />
      </ProCard>
    </View>
  );
}
