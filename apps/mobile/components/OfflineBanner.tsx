/**
 * OfflineBanner — small, persistent, non-dismissable status strip shown at
 * the top of the screen whenever `useNetwork().online` is false.
 *
 * The first row of `BannerLayout`, which gives it its own space above the
 * screens. Intentionally has no dismiss affordance: it's a status
 * indicator, not a notification.
 *
 * Datebook: a full-width `surfaceRaised` strip with a hairline `rule`
 * below it, matching the Banner, ink label at the small body size.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { WifiOff } from '@/lib/icons';

import { useTheme } from '@/lib/theme';
import { useNetwork } from '@/lib/network';
import { TYPE_RAMP } from '@/lib/theme-utils';

export function OfflineBanner(): React.JSX.Element | null {
  const { online } = useNetwork();
  const { tokens } = useTheme();
  const { colors } = tokens;

  if (online) return null;

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel="Offline mode"
      style={[
        styles.banner,
        { backgroundColor: colors.surfaceRaised, borderBottomColor: colors.rule },
      ]}
    >
      <WifiOff size={14} color={colors.muted} strokeWidth={2} />
      <Text style={[styles.label, { color: colors.ink }]}>You&apos;re offline</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  label: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
});
