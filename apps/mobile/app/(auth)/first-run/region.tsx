/**
 * First-run step 4 of 5 — set the user's home region.
 *
 * Receives optional lat/lng from the previous location step. When present,
 * we reverse-geocode them to a city name and let the user confirm. When
 * absent (permission denied, GPS timed out, "Use city instead"), the city
 * picker is the primary path. Persists via `preferences.addRegion`.
 *
 * Why this step exists: the daily digest filters announcements to the
 * user's followed regions. Without at least one region the email falls back
 * to "shows from everywhere", which is noisy. This step closes that gap
 * during onboarding instead of leaving it as a hidden setting.
 */

import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Location from 'expo-location';
import { MapPin } from '@/lib/icons';
import { FirstRunStep, MapIllustration, StepCard } from './_components';
import { firstRunStepLabel } from '@/lib/system-states';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFirstRunFlow } from '@/lib/useFirstRunFlow';
import { usePlacesTypeahead } from '@/lib/usePlacesTypeahead';
import { newPlacesSessionToken } from '@/lib/places-token';
import { getDailyLimit, type DailyLimitInfo } from '@/lib/daily-limit';
import { DailyLimitNotice } from '@/components/DailyLimitNotice';

type Mode =
  | { kind: 'idle' }
  | { kind: 'resolved'; cityName: string; latitude: number; longitude: number }
  | { kind: 'picker' };

const DEFAULT_RADIUS_MILES = 25;
const RADIUS_OPTIONS = [15, 25, 50, 100] as const;

export default function FirstRunRegion(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { position, goNext } = useFirstRunFlow();
  const pos = position('region');
  const params = useLocalSearchParams<{ lat?: string; lng?: string }>();

  const initialLat = params.lat ? Number(params.lat) : null;
  const initialLng = params.lng ? Number(params.lng) : null;
  const haveCoords =
    initialLat != null &&
    initialLng != null &&
    Number.isFinite(initialLat) &&
    Number.isFinite(initialLng);

  const [mode, setMode] = React.useState<Mode>({ kind: 'idle' });
  const [radius, setRadius] = React.useState<number>(DEFAULT_RADIUS_MILES);
  const [reverseError, setReverseError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  // Picker state — driven by enrichment.searchPlaces / placeDetails so we
  // stay in the same backend infrastructure web Preferences uses.
  // Text, debounce, the Places session token and any daily limit.
  const box = usePlacesTypeahead({ mint: newPlacesSessionToken, debounceMs: 350 });
  const { debouncedQuery } = box;
  // A daily limit hit by the details call of a pick.
  const [pickLimit, setPickLimit] = React.useState<DailyLimitInfo | null>(null);

  const advance = React.useCallback(() => {
    goNext('region');
  }, [goNext]);

  const addRegion = trpc.preferences.addRegion.useMutation({
    onSuccess: () => advance(),
    onError: (e) => setSubmitError(e.message ?? 'Could not save region'),
  });

  // Reverse-geocode device coords once on mount. Falls back to the picker
  // if Apple/Google's reverse lookup fails or returns no city.
  React.useEffect(() => {
    if (!haveCoords) {
      setMode({ kind: 'picker' });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const results = await Location.reverseGeocodeAsync({
          latitude: initialLat as number,
          longitude: initialLng as number,
        });
        const first = results[0];
        const city = first?.city ?? first?.subregion ?? first?.region ?? null;
        if (cancelled) return;
        if (city) {
          setMode({
            kind: 'resolved',
            cityName: city,
            latitude: initialLat as number,
            longitude: initialLng as number,
          });
        } else {
          setReverseError("We couldn't name that location — pick a city below.");
          setMode({ kind: 'picker' });
        }
      } catch {
        if (cancelled) return;
        setReverseError("Reverse lookup failed — pick a city below.");
        setMode({ kind: 'picker' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [haveCoords, initialLat, initialLng]);

  const onUseDetected = React.useCallback(() => {
    if (mode.kind !== 'resolved') return;
    setSubmitError(null);
    addRegion.mutate({
      cityName: mode.cityName,
      latitude: mode.latitude,
      longitude: mode.longitude,
      radiusMiles: radius,
    });
  }, [addRegion, mode, radius]);

  const onSwitchToPicker = React.useCallback(() => {
    setMode({ kind: 'picker' });
    setReverseError(null);
  }, []);

  const { endSession, reportError } = box;
  const citySearch = trpc.enrichment.searchPlaces.useQuery(
    { query: debouncedQuery, types: 'city', sessionToken: box.sessionToken },
    { enabled: box.canSearch, retry: false },
  );
  React.useEffect(() => {
    reportError(citySearch.error);
  }, [citySearch.error, reportError]);
  const dailyLimit = box.dailyLimit ?? pickLimit;

  const utils = trpc.useUtils();

  const onPickCity = React.useCallback(
    async (place: { placeId: string; displayName: string }) => {
      setSubmitError(null);
      setPickLimit(null);
      try {
        // The pick ends the typing session: same token, then never again.
        const details = await utils.client.enrichment.placeDetails.query({
          placeId: place.placeId,
          sessionToken: endSession(),
        });
        if (!details) throw new Error('Place lookup returned no details');
        addRegion.mutate({
          cityName: details.city || details.name || place.displayName,
          latitude: details.latitude,
          longitude: details.longitude,
          radiusMiles: radius,
        });
      } catch (e) {
        const limit = getDailyLimit(e);
        if (limit) {
          setPickLimit(limit);
          return;
        }
        setSubmitError(
          e instanceof Error ? e.message : 'Could not load city details',
        );
      }
    },
    [addRegion, radius, utils.client.enrichment.placeDetails, endSession],
  );

  const radiusRow = (
    <View style={styles.radiusRow} accessibilityRole="radiogroup" accessibilityLabel="Radius">
      {RADIUS_OPTIONS.map((mi) => {
        const selected = radius === mi;
        return (
          <Pressable
            key={mi}
            onPress={() => setRadius(mi)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.radiusPill,
              {
                backgroundColor: selected
                  ? colors.ink
                  : pressed
                    ? colors.surfaceHover
                    : colors.surfaceRaised,
              },
            ]}
          >
            <Text style={[styles.radiusLabel, { color: selected ? colors.bg : colors.ink }]}>
              {mi} mi
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  const error = submitError ?? reverseError;
  const errorLine = error ? (
    <Text accessibilityRole="alert" style={[styles.errorText, { color: colors.danger }]}>
      {error}
    </Text>
  ) : null;

  const illustration =
    mode.kind === 'idle' ? (
      <StepCard>
        <View style={styles.idleRow}>
          <ActivityIndicator color={colors.accentStrong} />
          <Text style={[styles.metaText, { color: colors.muted }]}>Finding your area…</Text>
        </View>
      </StepCard>
    ) : mode.kind === 'resolved' ? (
      <StepCard padded={false}>
        <MapIllustration />
        <View style={styles.resolvedBody}>
          <View>
            <Text style={[styles.cityName, { color: colors.ink }]} numberOfLines={2}>
              {mode.cityName}
            </Text>
            <Text style={[styles.metaText, { color: colors.muted }]}>Within {radius} mi</Text>
          </View>
          {radiusRow}
          {errorLine}
        </View>
      </StepCard>
    ) : (
      <StepCard>
        {errorLine}
        <TextInput
          style={[styles.pickerInput, { color: colors.ink, backgroundColor: colors.surfaceRaised }]}
          value={box.text}
          onChangeText={box.onChangeText}
          placeholder="e.g. San Francisco"
          placeholderTextColor={colors.faint}
          autoCorrect={false}
          autoCapitalize="words"
          accessibilityLabel="City"
          testID="region-city-input"
        />
        {dailyLimit ? (
          <DailyLimitNotice
            compact
            limit={dailyLimit}
            hint="You can skip this and add a region later."
          />
        ) : null}
        {citySearch.isLoading && debouncedQuery.length >= 2 ? (
          <Text style={[styles.metaText, { color: colors.muted }]}>Searching…</Text>
        ) : null}
        {!dailyLimit && citySearch.data && citySearch.data.length > 0 ? (
          <View>
            {citySearch.data.slice(0, 5).map((p, i) => (
              <Pressable
                key={p.placeId}
                onPress={() => onPickCity(p)}
                disabled={addRegion.isPending}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.pickerOption,
                  {
                    borderTopColor: colors.rule,
                    borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
                    backgroundColor: pressed ? colors.surfaceHover : 'transparent',
                  },
                ]}
              >
                <MapPin size={18} color={colors.muted} strokeWidth={2} />
                <View style={styles.pickerOptionText}>
                  <Text style={[styles.pickerOptionName, { color: colors.ink }]} numberOfLines={1}>
                    {p.displayName}
                  </Text>
                  <Text style={[styles.metaText, { color: colors.muted }]} numberOfLines={1}>
                    {p.formattedAddress}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}
        {!dailyLimit && citySearch.data?.length === 0 && debouncedQuery.length >= 2 && !citySearch.isLoading ? (
          <Text style={[styles.metaText, { color: colors.muted }]}>No matches</Text>
        ) : null}
        <Text style={[styles.radiusHeading, { color: colors.muted }]}>Radius</Text>
        {radiusRow}
      </StepCard>
    );

  // The first match is what the main button confirms, so a typed city can be
  // taken without finding its row. Skipping stays the quiet option.
  const topMatch =
    mode.kind === 'picker' && !dailyLimit && debouncedQuery.length >= 2
      ? citySearch.data?.[0]
      : undefined;
  const primaryLabel =
    mode.kind === 'resolved'
      ? 'Use this region'
      : topMatch
        ? `Use ${topMatch.displayName}`
        : 'Choose your city';
  const onPrimary = () => {
    if (mode.kind === 'resolved') onUseDetected();
    else if (topMatch) void onPickCity(topMatch);
  };
  const secondaryLabel = mode.kind === 'resolved' ? 'Pick a different city' : 'Skip for now';
  const onSecondary = mode.kind === 'resolved' ? onSwitchToPicker : advance;

  return (
    <FirstRunStep
      step={pos.step}
      total={pos.total}
      eyebrow={firstRunStepLabel(pos.step, pos.total)}
      title="Your home base."
      body="We'll focus your daily email and Discover feed on shows here. You can add more regions later in Preferences."
      illustration={illustration}
      primaryLabel={primaryLabel}
      onPrimary={onPrimary}
      primaryDisabled={mode.kind !== 'resolved' && !topMatch}
      secondaryLabel={secondaryLabel}
      onSecondary={onSecondary}
      onSkip={advance}
      pending={addRegion.isPending}
    />
  );
}

const styles = StyleSheet.create({
  idleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
  },
  resolvedBody: {
    paddingTop: 14,
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 12,
  },
  cityName: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 20,
    lineHeight: 25,
    letterSpacing: -0.4,
  },
  metaText: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 19,
  },
  radiusHeading: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    marginTop: 4,
  },
  radiusRow: {
    flexDirection: 'row',
    gap: 6,
  },
  radiusPill: {
    flex: 1,
    minHeight: 36,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radiusLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  pickerInput: {
    fontFamily: 'Figtree 500',
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: RADII.sm,
  },
  pickerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 4,
    borderRadius: RADII.xs,
  },
  pickerOptionText: {
    flex: 1,
    minWidth: 0,
  },
  pickerOptionName: {
    fontFamily: 'Figtree 600',
    fontSize: 16,
  },
  errorText: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    lineHeight: 19,
  },
});
