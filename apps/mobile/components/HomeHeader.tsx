/**
 * The top of Home: the Showbook ticket and name, and the search and account
 * buttons, each in a 44pt disc.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { BrandMark } from './BrandMark';
import { GlassSurface } from './GlassSurface';

export interface HomeHeaderProps {
  /** Each is centred in a filled 44pt disc. */
  actions?: React.ReactNode[];
}

export function HomeHeader({
  actions = [],
}: HomeHeaderProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  return (
    <View style={styles.row}>
      <View style={styles.titleBlock}>
        <View style={styles.brandGroup}>
          <BrandMark size={30} />
          <Text
            accessibilityRole="header"
            style={[styles.wordmark, { color: colors.ink }]}
            numberOfLines={1}
            // It is a logo: larger still and it no longer fits beside the buttons.
            maxFontSizeMultiplier={1.15}
          >
            showbook
          </Text>
        </View>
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
  disc: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
