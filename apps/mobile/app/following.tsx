/**
 * Following: every artist, venue and region the account follows, in one
 * place, opened from Me. Discover's menus follow and unfollow too; this is
 * the same list without the filters.
 *
 * A region paused before pausing left the settings is listed as paused, with
 * Resume, so it isn't stuck off.
 */

import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { canAddEntity, entityLimit, entityLimitReachedHint, type FacetKey } from '@showbook/shared';

import { AddToDiscoverSheet } from '../components/discover/AddToDiscoverSheet';
import { useUnfollow } from '../components/discover/useUnfollow';
import { Button } from '../components/design-system';
import { SegmentedControl } from '../components/SegmentedControl';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsTextButton,
} from '../components/settings/SettingsList';
import { useAuth } from '@/lib/auth';
import { getCacheOutbox, invalidateDiscoverFeeds, useCachedQuery } from '@/lib/cache';
import { useFeedback } from '@/lib/feedback';
import { followingRows, FOLLOWING_COPY } from '@/lib/following';
import { Plus } from '@/lib/icons';
import { runOptimisticMutation, wasRefused } from '@/lib/mutations';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc, type RouterOutput } from '@/lib/trpc';

type Client = ReturnType<typeof trpc.useUtils>['client'];
type FollowedVenues = RouterOutput<Client['venues']['followed']['query']>;
type FollowedArtists = RouterOutput<Client['performers']['followed']['query']>;
type Preferences = RouterOutput<Client['preferences']['get']['query']>;

export default function FollowingScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const unfollow = useUnfollow();
  const [tab, setTab] = React.useState<FacetKey>('artists');
  const [adding, setAdding] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // The keys Discover reads, so a change here shows there at once.
  const enabled = Boolean(token);
  const artists = useCachedQuery<FollowedArtists>({
    queryKey: ['mobile', 'artists', 'followed'],
    queryFn: () => utils.client.performers.followed.query(),
    enabled,
  });
  const venues = useCachedQuery<FollowedVenues>({
    queryKey: ['mobile', 'venues', 'followed'],
    queryFn: () => utils.client.venues.followed.query(),
    enabled,
  });
  const preferences = useCachedQuery<Preferences>({
    queryKey: ['mobile', 'preferences', 'get'],
    queryFn: () => utils.client.preferences.get.query(),
    enabled,
  });

  const query = { artists, venues, regions: preferences }[tab];
  const rows = followingRows(tab, {
    artists: artists.data,
    venues: venues.data,
    regions: preferences.data?.regions,
  });
  const copy = FOLLOWING_COPY[tab];
  const canAdd = canAddEntity(tab, rows?.length ?? 0);

  const run = async (id: string, action: () => Promise<unknown>): Promise<void> => {
    setBusyId(id);
    try {
      await action();
    } finally {
      setBusyId(null);
    }
  };

  const markResumed = (id: string): void => {
    queryClient.setQueryData<Preferences>(['mobile', 'preferences', 'get'], (prev) =>
      prev
        ? { ...prev, regions: prev.regions.map((r) => (r.id === id ? { ...r, active: true } : r)) }
        : prev,
    );
  };

  const resume = async (id: string): Promise<void> => {
    try {
      await runOptimisticMutation({
        mutation: 'preferences.toggleRegion',
        input: { regionId: id },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.preferences.toggleRegion.mutate(input),
        dropOnFailure: wasRefused,
        reconcile: () => {
          markResumed(id);
          invalidateDiscoverFeeds(queryClient);
          void utils.preferences.get.invalidate();
        },
      });
    } catch (err) {
      if (wasRefused(err)) {
        showToast({ kind: 'error', text: "Couldn't resume that region. Try again." });
        void preferences.refetch();
        return;
      }
      // Queued. The write is a toggle, so the row must not offer it again.
      markResumed(id);
      showToast({ kind: 'info', text: "We'll resume it when you're back online." });
    }
  };

  return (
    <SettingsScreen
      title="Following"
      subtitle="What Discover and your daily email look for"
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
    >
      <View style={styles.tabs}>
        <SegmentedControl<FacetKey>
          testID="following-tabs"
          options={[
            { value: 'artists', label: 'Artists' },
            { value: 'venues', label: 'Venues' },
            { value: 'regions', label: 'Regions' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </View>

      <Button
        label={copy.add}
        variant="secondary"
        size="lg"
        fullWidth
        disabled={!canAdd || !rows}
        leftIcon={<Plus size={18} color={colors.ink} strokeWidth={2} />}
        onPress={() => setAdding(true)}
        testID={`following-add-${tab}`}
      />
      {canAdd ? null : (
        <Text style={[styles.note, { color: colors.muted }]}>{entityLimitReachedHint(tab)}</Text>
      )}

      <SettingsSection
        title={rows ? `${rows.length} of ${entityLimit(tab)}` : undefined}
        testID="following-list"
      >
        {!rows ? (
          query.isError ? (
            <SettingsRow
              label={copy.failed}
              accessory={
                <SettingsTextButton label="Try again" onPress={() => void query.refetch()} />
              }
            />
          ) : (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.muted} />
            </View>
          )
        ) : rows.length === 0 ? (
          <SettingsRow label={copy.empty} detail={copy.emptyDetail} />
        ) : (
          rows.map((row) => (
            <SettingsRow
              key={row.id}
              label={row.name}
              detail={row.detail}
              accessory={
                <View style={styles.actions}>
                  {row.paused ? (
                    <SettingsTextButton
                      label="Resume"
                      onPress={() => void run(row.id, () => resume(row.id))}
                      disabled={busyId !== null}
                      accessibilityLabel={`Resume ${row.name}`}
                      testID={`following-resume-${row.id}`}
                    />
                  ) : null}
                  <SettingsTextButton
                    label={copy.remove}
                    onPress={() => void run(row.id, () => unfollow(tab, row.id, row.name))}
                    disabled={busyId !== null}
                    accessibilityLabel={`${copy.remove} ${row.name}`}
                    testID={`following-remove-${row.id}`}
                  />
                </View>
              }
            />
          ))
        )}
      </SettingsSection>

      <AddToDiscoverSheet tab={tab} open={adding} onClose={() => setAdding(false)} />
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  tabs: { marginTop: 8, marginBottom: 12 },
  loading: { paddingVertical: 20, alignItems: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  note: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    paddingHorizontal: 4,
    paddingTop: 8,
  },
});
