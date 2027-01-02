/** Attended, Missed or Sold. The last two keep the show and leave it out of every count. */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  ATTENDANCE_CHOICES,
  ATTENDANCE_LABELS,
  SHOW_STATE_LABELS,
  type Attendance,
  type AttendanceChoice,
} from '@showbook/shared';

import { Sheet } from '../Sheet';
import { getCacheOutbox, invalidateAllShowsLists, patchShowsLists, savedCopy } from '@/lib/cache';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { Check, Ticket } from '@/lib/icons';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

type Seen = { state: 'past' | 'ticketed' | 'watching'; attendance?: Attendance | null };

/** How a choice is kept on the show. */
export function withAttendance(choice: AttendanceChoice): { state: 'past'; attendance: Attendance | null } {
  return { state: 'past', attendance: choice === 'attended' ? null : choice };
}

export function AttendanceSheet({
  open,
  onClose,
  show,
}: {
  open: boolean;
  onClose: () => void;
  show: { id: string; attendance?: Attendance | null };
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) return;
    setSaving(false);
    setFailed(null);
  }, [open]);
  const now: AttendanceChoice = show.attendance ?? 'attended';

  const choose = async (attendance: AttendanceChoice): Promise<void> => {
    if (saving) return;
    if (attendance === now) return onClose();
    setSaving(true);
    setFailed(null);
    const detailKey = [['shows', 'detail'], { input: { showId: show.id }, type: 'query' }];
    const saved = savedCopy<Seen>(queryClient, detailKey);
    let restoreLists = (): void => undefined;
    try {
      const outcome = await saveOrQueue({
        mutation: 'shows.setAttendance',
        input: { showId: show.id, attendance },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setAttendance.mutate(input),
        optimistic: {
          snapshot: saved.snapshot,
          apply: () => {
            void queryClient.cancelQueries({ queryKey: detailKey });
            saved.change((prev) => (prev ? { ...prev, ...withAttendance(attendance) } : prev));
            restoreLists = patchShowsLists(queryClient, show.id, withAttendance(attendance));
          },
          rollback: (snap) => {
            saved.rollback(snap);
            restoreLists();
          },
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId: show.id });
          // What was seen where, and of whom, is counted from this.
          void utils.performers.invalidate();
          void utils.venues.invalidate();
          void utils.songs.invalidate();
        },
      });
      showToast({ kind: 'success', text: outcome.status === 'queued' ? queuedMessage(outcome) : 'Attendance updated' });
      onClose();
    } catch (err) {
      setFailed(toUserMessage(err, "Couldn't save. Try again."));
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} fit estimatedContentHeight={260} bodyStyle={styles.body} bodyTestID="attendance-sheet">
      <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
        Attendance
      </Text>
      <View accessibilityRole="radiogroup">
        {ATTENDANCE_CHOICES.map((choice) => {
          const Icon = choice === now ? Check : Ticket;
          return (
            <Pressable
              key={choice}
              accessibilityRole="radio"
              accessibilityState={{ checked: choice === now, disabled: saving }}
              aria-checked={choice === now}
              disabled={saving}
              onPress={() => void choose(choice)}
              testID={`attendance-${choice}`}
              style={({ pressed }) => [styles.row, { borderTopColor: colors.rule }, pressed && { backgroundColor: colors.surfaceHover }]}
            >
              <Icon size={20} color={choice === now ? colors.accentStrong : colors.muted} strokeWidth={2} />
              <Text style={[styles.label, { color: colors.ink }]}>
                {choice === 'attended' ? SHOW_STATE_LABELS.past : ATTENDANCE_LABELS[choice]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.hint, { color: colors.danger }]}>
          {failed}
        </Text>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 10 },
  title: { ...TYPE_RAMP.sectionTitle, fontFamily: 'Figtree 800', letterSpacing: -0.36 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingHorizontal: 4, borderTopWidth: 1, borderRadius: RADII.sm },
  label: { ...TYPE_RAMP.body, fontFamily: 'Figtree 700' },
  hint: { ...TYPE_RAMP.bodySmall },
});
