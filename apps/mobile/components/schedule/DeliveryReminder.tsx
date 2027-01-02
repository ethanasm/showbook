/** For a ticket that hasn't arrived: a day to check on it. Goes at the foot of Ticket details. */

import React from 'react';
import { StyleSheet } from 'react-native';
import { localIsoDate } from '@showbook/shared';
import { AlarmClock } from '@/lib/icons';
import { parseToIso } from '@/lib/dateInput';
import { toUserMessage } from '@/lib/errors';
import { trpc } from '@/lib/trpc';
import { DateField } from '../DateField';
import { Sheet } from '../Sheet';
import { CardButton, CardError, CardText, CardTitle, PHONE_ONLY, TextAction } from './parts';
import { useShowSchedule } from './useShowSchedule';

export function DeliveryReminder({ showId }: { showId: string }): React.JSX.Element | null {
  const schedule = useShowSchedule(showId);
  const [open, setOpen] = React.useState(false);
  const [date, setDate] = React.useState('');
  const utils = trpc.useUtils();
  const save = trpc.schedule.setDeliveryReminder.useMutation({
    onSuccess: async () => {
      await utils.schedule.forShow.invalidate({ showId });
      setOpen(false);
    },
  });
  const delivery = schedule?.delivery;
  if (!delivery) return null;

  const day = parseToIso(date);
  const outside = day !== null && (day <= localIsoDate() || (delivery.lastDay !== null && day > delivery.lastDay));
  return (
    <>
      <TextAction
        icon={AlarmClock}
        label={delivery.label}
        onPress={() => {
          setDate(delivery.date ?? '');
          save.reset();
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        fit
        estimatedContentHeight={350}
        bodyStyle={styles.body}
        bodyKeyboardShouldPersistTaps="handled"
      >
        <CardTitle>Ticket delivery</CardTitle>
        <CardText>Set a reminder if a transfer or delivery is still outstanding.</CardText>
        <DateField
          label="Check on"
          value={date}
          onChange={setDate}
          error={outside ? 'Pick a day from tomorrow to the day of the show.' : undefined}
          testID="delivery-date"
        />
        {schedule.hasPhone ? null : <CardText small>{PHONE_ONLY}</CardText>}
        {save.isError ? <CardError>{toUserMessage(save.error, "Couldn't save that. Try again.")}</CardError> : null}
        <CardButton
          label="Save reminder"
          disabled={!day || outside}
          loading={save.isPending && save.variables?.date !== null}
          onPress={() => day && save.mutate({ showId, date: day })}
        />
        {delivery.date ? (
          <CardButton
            label="Remove reminder"
            variant="secondary"
            disabled={save.isPending}
            onPress={() => save.mutate({ showId, date: null })}
          />
        ) : (
          <CardButton label="Cancel" variant="secondary" onPress={() => setOpen(false)} />
        )}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({ body: { paddingHorizontal: 20, paddingBottom: 20, gap: 14 } });
