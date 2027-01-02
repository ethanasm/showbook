/** "Before leaving": check that the ticket opens before leaving home. */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { ENTRY_WORDS } from '@showbook/shared';

import { Button } from '../design-system';
import { Sheet } from '../Sheet';
import { ArrowUpRight } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';

export function EntrySheet({
  open,
  onClose,
  onOpenTickets,
}: {
  open: boolean;
  onClose: () => void;
  /** Left out when there is no link to the ticket. */
  onOpenTickets?: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { online } = useNetwork();
  return (
    <Sheet open={open} onClose={onClose} fit estimatedContentHeight={200} bodyStyle={styles.body} bodyTestID="entry-sheet">
      <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
        {ENTRY_WORDS.title}
      </Text>
      <Text style={[styles.text, { color: colors.ink }]}>{ENTRY_WORDS.text}</Text>
      {onOpenTickets && online ? (
        <Button
          fullWidth
          label="Open tickets"
          leftIcon={<ArrowUpRight size={18} color={colors.accentText} strokeWidth={2} />}
          onPress={onOpenTickets}
          testID="entry-open-tickets"
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 14 },
  title: { ...TYPE_RAMP.sectionTitle, fontFamily: 'Figtree 800', letterSpacing: -0.36 },
  text: { ...TYPE_RAMP.body },
});
