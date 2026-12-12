/**
 * HomeHeader — the Datebook Home header row.
 *
 * The gold-ticket `BrandMark` and the `showbook` wordmark at the screen
 * title size, the stat line under it ("3 on deck · 18 shows this year"),
 * and the header actions on the right, each in a 44pt filled disc (the
 * mockup's search and Me buttons). The mockup draws a greeting where the
 * wordmark sits; the wordmark stays, as on web Home, so the visible label
 * and the specs that look for it don't change.
 *
 * The stat text comes from `formatStatStrip` in lib/home-format.ts.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { formatStatStrip } from '@/lib/home-format';
import { BrandMark } from './BrandMark';
import { GlassSurface } from './GlassSurface';

export interface HomeHeaderProps {
  /** Count of "on deck" shows — anything ticketed or watching with a future date. */
  upcomingCount: number;
  /** Count of past shows whose date falls in the current calendar year. */
  thisYearCount: number;
  /** Header actions; each is centred in a filled 44pt disc. */
  actions?: React.ReactNode[];
}

export function HomeHeader({
  upcomingCount,
  thisYearCount,
  actions = [],
}: HomeHeaderProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const stat = formatStatStrip(upcomingCount, thisYearCount);

  return (
    <View style={styles.row}>
      <View style={styles.titleBlock}>
        <View style={styles.brandGroup}>
          <BrandMark size={30} />
          <Text
            accessibilityRole="header"
            style={[styles.wordmark, { color: colors.ink }]}
            numberOfLines={1}
          >
            showbook
          </Text>
        </View>
        {stat ? (
          <Text style={[styles.stat, { color: colors.muted }]} numberOfLines={1}>
            {stat}
          </Text>
        ) : null}
      </View>
      {actions.map((action, i) => (
        // Liquid Glass disc on iOS 26+, the filled disc elsewhere.
        <GlassSurface key={i} interactive fallbackColor={colors.surfaceRaised} style={styles.disc}>
          {action}
        </GlassSurface>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  wordmark: {
    fontFamily: TYPE_RAMP.screenTitle.fontFamily,
    fontSize: TYPE_RAMP.screenTitle.fontSize,
    lineHeight: TYPE_RAMP.screenTitle.lineHeight,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
    flexShrink: 1,
  },
  stat: {
    fontFamily: 'Geist Sans 400',
    fontSize: 14,
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
  disc: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
