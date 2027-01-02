/**
 * DayStrip — "Jump to a day" above the Discover feed: Today and the days
 * after it, then a calendar for any other day. A tap scrolls the feed to the first day section on or after
 * that day; a day with nothing on or after it is disabled. The day being
 * read wears the yellow fill.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Calendar } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import type { DayStripDay } from '@/lib/discover/day-sections';

export function DayStrip({
  days,
  selected,
  onPick,
  onOpenCalendar,
}: {
  days: DayStripDay[];
  selected: string | null;
  onPick: (iso: string) => void;
  onOpenCalendar: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      style={styles.strip}
      accessibilityRole="toolbar"
      accessibilityLabel="Jump to a day"
      testID="discover-day-strip"
    >
      {days.map((d) => {
        const isSelected = selected === d.iso;
        return (
          <Pressable
            key={d.iso}
            disabled={d.disabled}
            onPress={() => {
              void hapticSelection();
              onPick(d.iso);
            }}
            accessibilityRole="button"
            accessibilityLabel={d.accessibilityLabel}
            accessibilityState={{ selected: isSelected, disabled: d.disabled }}
            testID={`discover-day-${d.iso}`}
            style={({ pressed }) => [
              styles.day,
              { backgroundColor: isSelected ? colors.accent : colors.surface },
              pressed && !isSelected && { backgroundColor: colors.surfaceHover },
              d.disabled && styles.disabled,
            ]}
          >
            <Text
              style={[styles.top, { color: isSelected ? colors.accentText : colors.muted }]}
              numberOfLines={1}
            >
              {d.top}
            </Text>
            <Text style={[styles.num, { color: isSelected ? colors.accentText : colors.ink }]}>
              {d.day}
            </Text>
          </Pressable>
        );
      })}
      <Pressable
        onPress={() => {
          void hapticSelection();
          onOpenCalendar();
        }}
        accessibilityRole="button"
        accessibilityLabel="Pick a date"
        testID="discover-day-picker"
        style={({ pressed }) => [
          styles.day,
          { backgroundColor: pressed ? colors.surfaceHover : colors.surface },
        ]}
      >
        <Calendar size={20} color={colors.muted} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    gap: 6,
  },
  day: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: RADII.sm,
  },
  disabled: {
    opacity: 0.4,
  },
  top: {
    fontFamily: 'Figtree 600',
    fontSize: 12,
    lineHeight: 15,
  },
  num: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
});
