/**
 * Bottom sheet that captures seat / cost / ticket count and transitions
 * a show from `watching` → `ticketed`. Every field is optional — the
 * Confirm button only flips the state, and seat/price/ticketCount are
 * applied when present.
 *
 * Mutations route through `runOptimisticMutation` + the SQLite outbox so
 * a network failure leaves a retryable `shows.updateState` row in
 * `pending_writes` instead of vanishing with a toast.
 */

import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import { Sheet } from './Sheet';
import { Button } from './design-system';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox, invalidateShowsList } from '@/lib/cache';

export interface MarkTicketedSheetProps {
  open: boolean;
  onClose: () => void;
  showId: string;
  initialSeat?: string | null;
  initialPrice?: string | null;
  initialTicketCount?: number | null;
}

export function MarkTicketedSheet({
  open,
  onClose,
  showId,
  initialSeat,
  initialPrice,
  initialTicketCount,
}: MarkTicketedSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  const [seat, setSeat] = React.useState(initialSeat ?? '');
  const [price, setPrice] = React.useState(initialPrice ?? '');
  const [ticketCount, setTicketCount] = React.useState(
    initialTicketCount ? String(initialTicketCount) : '1',
  );
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setSeat(initialSeat ?? '');
      setPrice(initialPrice ?? '');
      setTicketCount(initialTicketCount ? String(initialTicketCount) : '1');
      setSubmitting(false);
    }
  }, [open, initialSeat, initialPrice, initialTicketCount]);

  const canSubmit = !submitting;

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    setSubmitting(true);
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    const trimmedSeat = seat.trim();
    const trimmedPrice = price.trim();
    const parsedTickets = Number.parseInt(ticketCount, 10);
    const ticketCountValue =
      Number.isFinite(parsedTickets) && parsedTickets > 0 ? parsedTickets : 1;

    const payload: {
      showId: string;
      newState: 'ticketed';
      seat?: string;
      pricePaid?: string;
      ticketCount: number;
    } = {
      showId,
      newState: 'ticketed' as const,
      ticketCount: ticketCountValue,
    };
    if (trimmedSeat.length > 0) payload.seat = trimmedSeat;
    if (trimmedPrice.length > 0) payload.pricePaid = trimmedPrice;

    try {
      await runOptimisticMutation({
        mutation: 'shows.updateState',
        input: payload,
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.updateState.mutate(input),
        optimistic: {
          snapshot: () => queryClient.getQueryData(detailKey),
          apply: () => {
            queryClient.setQueryData(detailKey, (prev: unknown) => {
              if (!prev || typeof prev !== 'object') return prev;
              return {
                ...prev,
                state: 'ticketed',
                seat: trimmedSeat.length > 0 ? trimmedSeat : (prev as { seat?: string | null }).seat ?? null,
                pricePaid: trimmedPrice.length > 0 ? trimmedPrice : (prev as { pricePaid?: string | null }).pricePaid ?? null,
                ticketCount: ticketCountValue,
              };
            });
          },
          rollback: (snap) => queryClient.setQueryData(detailKey, snap),
        },
        reconcile: () => {
          void utils.shows.list.invalidate();
          invalidateShowsList(queryClient);
          void utils.shows.detail.invalidate({ showId });
        },
      });
      showToast({ kind: 'success', text: 'Marked as ticketed' });
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed';
      showToast({ kind: 'error', text: message });
      setSubmitting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={MARK_TICKETED_BODY_ESTIMATE}
      bodyStyle={styles.body}
      bodyTestID="mark-ticketed-body"
      bodyKeyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.title, { color: colors.ink }]}>I have tickets</Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        We&apos;ll move this show to &quot;ticketed&quot;. All fields are optional.
      </Text>

      <Field
        label="Seat"
        value={seat}
        onChangeText={setSeat}
        placeholder="e.g. GA, Orchestra Row G Seat 12"
        autoFocus
        testID="mark-ticketed-seat-input"
      />
      <Field
        label="Total cost"
        value={price}
        onChangeText={setPrice}
        placeholder="e.g. 85.00"
        keyboardType="decimal-pad"
        testID="mark-ticketed-price-input"
      />
      <Field
        label="Tickets"
        value={ticketCount}
        onChangeText={setTicketCount}
        placeholder="1"
        keyboardType="number-pad"
        testID="mark-ticketed-count-input"
      />

      <View style={styles.actionsRow}>
        <Button
          label="Cancel"
          onPress={onClose}
          variant="ghost"
          size="md"
        />
        <Button
          label={submitting ? 'Saving…' : 'Confirm'}
          onPress={() => void submit()}
          disabled={!canSubmit}
          loading={submitting}
          variant="primary"
          size="md"
          testID="mark-ticketed-confirm"
        />
      </View>
    </Sheet>
  );
}

/**
 * First-frame body height at the default text size, before the sheet
 * measures it: 4 top + title 28 + hint 24 + three 74pt fields + 50 of
 * actions + five 12pt gaps + 16 bottom.
 */
const MARK_TICKETED_BODY_ESTIMATE = 404;

function Field({
  label,
  testID,
  ...rest
}: {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  keyboardType?: 'default' | 'decimal-pad' | 'number-pad';
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.ink }]}>{label}</Text>
      <TextInput
        {...rest}
        testID={testID}
        placeholderTextColor={colors.faint}
        style={[
          styles.input,
          {
            color: colors.ink,
            backgroundColor: colors.surfaceRaised,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
    gap: 12,
  },
  title: {
    ...TYPE_RAMP.sectionTitle,
    fontFamily: 'Figtree 800',
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
  },
  hint: {
    ...TYPE_RAMP.bodySmall,
    marginBottom: 4,
  },
  field: {
    gap: 6,
  },
  label: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  input: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.body.fontSize,
    minHeight: 48,
    borderRadius: RADII.sm,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 6,
  },
});
