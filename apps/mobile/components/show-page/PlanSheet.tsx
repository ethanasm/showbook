/**
 * Doors, the end, the entrance and notes for the door. An empty field clears
 * it. Saved through the outbox, so it also works in the queue with no signal.
 * A save that the server turned down later (something else changed the same
 * field) is put back in the form, next to the newer value.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  catchUpPlan,
  changedElsewhere,
  formatClockTime,
  InputMaxLength,
  newerFields,
  PLAN_CATCH_UP,
  PLAN_MOVED,
  PLAN_UNSAVED,
  planProblem,
  planValues,
  readClockTime,
  withPlan,
  unsavedPlan,
  type PlanField,
  type PlanInput,
  type PlanValues,
} from '@showbook/shared';

import { Sheet } from '../Sheet';
import { SheetField } from '../SheetField';
import { Button } from '../design-system';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { queuedMessage, saveOrQueue, wasRefused } from '@/lib/mutations';
import { useOfflineSync } from '@/lib/network';
import { getCacheOutbox, invalidateAllShowsLists, savedCopy } from '@/lib/cache';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import type { ShowEvening } from './EveningCard';

const NOT_A_TIME = 'Write a time like 6:30 PM.';

type Draft = Record<PlanField, string>;

function draftOf(plan: PlanValues): Draft {
  return {
    doors: formatClockTime(plan.doors),
    start: formatClockTime(plan.start),
    ends: formatClockTime(plan.ends),
    entrance: plan.entrance ?? '',
    entryNotes: plan.entryNotes ?? '',
  };
}

export function PlanSheet({ open, onClose, show }: { open: boolean; onClose: () => void; show: ShowEvening }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const { entries, discard } = useOfflineSync();
  const [draft, setDraft] = React.useState(() => draftOf(planValues(show)));
  // What each field showed before it was edited, so a save changes only what was.
  const [was, setWas] = React.useState(() => planValues(show));
  const [changed, setChanged] = React.useState<Partial<PlanValues>>({});
  // Earlier saves that were turned down. This form holds them until it saves.
  const [unsaved, setUnsaved] = React.useState<string[]>([]);
  const [moved, setMoved] = React.useState(false);
  const [checked, setChecked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  // Only when it opens: a refetch must not undo what is being typed.
  const latest = React.useRef({ show, entries });
  latest.current = { show, entries };
  const forDate = React.useRef(show.date);
  React.useEffect(() => {
    if (!open) return;
    const now = latest.current;
    const refused = now.entries.filter(
      (w) => w.refused && w.mutation === 'shows.setPlan' && (w.payload as { showId?: string } | null)?.showId === now.show.id,
    );
    const form = unsavedPlan(refused.map((w) => w.payload as PlanInput), planValues(now.show), now.show.date);
    setDraft(draftOf(form.draft));
    setWas(form.was);
    setChanged(form.changed);
    setMoved(form.moved);
    setUnsaved(refused.map((w) => w.id));
    forDate.current = now.show.date;
    setChecked(false);
    setSaving(false);
    setFailed(null);
  }, [open]);

  // A listing's start wins over ours, also over one typed before it was listed.
  const ownStart = !show.listing;
  const read = (field: 'doors' | 'start' | 'ends') =>
    draft[field].trim() ? (readClockTime(draft[field], { late: field === 'ends' }) ?? undefined) : null;
  const doors = read('doors');
  const start = ownStart ? read('start') : (show.clock?.start ?? null);
  const ends = read('ends');
  const problem = planProblem({ start, doors });

  const values: PlanValues = {
    doors: doors ?? null,
    start: start ?? null,
    ends: ends ?? null,
    entrance: draft.entrance.trim() || null,
    entryNotes: draft.entryNotes.trim() || null,
  };
  const newer = newerFields(changed, values, moved);

  const field = (name: PlanField) => ({
    value: draft[name],
    // A refused save reads the fields again.
    editable: !saving,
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
      was,
      ...(ownStart ? { start } : {}),
      doors,
      ends,
      entrance: values.entrance,
      entryNotes: values.entryNotes,
    };
    const detailKey = [['shows', 'detail'], { input: { showId: show.id }, type: 'query' }];
    const saved = savedCopy<ShowEvening>(queryClient, detailKey);
    try {
      const outcome = await saveOrQueue({
        mutation: 'shows.setPlan',
        input: { showId: show.id, ...plan },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setPlan.mutate(input),
        optimistic: {
          snapshot: saved.snapshot,
          apply: () => {
            void queryClient.cancelQueries({ queryKey: detailKey });
            saved.change((prev) => (prev ? withPlan(prev, plan) : prev));
          },
          rollback: saved.rollback,
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId: show.id });
        },
      });
      for (const id of unsaved) void discard(id);
      showToast({ kind: 'success', text: outcome.status === 'queued' ? queuedMessage(outcome) : 'Saved' });
      onClose();
    } catch (err) {
      // Changed elsewhere. Without reading it again the same save is refused for ever.
      const now = wasRefused(err) ? await utils.shows.detail.fetch({ showId: show.id }, { staleTime: 0 }).catch(() => null) : null;
      if (now) {
        const form = catchUpPlan({ draft: values, was }, planValues(now));
        setDraft(draftOf(form.draft));
        setWas(form.was);
        setChanged(form.changed);
        if (now.date !== forDate.current) setMoved(true);
        forDate.current = now.date;
      }
      // A conflict's own message sends people to this form.
      const conflict = (err as { data?: { code?: string } | null }).data?.code === 'CONFLICT';
      setFailed(toUserMessage(conflict ? null : err, "Couldn't save. What you typed is still here, so try again."));
      setSaving(false);
    }
  };

  const notices = (...names: PlanField[]) =>
    newer
      .filter((name) => names.includes(name))
      .map((name) => {
        const value = changed[name] ?? null;
        const text = changedElsewhere(name, value);
        return (
          <View key={name} testID={`plan-newer-${name}`} style={[styles.newer, { backgroundColor: colors.accentFaded }]}>
            <Text style={[styles.hint, styles.newerText, { color: colors.ink }]}>{text}</Text>
            <Pressable
              onPress={() => {
                setDraft((prev) => ({ ...prev, [name]: draftOf({ ...values, [name]: value })[name] }));
                setFailed(null);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Use it. ${text}`}
              style={({ pressed }) => [styles.use, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={[styles.useText, { color: colors.accentStrong }]}>Use it</Text>
            </Pressable>
          </View>
        );
      });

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
      {moved || newer.length > 0 || unsaved.length > 0 ? (
        <Text accessibilityRole="alert" style={[styles.hint, { color: colors.danger }]}>
          {moved ? PLAN_MOVED : newer.length > 0 ? PLAN_CATCH_UP : PLAN_UNSAVED}
        </Text>
      ) : null}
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
      {notices('doors', ...(ownStart ? (['start'] as const) : []), 'ends')}
      <SheetField label="Entrance" placeholder="North gate" maxLength={InputMaxLength.entrance} {...field('entrance')} />
      {notices('entrance')}
      <SheetField
        label="Entry notes"
        placeholder="Clear bags only"
        maxLength={InputMaxLength.entryNotes}
        multiline
        {...field('entryNotes')}
      />
      {notices('entryNotes')}
      {failed && !moved && newer.length === 0 ? (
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
  newer: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: -4, paddingLeft: 12, paddingRight: 6, borderRadius: RADII.sm },
  newerText: { flex: 1, minWidth: 0, paddingVertical: 8 },
  use: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 8 },
  useText: { ...TYPE_RAMP.bodySmall, fontFamily: 'Figtree 700' },
  end: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
});
