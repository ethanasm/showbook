/**
 * SegmentedControl — three-up (or n-up) toggle pill matching the design's
 * mobile segmented-control pattern (Light / Dark / System on Me; Timeline /
 * Month / Stats on Shows in M2; etc.).
 *
 * Datebook `.seg`: a `surfaceRaised` pill track (4pt inset) holding 36pt
 * pill segments, so the whole control is a 44pt touch target. The active
 * segment is an `ink` pill with `bg` text; inactive labels are `muted`.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
  testID?: string;
}

export function SegmentedControl<V extends string>({
  options,
  value,
  onChange,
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
              active && {
                backgroundColor: colors.ink,
              },
            ]}
          >
            <Text
              style={{
                color: active ? colors.bg : colors.muted,
                fontFamily: 'Geist Sans 600',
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

const SEGMENT_HIT_SLOP = { top: 4, bottom: 4 } as const;

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    borderRadius: RADII.pill,
    padding: 4,
    gap: 2,
  },
  segment: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
