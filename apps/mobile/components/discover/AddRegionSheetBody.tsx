/**
 * Inline region-add form used by the regions editor (`app/regions.tsx`)
 * AND by the Discover tab's add sheet (`AddToDiscoverSheet.tsx`). Same
 * city typeahead → `enrichment.placeDetails` resolve → radius picker →
 * `preferences.addRegion` flow as the original inline form on the
 * regions screen; lifted into a shared component so both surfaces post
 * to the same backing logic.
 *
 * The component is headless about the mutation itself — the caller
 * supplies `onSubmit` so the regions screen can wrap it in
 * `runOptimisticMutation` (with the outbox + reconcile semantics it
 * already owns) and the Discover sheet can do the same without
 * threading the regions screen's helpers down through `Sheet`.
 */

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import {
  DEFAULT_RADIUS_MILES,
  RADIUS_OPTIONS,
  parseRegionInput,
} from '@/lib/regions';
import { entityLimitReachedHint, InputMaxLength } from '@showbook/shared';
import { usePlacesTypeahead } from '@/lib/usePlacesTypeahead';
import { newPlacesSessionToken } from '@/lib/places-token';
import { getDailyLimit, type DailyLimitInfo } from '@/lib/daily-limit';
import { DailyLimitNotice } from '../DailyLimitNotice';

export interface AddRegionInput {
  cityName: string;
  latitude: number;
  longitude: number;
  radiusMiles: number;
}

export function AddRegionSheetBody({
  onCancel,
  onSubmit,
  submitLabel = 'Add region',
  atCap = false,
}: {
  onCancel: () => void;
  onSubmit: (input: AddRegionInput) => Promise<void>;
  submitLabel?: string;
  /**
   * When true the user has already hit the region cap. The submit control
   * is disabled and a persistent cap hint replaces the transient validation
   * error, so the sheet explains why "Add region" is unavailable instead of
   * letting the user fill out a form that would 400 on submit. The regions
   * editor (`app/regions.tsx`) never renders this body at cap, so it leaves
   * the default `false`.
   */
  atCap?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const utils = trpc.useUtils();

  // Text, debounce, the Places session token and any daily limit.
  const box = usePlacesTypeahead({ mint: newPlacesSessionToken });
  const { debouncedQuery } = box;
  const [resolved, setResolved] = React.useState<{
    cityName: string;
    latitude: number;
    longitude: number;
  } | null>(null);
  const [radius, setRadius] = React.useState<number>(DEFAULT_RADIUS_MILES);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // A daily limit hit by the details call of a pick.
  const [pickLimit, setPickLimit] = React.useState<DailyLimitInfo | null>(null);

  const { onChangeText, showText, endSession, reportError } = box;
  const onQueryChange = React.useCallback(
    (value: string) => {
      onChangeText(value);
      setError(null);
      if (resolved !== null) setResolved(null);
    },
    [resolved, onChangeText],
  );

  const citySearch = trpc.enrichment.searchPlaces.useQuery(
    { query: debouncedQuery, types: 'city', sessionToken: box.sessionToken },
    { enabled: box.canSearch && !resolved, retry: false },
  );
  React.useEffect(() => {
    reportError(citySearch.error);
  }, [citySearch.error, reportError]);
  const dailyLimit = box.dailyLimit ?? pickLimit;

  const onPick = React.useCallback(
    async (place: { placeId: string; displayName: string }) => {
      setError(null);
      setPickLimit(null);
      try {
        // The pick ends the typing session: same token, then never again.
        const details = await utils.client.enrichment.placeDetails.query({
          placeId: place.placeId,
          sessionToken: endSession(),
        });
        if (!details) throw new Error('No details for that place');
        const cityName = details.city || details.name || place.displayName;
        setResolved({
          cityName,
          latitude: details.latitude,
          longitude: details.longitude,
        });
        showText(cityName);
      } catch (e) {
        const limit = getDailyLimit(e);
        if (limit) setPickLimit(limit);
        else setError(e instanceof Error ? e.message : 'Could not load city details');
      }
    },
    [utils.client.enrichment.placeDetails, endSession, showText],
  );

  const onSubmitPressed = React.useCallback(async () => {
    if (atCap) return;
    if (!resolved) {
      setError('Pick a city from the suggestions first.');
      return;
    }
    const parsed = parseRegionInput({
      cityName: resolved.cityName,
      latitude: resolved.latitude,
      longitude: resolved.longitude,
      radiusMiles: radius,
    });
    if (!parsed.ok) {
      setError('Invalid input — pick a different city or radius.');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit(parsed.value);
    } catch {
      // Caller surfaces an error toast.
    } finally {
      setSubmitting(false);
    }
  }, [atCap, resolved, radius, onSubmit]);

  return (
    <View
      style={[
        styles.formCard,
        { backgroundColor: colors.surface, borderColor: colors.rule },
      ]}
    >
      <Text style={[styles.formLabel, { color: colors.muted }]}>CITY</Text>
      <TextInput
        value={box.text}
        onChangeText={onQueryChange}
        placeholder="e.g. Nashville"
        placeholderTextColor={colors.faint}
        autoCorrect={false}
        autoCapitalize="words"
        editable={!submitting}
        maxLength={InputMaxLength.regionCity}
        testID="regions-add-city-input"
        style={[
          styles.formInput,
          { color: colors.ink, borderColor: colors.rule, backgroundColor: colors.bg },
        ]}
      />

      {!resolved && dailyLimit ? (
        <DailyLimitNotice compact limit={dailyLimit} style={styles.limitNotice} />
      ) : null}

      {!resolved && !dailyLimit && debouncedQuery.length >= 2 ? (
        <View style={styles.suggestions}>
          {citySearch.isLoading ? (
            <Text style={[styles.formHint, { color: colors.muted }]}>Searching…</Text>
          ) : null}
          {citySearch.isError ? (
            <Text style={[styles.formHint, { color: colors.danger }]}>
              City search is unavailable right now.
            </Text>
          ) : null}
          {citySearch.data?.slice(0, 5).map((p) => (
            <Pressable
              key={p.placeId}
              onPress={() => void onPick(p)}
              disabled={submitting}
              accessibilityRole="button"
              testID={`regions-add-suggestion-${p.placeId}`}
              style={({ pressed }) => [
                styles.suggestion,
                { borderColor: colors.rule },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.suggestionName, { color: colors.ink }]} numberOfLines={1}>
                {p.displayName}
              </Text>
              <Text
                style={[styles.suggestionMeta, { color: colors.muted }]}
                numberOfLines={1}
              >
                {p.formattedAddress}
              </Text>
            </Pressable>
          ))}
          {citySearch.data && citySearch.data.length === 0 && !citySearch.isLoading ? (
            <Text style={[styles.formHint, { color: colors.faint }]}>No matches</Text>
          ) : null}
        </View>
      ) : null}

      <Text style={[styles.formLabel, { color: colors.muted, marginTop: 12 }]}>
        RADIUS
      </Text>
      <View style={styles.radiusRow}>
        {RADIUS_OPTIONS.map((mi) => {
          const selected = radius === mi;
          return (
            <Pressable
              key={mi}
              onPress={() => setRadius(mi)}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel={`${mi} mile radius`}
              testID={`regions-add-radius-${mi}`}
              style={[
                styles.radiusChip,
                {
                  borderColor: selected ? colors.accentStrong : colors.rule,
                  backgroundColor: selected ? colors.accentFaded : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  styles.radiusChipLabel,
                  { color: selected ? colors.accentStrong : colors.muted },
                ]}
              >
                {mi}mi
              </Text>
            </Pressable>
          );
        })}
      </View>

      {atCap ? (
        <Text
          style={[styles.formError, { color: colors.danger }]}
          testID="regions-add-cap-message"
        >
          {entityLimitReachedHint('regions')}
        </Text>
      ) : error ? (
        <Text style={[styles.formError, { color: colors.danger }]}>{error}</Text>
      ) : null}

      <View style={styles.formActions}>
        <Pressable
          onPress={() => void onSubmitPressed()}
          disabled={submitting || !resolved || atCap}
          accessibilityRole="button"
          accessibilityLabel={submitLabel}
          accessibilityState={{ disabled: submitting || !resolved || atCap }}
          testID="regions-add-submit"
          style={({ pressed }) => [
            styles.primaryButton,
            {
              backgroundColor: colors.accent,
              opacity: submitting || !resolved || atCap ? 0.5 : 1,
            },
            pressed && styles.pressed,
          ]}
        >
          {submitting ? (
            <ActivityIndicator color={colors.accentText} />
          ) : (
            <Text style={[styles.primaryButtonLabel, { color: colors.accentText }]}>
              {submitLabel}
            </Text>
          )}
        </Pressable>
        <Pressable
          onPress={onCancel}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          style={({ pressed }) => [
            styles.secondaryButton,
            { borderColor: colors.rule },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.secondaryButtonLabel, { color: colors.muted }]}>
            Cancel
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  formCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 16,
    gap: 6,
  },
  formLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 10.5,
    letterSpacing: 0.9,
    textTransform: 'uppercase',
  },
  formInput: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: RADII.lg,
  },
  suggestions: {
    gap: 4,
    marginTop: 4,
  },
  limitNotice: {
    marginTop: 4,
  },
  suggestion: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: RADII.md,
  },
  suggestionName: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
  },
  suggestionMeta: {
    fontFamily: 'Figtree 400',
    fontSize: 10.5,
    marginTop: 1,
  },
  formHint: {
    fontFamily: 'Figtree 400',
    fontSize: 11,
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 6,
  },
  radiusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  radiusChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  radiusChipLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 11,
    letterSpacing: 0.4,
  },
  formError: {
    fontFamily: 'Figtree 400',
    fontSize: 11,
    marginTop: 4,
  },
  formActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  primaryButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 13,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  secondaryButton: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  pressed: {
    opacity: 0.85,
  },
});
