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
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { InputMaxLength, parseValidTicketCount, SHOW_STATE_ACTIONS, validateTicketCount } from '@showbook/shared';

import { Sheet } from './Sheet';
import { SheetField } from './SheetField';
import { Button } from './design-system';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { cleanPriceInput, parsePrice, priceError } from '@/lib/price';
import { TICKET_COUNT_INPUT_MAX } from '@/lib/showForm';
import { getCacheOutbox, invalidateAllShowsLists, savedCopy } from '@/lib/cache';

export interface MarkTicketedSheetProps {
  open: boolean;
  onClose: () => void;
  showId: string;
  /** The tickets are already on the show, and this corrects them. */
  held?: boolean;
  initialSeat?: string | null;
  initialPrice?: string | null;
  initialTicketCount?: number | null;
}

export function MarkTicketedSheet({
  open,
  onClose,
  showId,
  held = false,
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
  const [countProblem, setCountProblem] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setSeat(initialSeat ?? '');
      setPrice(initialPrice ?? '');
      setTicketCount(initialTicketCount ? String(initialTicketCount) : '1');
      setPriceProblem(undefined);
      setCountProblem(null);
      setSubmitting(false);
    }
  }, [open, initialSeat, initialPrice, initialTicketCount]);

  const canSubmit = !submitting;

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    const problem = priceError(price);
    const wrongCount = validateTicketCount(ticketCount);
    setPriceProblem(problem);
    setCountProblem(wrongCount);
    if (problem || wrongCount) return;
    setSubmitting(true);
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    const saved = savedCopy(queryClient, detailKey);
    const trimmedSeat = seat.trim();
    const pricePaid = parsePrice(price);
    const ticketCountValue = parseValidTicketCount(ticketCount);

    const payload: {
      showId: string;
      newState: 'ticketed';
      seat?: string | null;
      pricePaid?: string | null;
      ticketCount: number;
    } = {
      showId,
      newState: 'ticketed' as const,
      ticketCount: ticketCountValue,
    };
    // Emptying a field that had something in it clears it.
    if (trimmedSeat || initialSeat) payload.seat = trimmedSeat || null;
    if (pricePaid || initialPrice) payload.pricePaid = pricePaid || null;

    try {
      const outcome = await saveOrQueue({
        mutation: 'shows.updateState',
        input: payload,
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.updateState.mutate(input),
        optimistic: {
          snapshot: saved.snapshot,
          apply: () => {
            saved.change((prev) => {
              if (!prev || typeof prev !== 'object') return prev;
              return {
                ...prev,
                state: 'ticketed',
                ...(payload.seat === undefined ? {} : { seat: payload.seat }),
                ...(payload.pricePaid === undefined ? {} : { pricePaid: payload.pricePaid }),
                ticketCount: ticketCountValue,
              };
            });
          },
          rollback: saved.rollback,
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId });
        },
      });
      const done = held ? 'Ticket saved' : 'Marked as Have tickets';
      showToast({ kind: 'success', text: outcome.status === 'queued' ? `${done}. ${queuedMessage(outcome)}` : done });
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
      <Text style={[styles.title, { color: colors.ink }]}>{held ? 'Your ticket' : SHOW_STATE_ACTIONS.ticketed}</Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        {held ? 'Empty a field to clear it.' : 'This marks the show as Have tickets. All fields are optional.'}
      </Text>

      <SheetField
        label="Seat"
        value={seat}
        onChangeText={setSeat}
        placeholder="e.g. GA, Orchestra Row G Seat 12"
        maxLength={InputMaxLength.seat}
        autoFocus={!held}
        testID="mark-ticketed-seat-input"
      />
      <SheetField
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
      <SheetField
        label="Tickets"
        value={ticketCount}
        onChangeText={(next) => {
          setTicketCount(next);
          setCountProblem(null);
        }}
        error={countProblem}
        maxLength={TICKET_COUNT_INPUT_MAX}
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
          label={submitting ? 'Saving…' : held ? 'Save' : 'Confirm'}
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
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 6,
  },
});
