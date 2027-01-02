/** Every performance as a small tile under its month, by the venue's clock. */

import React from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { formatClockTime, formatPerformanceDay, groupByMonth } from '@showbook/shared';
import { localToday } from '@/lib/discover/upcoming';
import { Check } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export interface PerformanceChoice {
  id: string;
  localDate: string;
  localTime: string | null;
  room: string | null;
}

export function PerformanceTiles({
  choices,
  chosenId,
  disabled = false,
  onPick,
}: {
  choices: readonly PerformanceChoice[];
  chosenId?: string | null;
  disabled?: boolean;
  onPick: (id: string) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { fontScale } = useWindowDimensions();
  const severalRooms = new Set(choices.map((c) => c.room)).size > 1;
  const thisYear = localToday().slice(0, 4);
  const ink = (selected: boolean): string => (selected ? colors.accentText : colors.ink);
  return (
    <>
      {groupByMonth(choices, thisYear).map((month) => (
        <View key={month.key} style={styles.month}>
          <Text style={[styles.monthName, { color: colors.ink }]} accessibilityRole="header">
            {month.label}
          </Text>
          <View style={styles.grid}>
            {month.performances.map((c) => {
              const selected = c.id === chosenId;
              const room = severalRooms ? c.room : null;
              const time = formatClockTime(c.localTime) || 'No time yet';
              return (
                <Pressable
                  key={c.id}
                  onPress={() => onPick(c.id)}
                  disabled={disabled}
                  accessibilityRole="radio"
                  accessibilityLabel={[formatPerformanceDay(c.localDate, thisYear), time, room].filter(Boolean).join(', ')}
                  aria-checked={selected}
                  testID={`performance-${c.localDate}-${c.localTime ?? 'day'}`}
                  style={({ pressed }) => [
                    styles.tile,
                    { width: fontScale > 1.3 ? '48.5%' : '31%' },
                    {
                      backgroundColor: selected ? colors.accent : colors.surfaceRaised,
                      // In the dark the fill is almost the sheet's own.
                      borderColor: selected ? colors.accent : colors.ruleStrong,
                    },
                    (pressed || disabled) && { opacity: 0.7 },
                  ]}
                >
                  <View style={styles.dayLine}>
                    <Text style={[styles.day, { color: ink(selected) }]}>{c.day}</Text>
                    {selected ? <Check size={16} color={ink(selected)} strokeWidth={2.5} /> : null}
                  </View>
                  <Text style={[styles.time, { color: ink(selected) }]}>{time}</Text>
                  {room ? <Text style={[styles.room, { color: ink(selected) }]}>{room}</Text> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  month: {
    gap: 8,
  },
  monthName: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tile: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderRadius: RADII.md,
  },
  dayLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  day: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
    flexShrink: 1,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  time: {
    fontFamily: 'Figtree 400',
    fontSize: 16,
    lineHeight: 21,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  room: {
    ...TYPE_RAMP.bodySmall,
    textAlign: 'center',
  },
});
