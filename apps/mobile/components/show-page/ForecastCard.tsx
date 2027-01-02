/** An outdoor show's weather. An indoor one asks for nothing, and an old forecast goes away. */

import React from 'react';
import { Linking } from 'react-native';

import { ArrowUpRight, CloudSun } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { forecastWait } from '@showbook/shared';
import { trpc } from '@/lib/trpc';
import { CardLink, CardText, ShowCard } from './cards';
import type { ShowEvening } from './EveningCard';

export function ForecastCard({ show, now }: { show: Pick<ShowEvening, 'id' | 'venue'>; now: number }): React.JSX.Element | null {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const { online } = useNetwork();
  const { data } = trpc.shows.forecast.useQuery(
    { showId: show.id },
    { enabled: online && Boolean(show.venue.outdoorSource), staleTime: 10 * 60_000, refetchInterval: forecastWait, retry: false },
  );
  if (!online || !data || Date.parse(data.validUntil) <= now) return null;
  return (
    <ShowCard title="Outdoor forecast" testID="forecast-card" action={<CloudSun size={24} color={colors.muted} strokeWidth={2} />}>
      <CardText>{data.line}</CardText>
      <CardLink
        icon={ArrowUpRight}
        label="Apple Weather · Legal"
        onPress={() => {
          Linking.openURL(data.legalUrl).catch(() => showToast({ kind: 'error', text: "Couldn't open the page." }));
        }}
      />
    </ShowCard>
  );
}
