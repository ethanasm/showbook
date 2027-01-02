/**
 * Show detail — Phase 10 4-tab redesign. Renders `ShowDetailTabsView`
 * against the `shows.detail` tRPC payload.
 *
 * Data: `trpc.shows.detail` returns the show row joined with venue and
 * showPerformers (each carrying its performer). The QueryClient has a
 * SQLite persister attached at app root, so any query that uses the
 * shared client (tRPC's hooks do) is persisted automatically.
 */

import React from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AlertCircle } from '@/lib/icons';

import { EmptyState } from '../../components/EmptyState';
import {
  ShowDetailTabsView,
  type ShowDetail,
} from '../../components/show-tabs/ShowDetailTabsView';
import { useTheme } from '@/lib/theme';
import { useFeedback } from '@/lib/feedback';
import { trpc } from '@/lib/trpc';
import { useNetwork } from '@/lib/network';
import { useCatchUp, useReadTogether } from '@showbook/shared/hooks';
import { useScheduleRead } from '@/components/schedule';
import { CACHE_DEFAULTS } from '@/lib/cache';

export interface ShowDetailScreenProps {
  /** Override the route param — used by the tablet split-view detail pane. */
  showIdProp?: string;
  /**
   * True when mounted inside the Shows tab split view rather than pushed
   * as a stack route. Suppresses the hero back button (the list stays
   * visible alongside, there's nothing to go back to) and swaps the
   * after-delete router pop for clearing the pane selection.
   */
  embeddedInSplitView?: boolean;
}

export default function ShowDetailScreen(
  props: ShowDetailScreenProps = {},
): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { showToast } = useFeedback();
  const params = useLocalSearchParams<{ id: string; tab?: string; tickets?: string }>();
  const paramId = typeof params.id === 'string' ? params.id : '';
  const showId = props.showIdProp ?? paramId;
  const embedded = props.embeddedInSplitView ?? false;

  const query = trpc.shows.detail.useQuery(
    { showId },
    {
      enabled: showId.length > 0,
      // Always read again on opening: the connection may have gone since.
      staleTime: 0,
      gcTime: CACHE_DEFAULTS.gcTime,
      refetchOnReconnect: false,
    },
  );
  const gone = query.error?.data?.code === 'NOT_FOUND';
  const page = useReadTogether(query, useScheduleRead(showId));
  const copy = useCatchUp({ id: showId, online: useNetwork().online, ...page });

  const show = gone ? undefined : (query.data as ShowDetail | undefined);

  // "Open tickets" on the lock screen opens the app, which goes on from there.
  const toTickets = !props.showIdProp && params.tickets === '1' && show !== undefined;
  const ticketUrl = show?.ticketUrl;
  React.useEffect(() => {
    if (!toTickets) return;
    router.setParams({ tickets: undefined });
    if (!ticketUrl) return;
    Linking.openURL(ticketUrl).catch(() => showToast({ kind: 'error', text: "Couldn't open the ticket page." }));
  }, [router, showToast, ticketUrl, toTickets]);

  const onBack = (): void => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/shows');
  };

  // Loading and error states need the top safe-area inset themselves.
  return (
    <View
      style={{ flex: 1, backgroundColor: colors.bg }}
      testID="show-detail-tabs-root"
    >
      {query.isLoading ? (
        <View style={[styles.center, { paddingTop: insets.top }]}>
          <ActivityIndicator color={colors.muted} />
        </View>
      ) : null}
      {query.isError && !show ? (
        <View style={[styles.center, { paddingTop: insets.top }]}>
          <EmptyState
            icon={<AlertCircle size={40} color={colors.faint} strokeWidth={1.5} />}
            title="Couldn't load show"
            subtitle={query.error?.message ?? 'Try again in a moment.'}
            cta={{ label: 'Retry', onPress: () => void query.refetch() }}
          />
        </View>
      ) : null}
      {show ? (
        <ShowDetailTabsView
          show={show}
          onBack={embedded ? undefined : onBack}
          savedAt={page.savedAt}
          copy={copy}
          initialTab={
            typeof params.tab === 'string'
              ? (params.tab as 'overview' | 'setlist' | 'media' | 'notes')
              : undefined
          }
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
