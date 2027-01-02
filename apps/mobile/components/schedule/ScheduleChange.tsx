/**
 * What changed about a show, and how long its refund stays open. Nothing when
 * there is nothing to say. Web twin: `apps/web/components/schedule/`.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowUpRight, Bell, CalendarDays, Check, ClockAlert, MapPin, Ticket } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { Card, CardButton, CardText, CardTitle, Note, PHONE_ONLY, TextAction, useOpenUrl } from './parts';
import { useScheduleSave, useShowSchedule, type ShowSchedule } from './useShowSchedule';

export function ScheduleChange({ showId }: { showId: string }): React.JSX.Element | null {
  const schedule = useShowSchedule(showId);
  if (!schedule || (!schedule.change && !schedule.refund)) return null;
  return (
    <View style={styles.stack}>
      {schedule.change ? <ChangeCard showId={showId} change={schedule.change} conflict={schedule.conflict} /> : null}
      {schedule.refund ? <RefundCard showId={showId} refund={schedule.refund} hasPhone={schedule.hasPhone} /> : null}
    </View>
  );
}

function useOpen() {
  const { showToast } = useFeedback();
  return useOpenUrl((text) => showToast({ kind: 'error', text }));
}

function Line({ label, value, first = false }: { label: string; value: string; first?: boolean }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View style={[styles.line, !first && { borderTopWidth: 1, borderTopColor: colors.ruleStrong, paddingTop: 14 }]}>
      <Text style={[styles.lineLabel, { color: colors.muted }]}>{label}</Text>
      <Text style={[styles.lineValue, { color: colors.ink }]}>{value}</Text>
    </View>
  );
}

function ChangeCard({
  showId,
  change,
  conflict,
}: {
  showId: string;
  change: NonNullable<ShowSchedule['change']>;
  conflict: ShowSchedule['conflict'];
}): React.JSX.Element {
  const router = useRouter();
  const open = useOpen();
  const acknowledge = trpc.schedule.acknowledge.useMutation(useScheduleSave(showId));
  return (
    <Card testID="schedule-change">
      <View style={styles.head}>
        <CardTitle>{change.title}</CardTitle>
        <CardText>{change.detail}</CardText>
      </View>
      <View style={styles.lines}>
        <Line label="Previously" value={change.previously} first />
        {change.now ? <Line label="Now" value={change.now} /> : null}
      </View>
      {change.directionsUrl ? (
        <TextAction icon={MapPin} label="Directions to the new venue" link onPress={() => open(change.directionsUrl!)} />
      ) : null}
      <CardText small>{change.checked}</CardText>
      {conflict ? (
        <>
          <Note icon={CalendarDays} title={conflict.title}>
            {conflict.detail}
          </Note>
          <TextAction label="Check other show" link onPress={() => router.push(`/show/${conflict.showId}`)} />
        </>
      ) : null}
      {change.kind !== 'cancelled' ? null : change.passRestored ? (
        <Note icon={Ticket} title="Free pass restored" ok>
          You can use it for one other performance. Sale and delivery reminders stopped.
        </Note>
      ) : (
        <CardText small>
          {change.passUsedSince ? 'Your free pass came back, and you have used it for another performance. ' : ''}
          Sale and delivery reminders stopped.
        </CardText>
      )}
      {change.canAcknowledge ? (
        <TextAction
          icon={Check}
          label="Got it"
          disabled={acknowledge.isPending}
          onPress={() => acknowledge.mutate({ showId, changeId: change.id })}
        />
      ) : null}
    </Card>
  );
}

function RefundCard({
  showId,
  refund,
  hasPhone,
}: {
  showId: string;
  refund: NonNullable<ShowSchedule['refund']>;
  hasPhone: boolean;
}): React.JSX.Element {
  const open = useOpen();
  const remind = trpc.schedule.setRefundReminder.useMutation(useScheduleSave(showId));
  return (
    <Card testID="refund-card">
      <CardTitle>Refund information</CardTitle>
      {refund.deadline ? (
        <Note icon={ClockAlert} title={refund.deadline}>
          {refund.detail}
        </Note>
      ) : (
        <CardText small>{refund.detail}</CardText>
      )}
      {refund.canRemind || refund.reminder ? (
        <TextAction
          icon={Bell}
          label={refund.reminder ? 'Reminder set · the day before' : 'Remind me a day before'}
          selected={refund.reminder}
          disabled={remind.isPending}
          onPress={() => remind.mutate({ showId, on: !refund.reminder })}
        />
      ) : null}
      {refund.reminder && !hasPhone ? <CardText small>{PHONE_ONLY}</CardText> : null}
      {refund.url ? (
        <CardButton
          label="Official refund instructions"
          variant="secondary"
          icon={ArrowUpRight}
          onPress={() => open(refund.url!)}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  head: { gap: 4 },
  lines: { gap: 14 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 20 },
  lineLabel: { fontSize: 15, lineHeight: 22, fontFamily: 'Figtree 400' },
  lineValue: { flex: 1, textAlign: 'right', fontSize: 16, lineHeight: 22, fontFamily: 'Figtree 700' },
});
