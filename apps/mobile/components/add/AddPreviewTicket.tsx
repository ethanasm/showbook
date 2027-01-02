/**
 * The show as it will be saved, on the Datebook ticket (accent fill in both
 * themes): what and where above the perforation, when below it.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check, Eye, TicketCheck } from '@/lib/icons';

import { Ticket, useTicketInk } from '../design-system/Ticket';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import type { AddPreview } from '@/lib/addShow';

const STATUS_ICON = { watching: Eye, ticketed: TicketCheck, went: Check } as const;

export function AddPreviewTicket({ preview }: { preview: AddPreview }): React.JSX.Element {
  const ink = useTicketInk();
  const { colors } = useTheme().tokens;
  const StatusIcon = STATUS_ICON[preview.status];
  return (
    <Ticket
      testID="add-preview-ticket"
      body={
        <View style={styles.body}>
          <View style={styles.head}>
            <View style={[styles.status, { backgroundColor: ink }]}>
              <StatusIcon size={14} color={colors.accent} strokeWidth={2.2} />
              <Text style={[styles.statusText, { color: colors.accent }]}>{preview.statusLabel}</Text>
            </View>
            <Text style={[styles.kind, { color: ink }]}>{preview.kind.toUpperCase()}</Text>
          </View>
          <Text style={[styles.title, { color: ink }]} numberOfLines={3}>
            {preview.title}
          </Text>
          <Text style={[styles.venue, { color: ink }]} numberOfLines={2}>
            {preview.venueLine}
          </Text>
          {preview.seatLine ? (
            <Text style={[styles.venue, { color: ink }]} numberOfLines={1}>
              Seat {preview.seatLine}
            </Text>
          ) : null}
        </View>
      }
      stub={
        <View style={styles.stub}>
          <View>
            <Text style={[styles.when, { color: ink }]}>{preview.dateLine}</Text>
            {preview.dateHint ? (
              <Text style={[styles.hint, { color: ink }]}>{preview.dateHint}</Text>
            ) : null}
          </View>
          {preview.timeLine ? (
            <Text style={[styles.when, { color: ink }]}>{preview.timeLine}</Text>
          ) : null}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: 4 },
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
  },
  statusText: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.bodySmall.fontSize },
  kind: { fontFamily: 'Figtree 700', fontSize: 12, letterSpacing: 1.2 },
  title: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.03,
    marginTop: 8,
  },
  venue: { fontFamily: 'Figtree 600', fontSize: TYPE_RAMP.body.fontSize },
  stub: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 4,
    paddingRight: 8,
  },
  when: { fontFamily: 'Figtree 800', fontSize: TYPE_RAMP.body.fontSize },
  hint: { fontFamily: 'Figtree 500', fontSize: TYPE_RAMP.bodySmall.fontSize },
});
