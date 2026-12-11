/**
 * DateTile — the Datebook month-over-day tile, tinted for the show's kind.
 *
 * Mirrors the web `<DateTile date kind size tbd>`: `date` is an ISO calendar
 * date; `tbd` (or a missing / unreadable date) renders "TBD" over "?".
 * `md` is 60pt square (radius `md`), `sm` is 44pt (radius `sm`). Colours are
 * `kindTint(kind)` behind `kindInk(kind)` text, so it reads in both themes.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { dateTileParts } from '@/lib/date-tile';

export interface DateTileProps {
  date: string | null | undefined;
  kind: Kind;
  size?: 'md' | 'sm';
  tbd?: boolean;
  testID?: string;
}

const TILE = { md: 60, sm: 44 } as const;

export function DateTile({
  date,
  kind,
  size = 'md',
  tbd = false,
  testID,
}: DateTileProps): React.JSX.Element {
  const { tokens } = useTheme();
  const parts = dateTileParts(date, tbd);
  const ink = tokens.kindInk(kind);
  const sm = size === 'sm';
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={parts.accessibilityLabel}
      style={[
        styles.tile,
        {
          width: TILE[size],
          height: TILE[size],
          borderRadius: sm ? RADII.sm : RADII.md,
          backgroundColor: tokens.kindTint(kind),
        },
      ]}
    >
      <Text style={[styles.top, { color: ink }]} importantForAccessibility="no">
        {parts.top}
      </Text>
      <Text
        style={[sm ? styles.bottomSm : styles.bottom, { color: ink }]}
        importantForAccessibility="no"
      >
        {parts.bottom}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  top: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  bottom: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.headliner.fontSize,
    lineHeight: TYPE_RAMP.headliner.lineHeight,
  },
  bottomSm: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
});
