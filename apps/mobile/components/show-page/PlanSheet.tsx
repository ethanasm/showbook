/**
 * Doors, the end, the entrance and notes for the door. An empty field clears
 * it. Saved through the outbox, so it also works in the queue with no signal.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { formatClockTime, InputMaxLength, planProblem, readClockTime, withPlan, type PlanInput } from '@showbook/shared';

import { Sheet } from '../Sheet';
import { SheetField } from '../SheetField';
import { Button } from '../design-system';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { getCacheOutbox, invalidateAllShowsLists, readAt } from '@/lib/cache';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import type { ShowEvening } from './EveningCard';

const NOT_A_TIME = 'Write a time like 6:30 PM.';

type Draft = { doors: string; start: string; ends: string; entrance: string; entryNotes: string };

function draftOf(show: ShowEvening): Draft {
  return {
    doors: formatClockTime(show.plan?.doors),
    start: formatClockTime(show.clock?.start),
    ends: formatClockTime(show.plan?.ends),
    entrance: show.plan?.entrance ?? '',
    entryNotes: show.plan?.entryNotes ?? '',
  };
}

export function PlanSheet({ open, onClose, show }: { open: boolean; onClose: () => void; show: ShowEvening }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const [draft, setDraft] = React.useState(() => draftOf(show));
  const [checked, setChecked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  // Only when it opens: a refetch must not undo what is being typed.
  const latest = React.useRef(show);
  latest.current = show;
  const forDate = React.useRef(show.date);
  React.useEffect(() => {
    if (!open) return;
    setDraft(draftOf(latest.current));
    forDate.current = latest.current.date;
    setChecked(false);
    setSaving(false);
    setFailed(null);
  }, [open]);

  // A listing's start wins over ours, so there is nothing to edit then.
  const ownStart = !show.listing;
  const read = (field: 'doors' | 'start' | 'ends') =>
    draft[field].trim() ? (readClockTime(draft[field], { late: field === 'ends' }) ?? undefined) : null;
  const doors = read('doors');
  const start = read('start');
  const ends = read('ends');
  const problem = planProblem({ start, doors });

  const field = (name: keyof Draft) => ({
    value: draft[name],
    onChangeText: (text: string) => setDraft((was) => ({ ...was, [name]: text })),
    testID: `plan-${name}`,
  });
  const time = (name: 'doors' | 'start' | 'ends', value: string | null | undefined) => ({
    ...field(name),
    // How it was read, so "11:00" is seen to be 11 PM before it is saved.
    hint: value && formatClockTime(value) !== draft[name].trim().toUpperCase() ? formatClockTime(value) : null,
    onBlur: () => {
      if (value) setDraft((was) => ({ ...was, [name]: formatClockTime(value) }));
    },
    error: checked && value === undefined ? NOT_A_TIME : null,
    maxLength: 10,
    autoCapitalize: 'characters' as const,
    autoCorrect: false,
  });

  const save = async (): Promise<void> => {
    setChecked(true);
    setFailed(null);
    if (saving || problem || doors === undefined || ends === undefined || (ownStart && start === undefined)) return;
    setSaving(true);
    const plan: PlanInput = {
      forDate: forDate.current,
      ...(ownStart ? { start } : {}),
      doors,
      ends,
      entrance: draft.entrance.trim() || null,
      entryNotes: draft.entryNotes.trim() || null,
    };
    const detailKey = [['shows', 'detail'], { input: { showId: show.id }, type: 'query' }];
    try {
      const outcome = await saveOrQueue({
        mutation: 'shows.setPlan',
        input: { showId: show.id, ...plan },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setPlan.mutate(input),
        optimistic: {
          snapshot: () => queryClient.getQueryData<ShowEvening>(detailKey),
          apply: () => {
            void queryClient.cancelQueries({ queryKey: detailKey });
            queryClient.setQueryData<ShowEvening>(detailKey, (prev) => (prev ? withPlan(prev, plan) : prev), readAt(queryClient, detailKey));
          },
          rollback: (snap) => queryClient.setQueryData(detailKey, snap, readAt(queryClient, detailKey)),
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId: show.id });
        },
      });
      showToast({ kind: 'success', text: outcome.status === 'queued' ? queuedMessage(outcome) : 'Saved' });
      onClose();
    } catch (err) {
      setFailed(toUserMessage(err, "Couldn't save. What you typed is still here, so try again."));
      setSaving(false);
    }
  };

  const zone = show.clock?.zone;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={480}
      bodyStyle={styles.body}
      bodyTestID="plan-form"
      bodyKeyboardShouldPersistTaps="handled"
    >
      <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
        Doors and entry
      </Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        {zone ? `Times are at the venue (${zone}).` : 'Times are at the venue.'}
      </Text>
      <View style={styles.times}>
        <SheetField label="Doors" placeholder="6:30 PM" {...time('doors', doors)} />
        {ownStart ? <SheetField label="Start" placeholder="7 PM" {...time('start', start)} /> : null}
        <SheetField label="Ends" placeholder="10 PM" {...time('ends', ends)} />
      </View>
      {problem ? (
        <Text accessibilityRole="alert" style={[styles.hint, { color: colors.danger }]}>
          {problem}
        </Text>
      ) : null}
      <SheetField label="Entrance" placeholder="North gate" maxLength={InputMaxLength.entrance} {...field('entrance')} />
      <SheetField
        label="Entry notes"
        placeholder="Clear bags only"
        maxLength={InputMaxLength.entryNotes}
        multiline
        {...field('entryNotes')}
      />
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.hint, { color: colors.danger }]}>
          {failed}
        </Text>
      ) : null}
      <View style={styles.end}>
        <Button label="Cancel" variant="ghost" onPress={onClose} />
        <Button label="Save" loading={saving} onPress={() => void save()} testID="plan-save" />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 12 },
  title: { ...TYPE_RAMP.sectionTitle, fontFamily: 'Figtree 800', letterSpacing: -0.36 },
  hint: { ...TYPE_RAMP.bodySmall },
  times: { flexDirection: 'row', gap: 10 },
  end: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
});
