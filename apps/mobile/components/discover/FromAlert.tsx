/** The listing an alert led to (`?show=`), over the feed: it can be anywhere in it, or not at all. */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { NOTICE_PAGE } from '@showbook/shared';
import type { SavedShow, WatchToggle } from '@/lib/discover-watch';
import { X } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { Button } from '../design-system';
import { DiscoverRow, type DiscoverRowItem } from './DiscoverRow';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function FromAlert({
  watched,
  saved,
  onToggleWatch,
}: {
  watched: ReadonlySet<string>;
  saved: ReadonlyMap<string, SavedShow>;
  onToggleWatch: WatchToggle;
}): React.JSX.Element | null {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { show } = useLocalSearchParams<{ show?: string }>();
  const id = show && UUID.test(show) ? show : null;
  const { data, isError, isFetching, fetchStatus, refetch } = trpc.discover.one.useQuery(
    { announcementId: id ?? '' },
    { enabled: id !== null },
  );
  if (!id) return null;
  // Offline, the request waits without failing.
  const failed = data === undefined && ((isError && !isFetching) || fetchStatus === 'paused');
  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]} testID="discover-from-alert">
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.muted }]}>
          {NOTICE_PAGE.fromAlert}
        </Text>
        <Pressable
          onPress={() => router.setParams({ show: undefined })}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.close}
        >
          <X size={18} color={colors.muted} strokeWidth={2} />
        </Pressable>
      </View>
      {data ? (
        <DiscoverRow
          item={data as DiscoverRowItem}
          isWatching={watched.has(id)}
          savedShow={saved.get(id)}
          onToggleWatch={onToggleWatch}
          showCity
          first
          showDate
        />
      ) : (
        <Text accessibilityLiveRegion="polite" style={[styles.gone, { color: colors.muted }]}>
          {failed ? NOTICE_PAGE.findFailed : data === null ? NOTICE_PAGE.off : NOTICE_PAGE.finding}
        </Text>
      )}
      {failed ? (
        <View style={styles.retry}>
          <Button variant="secondary" fullWidth label={NOTICE_PAGE.retry} onPress={() => void refetch()} testID="from-alert-retry" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 14, borderRadius: RADII.md },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.bodySmall.fontSize },
  close: { width: 44, height: 44, marginRight: -13, alignItems: 'center', justifyContent: 'center' },
  gone: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, paddingBottom: 14 },
  retry: { paddingBottom: 14 },
});
