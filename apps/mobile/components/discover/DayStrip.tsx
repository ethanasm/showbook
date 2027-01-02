/**
 * DayStrip: "All dates", the next days with something on, and a calendar for
 * any other day. Picking one leaves only that day's shows in the feed.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { stripDayWords } from '@showbook/shared';
import { Calendar } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';

export function DayStrip({
  today,
  days,
  selected,
  onPick,
  onOpenCalendar,
  spread,
}: {
  today: string;
  days: readonly string[];
  /** Null for all dates. */
  selected: string | null;
  onPick: (day: string | null) => void;
  onOpenCalendar: () => void;
  /** On a phone the days share the whole width. */
  spread: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const chip = (isSelected: boolean) =>
    ({ pressed }: { pressed: boolean }) => [
      styles.day,
      spread ? styles.spread : styles.fixed,
      {
        backgroundColor: isSelected
          ? colors.accent
          : pressed
            ? colors.surfaceHover
            : colors.surfaceRaised,
      },
    ];
  const ink = (isSelected: boolean) => ({ color: isSelected ? colors.accentText : colors.ink });
  const pick = (day: string | null): void => {
    void hapticSelection();
    onPick(day);
  };
  return (
    <View
      style={styles.strip}
      accessibilityRole="toolbar"
      accessibilityLabel="Filter by date"
      testID="discover-day-strip"
    >
      <Pressable
        onPress={() => pick(null)}
        accessibilityRole="button"
        accessibilityLabel="All dates"
        accessibilityState={{ selected: selected === null }}
        testID="discover-day-all"
        style={chip(selected === null)}
      >
        <Text style={[styles.top, styles.all, ink(selected === null)]} maxFontSizeMultiplier={1.3}>
          All dates
        </Text>
      </Pressable>
      {days.map((day) => {
        const isSelected = selected === day;
        const { top, num, label } = stripDayWords(day, today);
        return (
          <Pressable
            key={day}
            onPress={() => pick(day)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: isSelected }}
            testID={`discover-day-${day}`}
            style={chip(isSelected)}
          >
            <Text style={[styles.top, ink(isSelected)]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {top}
            </Text>
            <Text style={[styles.num, ink(isSelected)]} maxFontSizeMultiplier={1.3}>
              {num}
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
        style={chip(false)}
      >
        <Calendar size={20} color={colors.ink} strokeWidth={2} />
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
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: RADII.md,
  },
  spread: {
    flex: 1,
    minWidth: 0,
  },
  fixed: {
    width: 66,
  },
  top: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
    lineHeight: 17,
  },
  all: {
    textAlign: 'center',
  },
  num: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
});
