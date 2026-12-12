/**
 * Under the Add form's date: where the show will land ("in 60 days →
 * Upcoming", "3 years ago → Logbook") and, for an upcoming date, the
 * one open question, Got tickets? (Yes / Not yet, default Yes).
 * Mirrors the web Add page; Edit doesn't render it.
 *
 * Datebook: the answers are two filled option cards, each saying what
 * it saves as; the picked one carries a 2pt ink ring.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField } from '../FormField';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import type { DateStatus } from '@/lib/addShow';

const TICKET_OPTIONS = [
  { value: true, label: 'Yes', sub: 'Saves as ticketed' },
  { value: false, label: 'Not yet', sub: 'Saves as watching' },
] as const;

export interface AddTimingSectionProps {
  status: DateStatus;
  hasTickets: boolean;
  onChangeTickets: (next: boolean) => void;
}

export function AddTimingSection({
  status,
  hasTickets,
  onChangeTickets,
}: AddTimingSectionProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={styles.wrap}>
      <Text
        testID="add-timing-status"
        style={[styles.status, { color: status.timing ? colors.ink : colors.muted }]}
      >
        {status.line}
      </Text>
      {status.timing === 'upcoming' ? (
        <FormField label="Got tickets?">
          <View style={styles.options} accessibilityRole="radiogroup" testID="add-tickets">
            {TICKET_OPTIONS.map((opt) => {
              const on = hasTickets === opt.value;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => {
                    if (!on) void hapticSelection();
                    onChangeTickets(opt.value);
                  }}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityLabel={opt.label}
                  accessibilityHint={opt.sub}
                  style={({ pressed }) => [
                    styles.option,
                    {
                      backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised,
                      borderColor: on ? colors.ink : 'transparent',
                    },
                  ]}
                >
                  <Text style={[styles.optionLabel, { color: colors.ink }]}>{opt.label}</Text>
                  <Text style={[styles.optionSub, { color: colors.muted }]}>{opt.sub}</Text>
                </Pressable>
              );
            })}
          </View>
        </FormField>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12, marginTop: -6 },
  status: { fontFamily: 'Geist Sans 500', fontSize: TYPE_RAMP.bodySmall.fontSize },
  options: { flexDirection: 'row', gap: 8 },
  option: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADII.sm,
    borderWidth: 2,
  },
  optionLabel: { fontFamily: 'Geist Sans 700', fontSize: TYPE_RAMP.body.fontSize },
  optionSub: { fontFamily: 'Geist Sans 400', fontSize: 12 },
});
