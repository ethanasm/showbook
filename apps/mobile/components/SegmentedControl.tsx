/**
 * SegmentedControl — three-up (or n-up) toggle pill matching the design's
 * mobile segmented-control pattern (Light / Dark / System on Me; Timeline /
 * Month / Stats on Shows in M2; etc.).
 *
 * Datebook `.seg`: a `surfaceRaised` pill track (4pt inset) holding 36pt
 * pill segments, so the whole control is a 44pt touch target. The active
 * segment is an `ink` pill with `bg` text; inactive labels are `muted`.
 *
 * Labels never wrap. Text scaling stops at 1.5x inside the control, and a
 * label that still doesn't fit shrinks (iOS) or ends in an ellipsis (Android).
 */

import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';

export interface SegmentedControlOption<V extends string> {
  value: V;
  label: string;
}

export interface SegmentedControlProps<V extends string> {
  options: SegmentedControlOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /**
   * `equal` (default) splits the track evenly, for a control that fills its
   * column. Use `content` where the control is only as wide as its labels (a
   * settings row): equal shares of that width are too narrow for the longest.
   */
  segments?: 'equal' | 'content';
  testID?: string;
}

export function SegmentedControl<V extends string>({
  options,
  value,
  onChange,
  segments = 'equal',
  testID,
}: SegmentedControlProps<V>): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      testID={testID}
      style={[styles.track, { backgroundColor: colors.surfaceRaised }]}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => {
              if (!active) void hapticSelection();
              onChange(opt.value);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={opt.label}
            // 36pt segment + 4pt slop each side (into the track padding) = 44pt.
            hitSlop={SEGMENT_HIT_SLOP}
            style={[
              styles.segment,
              segments === 'content' ? styles.segmentContent : styles.segmentEqual,
              active && {
                backgroundColor: colors.ink,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              // Android's version rounds down even when the label already fits.
              adjustsFontSizeToFit={Platform.OS === 'ios'}
              maxFontSizeMultiplier={MAX_LABEL_SCALE}
              style={{
                color: active ? colors.bg : colors.muted,
                fontFamily: 'Figtree 600',
                fontSize: TYPE_RAMP.bodySmall.fontSize,
              }}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Largest text scale at which Density, the widest, still fits a 320pt-wide phone. */
const MAX_LABEL_SCALE = 1.5;

const SEGMENT_HIT_SLOP = { top: 4, bottom: 4 } as const;

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    maxWidth: '100%',
    borderRadius: RADII.pill,
    padding: 4,
    gap: 2,
  },
  segment: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentEqual: { flex: 1 },
  segmentContent: { flexShrink: 1 },
});
