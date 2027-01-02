/**
 * A watched show without a date, and giving it one. Renders `children` while
 * the alert screens are off. Website twin: `apps/web/components/alerts/UndatedCard.tsx`;
 * the words are shared.
 */

import React from 'react';
import { Linking, StyleSheet, Text } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { DATE_WORDS as W, dateProblem, runRange } from '@showbook/shared';

import { DateField } from '../DateField';
import { Button } from '../design-system';
import { PerformanceTiles } from '../discover/PerformanceTiles';
import { Sheet } from '../Sheet';
import { TimeField } from '../TimeField';
import { AlertCard, AlertError, AlertHeading, AlertLink, AlertNote, AlertSmall } from './AlertParts';
import { invalidateAllShowsLists, invalidateDiscoverFeeds } from '@/lib/cache';
import { parseToIso } from '@/lib/dateInput';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { ArrowUpRight, CalendarDays } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { parseTime } from '@/lib/timeInput';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useSubscription } from '@/lib/useSubscription';

type Client = ReturnType<typeof trpc.useUtils>['client'];
type Undated = NonNullable<RouterOutput<Client['sales']['undated']['query']>>;

function Booking({ url }: { url: string | null }): React.JSX.Element | null {
  const { showToast } = useFeedback();
  if (!url) return null;
  return (
    <AlertLink
      Icon={ArrowUpRight}
      label={W.booking}
      role="link"
      onPress={() => {
        Linking.openURL(url).catch(() => showToast({ kind: 'error', text: "Couldn't open the official page" }));
      }}
      testID="undated-booking"
    />
  );
}

export function UndatedCard({ showId, children = null }: { showId: string; children?: React.ReactNode }): React.ReactNode {
  const { colors } = useTheme().tokens;
  const { online } = useNetwork();
  const [picking, setPicking] = React.useState(false);
  const { data } = trpc.sales.undated.useQuery({ showId });
  const { plan } = useSubscription({ enabled: online && !!data });
  if (!data) return children;
  const passWaits = plan && plan.tier !== 'pro' && plan.passAvailable;
  const listed = data.choices.length > 0;
  return (
    <AlertCard testID="undated-card">
      <AlertHeading>{W.title}</AlertHeading>
      <Text style={[styles.line, { color: colors.muted }]}>{runRange(data.runStart, data.runEnd) ?? W.later}</Text>
      {data.place ? <Text style={[styles.line, { color: colors.muted }]}>{`${data.place.name} · ${data.place.address}`}</Text> : null}
      <Button
        label={W.pick}
        size="lg"
        fullWidth
        leftIcon={<CalendarDays size={20} color={colors.accentText} strokeWidth={2} />}
        onPress={() => setPicking(true)}
        testID="pick-performance"
      />
      <Booking url={data.officialUrl} />
      {passWaits ? <AlertSmall>{W.pass}</AlertSmall> : null}
      <Sheet
        open={picking}
        onClose={() => setPicking(false)}
        fit
        estimatedContentHeight={listed ? 180 + Math.ceil(data.choices.length / 3) * 66 : 480}
        bodyStyle={styles.sheet}
        bodyTestID={listed ? 'undated-choices' : 'undated-form'}
        bodyKeyboardShouldPersistTaps="handled"
      >
        {picking ? <DateForm showId={showId} facts={data} onClose={() => setPicking(false)} /> : null}
      </Sheet>
    </AlertCard>
  );
}

function DateForm({ showId, facts, onClose }: { showId: string; facts: Undated; onClose: () => void }): React.JSX.Element {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const [date, setDate] = React.useState('');
  const [time, setTime] = React.useState('');
  const [checked, setChecked] = React.useState(false);
  const save = trpc.sales.setDate.useMutation({
    onSuccess: async () => {
      await utils.shows.detail.invalidate({ showId });
      void utils.sales.invalidate();
      void utils.schedule.invalidate();
      invalidateAllShowsLists(queryClient, utils);
      invalidateDiscoverFeeds(queryClient);
      showToast({ kind: 'success', text: W.saved });
      onClose();
    },
    // What is listed may have changed.
    onError: () => void utils.sales.undated.invalidate({ showId }),
  });
  const typed = { date: parseToIso(date), time: parseTime(time) };
  const problem = dateProblem(typed, facts);
  const error = save.error ? <AlertError>{toUserMessage(save.error, W.failed)}</AlertError> : null;

  if (facts.choices.length > 0) {
    return (
      <>
        <AlertHeading>{W.choose}</AlertHeading>
        <AlertSmall>Times are the venue’s.</AlertSmall>
        {error}
        <PerformanceTiles
          choices={facts.choices}
          disabled={save.isPending}
          onPick={(performanceId) => save.mutate({ showId, choice: { performanceId } })}
        />
      </>
    );
  }
  const submit = (): void => {
    setChecked(true);
    if (!problem && !save.isPending) save.mutate({ showId, choice: { date: typed.date!, time: typed.time! } });
  };
  return (
    <>
      <AlertHeading>{W.pick}</AlertHeading>
      {facts.runStart ? (
        <AlertNote Icon={CalendarDays} title={runRange(facts.runStart, facts.runEnd)!} text={W.typed} />
      ) : (
        <AlertSmall>{W.typedAlone}</AlertSmall>
      )}
      <DateField label="Date" value={date} onChange={setDate} testID="undated-date" />
      <TimeField label={facts.zone ? `Start · ${facts.zone}` : 'Start'} value={time} onChange={setTime} testID="undated-time" />
      {checked && problem ? <AlertError>{problem}</AlertError> : error}
      <Button label={W.confirm} size="lg" fullWidth loading={save.isPending} onPress={submit} testID="undated-save" />
      <Button label="Cancel" variant="secondary" size="lg" fullWidth onPress={onClose} />
      <Booking url={facts.officialUrl} />
    </>
  );
}

const styles = StyleSheet.create({
  line: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 22 },
  sheet: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 14 },
});
