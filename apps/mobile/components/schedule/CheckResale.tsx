/** Where to look for a ticket once the sale is closed: the seller first, then the resale sites. */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatPerformanceDay, getHeadliner, playsAt, resaleSearches } from '@showbook/shared';
import { ArrowUpRight } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { EmptyState } from '../EmptyState';
import { Card, CardButton, CardText, CardTitle, SmallPage, TileRow, useOpenUrl } from './parts';

export function CheckResale({ showId }: { showId: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const open = useOpenUrl((text) => showToast({ kind: 'error', text }));
  const query = trpc.shows.detail.useQuery({ showId });
  const show = query.data;
  const title = show ? getHeadliner(show) : '';
  const seller = show?.ticketUrl?.startsWith('https://') ? show.ticketUrl : null;
  return (
    <SmallPage title="Check resale" back={`/show/${showId}`}>
      {show ? (
        <Card>
          <View style={styles.head}>
            <CardTitle>{title}</CardTitle>
            <CardText small>
              {[playsAt(show), show.venue.city, show.date ? formatPerformanceDay(show.date, '') : 'Date pending']
                .filter(Boolean)
                .join(' · ')}
            </CardText>
          </View>
          {seller ? <CardButton label="Check official seller" icon={ArrowUpRight} onPress={() => open(seller)} /> : null}
          <CardText>Search other marketplaces. Availability varies.</CardText>
          <View>
            {resaleSearches(title).map(({ name, url }, i) => (
              <View key={name} style={[styles.market, i > 0 && { borderTopWidth: 1, borderTopColor: colors.ruleStrong }]}>
                <TileRow icon={ArrowUpRight} label={name} onPress={() => open(url)} />
              </View>
            ))}
          </View>
          <CardText small>Searches use only the name of the show or artist.</CardText>
        </Card>
      ) : query.isError ? (
        <EmptyState
          title="Couldn't load this show"
          cta={{ label: 'Try again', onPress: () => void query.refetch() }}
        />
      ) : null}
    </SmallPage>
  );
}

const styles = StyleSheet.create({ head: { gap: 8 }, market: { paddingVertical: 8 } });
