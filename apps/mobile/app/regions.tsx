/**
 * Regions editor — the mobile counterpart to the web Preferences "Regions"
 * section. Datebook layout (plan Task 4.7, mockup `C-Mobile-Regions`):
 *
 *   - each region is a row: city, radius and state, an Active switch, and
 *     a More button. Datebook allows one icon button on a row, the More
 *     button, so Remove (and Pause / Resume, for parity with the switch)
 *     sit in the row's action sheet.
 *   - inline "Add a region" form below the list — city search hits the
 *     same `enrichment.searchPlaces` / `enrichment.placeDetails` procedures
 *     the web picker uses (`AddRegionSheetBody`, shared with Discover).
 *   - hard cap of MAX_REGIONS (5) enforced both on the client (button
 *     replaced by the cap hint) and on the server (`preferences.addRegion`).
 *
 * All three mutations route through `runOptimisticMutation` so they
 * persist into the `pending_writes` outbox and survive offline / kill.
 */

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { MapPin, Pause, Play, Plus, Trash2 } from 'lucide-react-native';
import { AddRegionSheetBody } from '../components/discover/AddRegionSheetBody';
import { Sheet } from '../components/Sheet';
import { Button, MoreButton } from '../components/design-system';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
} from '../components/settings/SettingsList';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache';
import { MAX_REGIONS, canAddRegion } from '@/lib/regions';
import { regionCounter, regionDetail } from '@/lib/me-settings';
import { entityLimitReachedHint } from '@showbook/shared';

interface RegionRow {
  id: string;
  cityName: string;
  radiusMiles: number;
  latitude: number;
  longitude: number;
  active: boolean;
}

export default function RegionsScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();

  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  const regions = (prefsQuery.data?.regions ?? []) as RegionRow[];
  const atCap = !canAddRegion(regions.length);

  // The list and the form share an "is anything in flight?" gate so a
  // burst of taps doesn't enqueue stacked mutations against the same
  // region row.
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);

  const refresh = React.useCallback(() => {
    void utils.preferences.get.invalidate();
  }, [utils]);

  const onToggle = React.useCallback(
    async (region: RegionRow) => {
      if (pendingId) return;
      setPendingId(region.id);
      try {
        await runOptimisticMutation({
          mutation: 'preferences.toggleRegion',
          input: { regionId: region.id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.preferences.toggleRegion.mutate(input),
          reconcile: () => refresh(),
        });
      } catch (err) {
        showToast({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Could not toggle region',
        });
      } finally {
        setPendingId(null);
      }
    },
    [pendingId, refresh, showToast, utils.client.preferences.toggleRegion],
  );

  const onRemove = React.useCallback(
    async (region: RegionRow) => {
      if (pendingId) return;
      setPendingId(region.id);
      try {
        await runOptimisticMutation({
          mutation: 'preferences.removeRegion',
          input: { regionId: region.id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.preferences.removeRegion.mutate(input),
          reconcile: () => refresh(),
        });
        showToast({ kind: 'success', text: `Removed ${region.cityName}` });
      } catch (err) {
        showToast({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Could not remove region',
        });
      } finally {
        setPendingId(null);
      }
    },
    [pendingId, refresh, showToast, utils.client.preferences.removeRegion],
  );

  const onAdd = React.useCallback(
    async (input: { cityName: string; latitude: number; longitude: number; radiusMiles: number }) => {
      try {
        await runOptimisticMutation({
          mutation: 'preferences.addRegion',
          input,
          outbox: getCacheOutbox(),
          call: (i) => utils.client.preferences.addRegion.mutate(i),
          reconcile: () => refresh(),
        });
        showToast({ kind: 'success', text: `Added ${input.cityName}` });
        setAdding(false);
      } catch (err) {
        showToast({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Could not add region',
        });
        throw err;
      }
    },
    [refresh, showToast, utils.client.preferences.addRegion],
  );

  const [sheetRegionId, setSheetRegionId] = React.useState<string | null>(null);
  const sheetRegion = regions.find((r) => r.id === sheetRegionId) ?? null;
  // Keep the last region so the sheet body stays through its close animation.
  const lastSheetRegion = React.useRef<RegionRow | null>(null);
  if (sheetRegion) lastSheetRegion.current = sheetRegion;
  const shown = sheetRegion ?? lastSheetRegion.current;

  return (
    <SettingsScreen
      title="Regions"
      subtitle="Where Discover and your daily email look for shows"
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
      scrollProps={{ keyboardShouldPersistTaps: 'handled' }}
    >
      <View style={styles.counterRow}>
        <Text style={[styles.counter, { color: atCap ? colors.danger : colors.muted }]}>
          {regionCounter(regions.length, MAX_REGIONS)}
        </Text>
      </View>

      <SettingsSection title="Your regions" style={styles.firstSection}>
        {prefsQuery.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.muted} />
          </View>
        ) : regions.length === 0 ? (
          <SettingsRow
            icon={MapPin}
            label="No regions yet"
            detail="Add one below to start seeing nearby shows."
          />
        ) : (
          regions.map((region) => (
            <SettingsRow
              key={region.id}
              label={region.cityName}
              detail={regionDetail(region)}
              accessory={
                <View style={styles.rowControls}>
                  {pendingId === region.id ? (
                    <ActivityIndicator size="small" color={colors.muted} />
                  ) : null}
                  {/* The Pressable is the 44pt target and carries the switch
                      semantics; the Switch inside only draws the state. */}
                  <Pressable
                    onPress={() => void onToggle(region)}
                    disabled={pendingId !== null}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: region.active, disabled: pendingId !== null }}
                    accessibilityLabel={`${region.active ? 'Deactivate' : 'Activate'} ${region.cityName}`}
                    testID={`region-toggle-${region.id}`}
                    style={styles.switchHit}
                  >
                    <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
                      <Switch
                        value={region.active}
                        disabled={pendingId !== null}
                        trackColor={{ false: colors.ruleStrong, true: colors.positive }}
                        thumbColor={colors.bg}
                        accessibilityElementsHidden
                      />
                    </View>
                  </Pressable>
                  <MoreButton
                    label={region.cityName}
                    onPress={() => setSheetRegionId(region.id)}
                    testID={`region-more-${region.id}`}
                  />
                </View>
              }
            />
          ))
        )}
      </SettingsSection>
      <Text style={[styles.helper, { color: colors.muted }]}>
        Paused regions keep their settings and stay out of Discover and the daily email.
      </Text>

      {atCap ? (
        <Text style={[styles.helper, { color: colors.muted }]} testID="regions-cap-hint">
          {entityLimitReachedHint('regions')}
        </Text>
      ) : adding ? (
        <View style={[styles.addCard, { backgroundColor: colors.surface }]}>
          <Text accessibilityRole="header" style={[styles.addTitle, { color: colors.ink }]}>
            Add a region
          </Text>
          <AddRegionSheetBody onCancel={() => setAdding(false)} onSubmit={onAdd} />
        </View>
      ) : (
        <Button
          label="Add a region"
          variant="secondary"
          size="lg"
          fullWidth
          leftIcon={<Plus size={18} color={colors.ink} strokeWidth={2} />}
          onPress={() => setAdding(true)}
          testID="regions-add-button"
          style={styles.addButton}
        />
      )}

      <Sheet open={sheetRegion !== null} onClose={() => setSheetRegionId(null)} fit estimatedContentHeight={236}>
        {shown ? (
          <View style={styles.sheet}>
            <Text style={[styles.sheetTitle, { color: colors.ink }]} numberOfLines={1}>
              {shown.cityName}
            </Text>
            <Text style={[styles.sheetSub, { color: colors.muted }]}>{regionDetail(shown)}</Text>
            <Button
              label={shown.active ? 'Pause region' : 'Resume region'}
              variant="secondary"
              fullWidth
              leftIcon={
                shown.active ? (
                  <Pause size={18} color={colors.ink} strokeWidth={2} />
                ) : (
                  <Play size={18} color={colors.ink} strokeWidth={2} />
                )
              }
              disabled={pendingId !== null}
              onPress={() => {
                setSheetRegionId(null);
                void onToggle(shown);
              }}
              testID="region-sheet-toggle"
            />
            <Button
              label={`Remove ${shown.cityName}`}
              variant="secondary"
              danger
              fullWidth
              leftIcon={<Trash2 size={18} color={colors.danger} strokeWidth={2} />}
              disabled={pendingId !== null}
              onPress={() => {
                setSheetRegionId(null);
                void onRemove(shown);
              }}
              accessibilityLabel={`Remove ${shown.cityName}`}
              testID={`region-remove-${shown.id}`}
            />
            <Button
              label="Cancel"
              variant="ghost"
              fullWidth
              onPress={() => setSheetRegionId(null)}
              testID="region-sheet-cancel"
            />
          </View>
        ) : null}
      </Sheet>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  counterRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  counter: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  firstSection: { marginTop: 4 },
  loading: { paddingVertical: 20, alignItems: 'center' },
  rowControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  switchHit: { minWidth: 52, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  helper: {
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    paddingHorizontal: 4,
    paddingTop: 8,
  },
  addButton: { marginTop: 20 },
  addCard: {
    marginTop: 20,
    borderRadius: RADII.lg,
    padding: 16,
    gap: 8,
  },
  addTitle: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  sheet: { paddingHorizontal: 20, gap: 10 },
  sheetTitle: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  sheetSub: {
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    marginBottom: 6,
  },
});
