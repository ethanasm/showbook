/**
 * Over-quota state — `/over-quota`.
 *
 * Full-screen takeover the upload pipeline routes to when any file's
 * intent / PUT / confirm step surfaces an `OverQuotaError`. "Manage
 * storage" goes to Me (server quotas; the user can already delete media
 * from the lightbox / show detail).
 *
 * Reads the user's current quota usage so the copy can reflect "4.9 GB of
 * 5 GB used" rather than just a generic refusal.
 *
 * Datebook: the shared `SystemState` in the danger tone, a filled usage
 * card with a meter, then the yellow primary and a quiet "Not now".
 * Centred in a 480pt column on medium and tablet.
 */

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ChevronLeft, AlertCircle } from 'lucide-react-native';

import { TopBar } from '../components/TopBar';
import { SystemState } from '../components/SystemState';
import { Button } from '../components/design-system';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { CACHE_DEFAULTS } from '@/lib/cache';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { formatStorage, quotaFraction } from '@/lib/system-states';

export default function OverQuotaScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const quota = trpc.media.getQuota.useQuery(undefined, {
    staleTime: CACHE_DEFAULTS.staleTime,
    gcTime: CACHE_DEFAULTS.gcTime,
  });

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  const back = (
    <Pressable
      onPress={goBack}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="Back"
      style={styles.backButton}
    >
      <ChevronLeft size={24} color={colors.ink} strokeWidth={2} />
    </Pressable>
  );

  const used = quota.data?.used.userBytes ?? 0;
  const limit = quota.data?.limits.userBytes ?? 0;
  const fraction = quotaFraction(used, limit);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <TopBar title="Storage full" eyebrow="MEDIA" leading={back} />

      <SystemState
          tone="danger"
        icon={<AlertCircle size={30} color={colors.danger} strokeWidth={1.8} />}
        title="You’re out of media storage."
        body="We couldn’t finish uploading. Free up space by removing photos or videos from earlier shows, or upgrade your plan to keep adding memories."
      >
        <View style={[styles.usageCard, { backgroundColor: colors.surface }]}>
          {quota.isLoading ? (
            <ActivityIndicator color={colors.muted} accessibilityLabel="Loading usage" />
          ) : quota.data ? (
            <>
              <Text style={[styles.usageLabel, { color: colors.muted }]}>Usage</Text>
              <Text style={[styles.usageValue, { color: colors.ink }]}>
                {`${formatStorage(used)} of ${formatStorage(limit)} used`}
              </Text>
              <View
                style={[styles.meter, { backgroundColor: colors.surfaceHover }]}
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
              >
                <View
                  style={[
                    styles.meterFill,
                    {
                      width: `${Math.round(fraction * 100)}%`,
                      backgroundColor: fraction >= 1 ? colors.danger : colors.ink,
                    },
                  ]}
                />
              </View>
            </>
          ) : (
            <Text style={[styles.usageLabel, { color: colors.muted }]}>Quota unavailable</Text>
          )}
        </View>

        <Button
          label="Manage storage"
          accessibilityLabel="Manage storage"
          onPress={() => router.push('/me')}
          size="lg"
          fullWidth
          style={styles.primary}
        />
        <Button
          label="Not now"
          accessibilityLabel="Go back"
          onPress={goBack}
          variant="ghost"
          size="lg"
          fullWidth
        />
      </SystemState>
    </View>
  );
}

const styles = StyleSheet.create({
  backButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  usageCard: {
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderRadius: RADII.lg,
    gap: 6,
  },
  usageLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
  },
  usageValue: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 20,
    lineHeight: 25,
    fontVariant: ['tabular-nums'],
  },
  meter: {
    height: 8,
    borderRadius: RADII.pill,
    overflow: 'hidden',
    marginTop: 4,
  },
  meterFill: {
    height: '100%',
    borderRadius: RADII.pill,
  },
  primary: {
    marginTop: 8,
  },
});
