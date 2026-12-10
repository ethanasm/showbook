/**
 * Under the Add form's date: where the show will land ("in 60 days →
 * Upcoming", "3 years ago → Logbook") and, for an upcoming date, the
 * one open question, Got tickets? (Yes / Not yet, default Yes).
 * Mirrors the web Add page; Edit doesn't render it.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FormField } from '../FormField';
import { SegmentedControl } from '../SegmentedControl';
import { useTheme } from '@/lib/theme';
import type { DateStatus } from '@/lib/addShow';

const TICKET_OPTIONS = [
  { value: 'yes' as const, label: 'Yes' },
  { value: 'no' as const, label: 'Not yet' },
];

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
        style={[styles.status, { color: status.timing ? colors.ink : colors.faint }]}
      >
        {status.line}
      </Text>
      {status.timing === 'upcoming' ? (
        <FormField label="Got tickets?">
          <SegmentedControl
            options={TICKET_OPTIONS}
            value={hasTickets ? 'yes' : 'no'}
            onChange={(v) => onChangeTickets(v === 'yes')}
            testID="add-tickets"
          />
          <Text style={[styles.sub, { color: colors.faint }]}>
            {hasTickets ? 'Saves as ticketed.' : 'Saves as watching. Mark it ticketed later.'}
          </Text>
        </FormField>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12, marginTop: -6 },
  status: { fontFamily: 'Geist Sans 500', fontSize: 13 },
  sub: { fontFamily: 'Geist Sans', fontSize: 12, marginTop: 6 },
});
