/**
 * OfflineBanner — small, persistent, non-dismissable status strip shown at
 * the top of the screen whenever `useNetwork().online` is false.
 *
 * Renders absolute above content (same z-layer as `BannerHost`) so it
 * doesn't push screens' TopBars below the fold. Intentionally has no
 * dismiss affordance — it's a status indicator, not a notification.
 *
 * Datebook: a full-width `surfaceRaised` strip with a hairline `rule`
 * below it, matching the Banner, ink label at the small body size.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WifiOff } from 'lucide-react-native';

import { useTheme } from '@/lib/theme';
import { useNetwork } from '@/lib/network';
import { TYPE_RAMP } from '@/lib/theme-utils';

export function OfflineBanner(): React.JSX.Element | null {
  const { online } = useNetwork();
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();

  if (online) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { top: insets.top }]}
    >
      <View
        accessibilityRole="alert"
        accessibilityLabel="Offline mode"
        style={[
          styles.banner,
          {
            backgroundColor: colors.surfaceRaised,
            borderBottomColor: colors.rule,
          },
        ]}
      >
        <WifiOff size={14} color={colors.muted} strokeWidth={2} />
        <Text
          style={[
            styles.label,
            { color: colors.ink },
          ]}
        >
          You&apos;re offline
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 998,
  },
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
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
});
