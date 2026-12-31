/**
 * Bottom sheet that captures seat / cost / ticket count and transitions
 * a show from `watching` → `ticketed`. Every field is optional — the
 * Confirm button only flips the state, and seat/price/ticketCount are
 * applied when present.
 *
 * Mutations route through `saveOrQueue` + the SQLite outbox so
 * a network failure leaves a retryable `shows.updateState` row in
 * `pending_writes` instead of vanishing with a toast.
 */

import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { TICKET_COUNT_MAX } from '@showbook/shared';

import { Sheet } from './Sheet';
import { Button } from './design-system';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { cleanPriceInput, parsePrice, priceError } from '@/lib/price';
import { getCacheOutbox, invalidateAllShowsLists } from '@/lib/cache';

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
  const [priceProblem, setPriceProblem] = React.useState<string>();
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setSeat(initialSeat ?? '');
      setPrice(initialPrice ?? '');
      setTicketCount(initialTicketCount ? String(initialTicketCount) : '1');
      setPriceProblem(undefined);
      setSubmitting(false);
    }
  }, [open, initialSeat, initialPrice, initialTicketCount]);

  const canSubmit = !submitting;

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    const problem = priceError(price);
    if (problem) {
      setPriceProblem(problem);
      return;
    }
    setSubmitting(true);
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    const trimmedSeat = seat.trim();
    const pricePaid = parsePrice(price);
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
    if (pricePaid) payload.pricePaid = pricePaid;

    try {
      const outcome = await saveOrQueue({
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
                pricePaid: pricePaid ?? (prev as { pricePaid?: string | null }).pricePaid ?? null,
                ticketCount: ticketCountValue,
              };
            });
          },
          rollback: (snap) => queryClient.setQueryData(detailKey, snap),
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId });
        },
      });
      showToast({
        kind: 'success',
        text:
          outcome.status === 'queued'
            ? `Marked as Have tickets. ${queuedMessage(outcome)}`
            : 'Marked as Have tickets',
      });
      onClose();
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, "Couldn't save your tickets") });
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
        This marks the show as Have tickets. All fields are optional.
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
        onChangeText={(next) => {
          setPrice(cleanPriceInput(next));
          setPriceProblem(undefined);
        }}
        error={priceProblem}
        placeholder="e.g. 85.00"
        keyboardType="decimal-pad"
        testID="mark-ticketed-price-input"
      />
      <Field
        label="Tickets"
        value={ticketCount}
        onChangeText={setTicketCount}
        maxLength={String(TICKET_COUNT_MAX).length}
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
  error,
  testID,
  ...rest
}: {
  label: string;
  error?: string;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  keyboardType?: 'default' | 'decimal-pad' | 'number-pad';
  maxLength?: number;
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
      {error ? <Text style={[styles.label, { color: colors.danger }]}>{error}</Text> : null}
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
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  input: {
    fontFamily: 'Figtree 500',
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
