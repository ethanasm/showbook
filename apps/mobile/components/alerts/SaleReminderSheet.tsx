/** Sets, changes or removes the reminder for one sale of a show. */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  NO_PHONE_WORDS,
  SALE_GONE_WORDS,
  reminderChoices,
  saleMoment,
  saleName,
  type RemindBefore,
  type SaleFacts,
} from '@showbook/shared';

import { Button } from '../design-system';
import { SegmentedControl } from '../SegmentedControl';
import { Sheet } from '../Sheet';
import { AlertError, AlertHeading, AlertLink, AlertSmall } from './AlertParts';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { Check } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

export interface SaleReminderSheetProps {
  open: boolean;
  onClose: () => void;
  showId: string;
  sales: readonly SaleFacts[];
  nextId: string | null;
  hasPhone: boolean;
}

export function SaleReminderSheet(props: SaleReminderSheetProps): React.JSX.Element {
  const router = useRouter();
  const [toSettings, setToSettings] = React.useState(false);
  return (
    <Sheet
      open={props.open}
      onClose={props.onClose}
      // iOS can't push a screen under a sheet that is still closing.
      onClosed={() => {
        if (!toSettings) return;
        setToSettings(false);
        router.push({ pathname: '/alerts', params: { show: props.showId } });
      }}
      fit
      estimatedContentHeight={props.sales.length > 1 ? 400 : 290}
      bodyStyle={styles.body}
      bodyTestID="sale-reminder-sheet"
    >
      {props.open ? (
        <ReminderForm
          {...props}
          onSettings={() => {
            setToSettings(true);
            props.onClose();
          }}
        />
      ) : null}
    </Sheet>
  );
}

function ReminderForm({
  onClose,
  onSettings,
  showId,
  sales,
  nextId,
  hasPhone,
}: SaleReminderSheetProps & { onSettings: () => void }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  const [saleId, setSaleId] = React.useState(
    () => (sales.find((s) => s.reminder) ?? sales.find((s) => s.id === nextId) ?? sales[0])?.id,
  );
  const [before, setBefore] = React.useState<RemindBefore | null>(null);
  const save = trpc.sales.setReminder.useMutation({
    onSuccess: async (_, { on }) => {
      // It also unmutes the show.
      void utils.alerts.invalidate();
      await utils.sales.forShow.invalidate({ showId });
      showToast({ kind: 'success', text: on ? 'Reminder saved' : 'Reminder removed' });
      onClose();
    },
    // The sale may have moved or opened meanwhile: show what it is now.
    onError: () => void utils.sales.forShow.invalidate({ showId }),
  });
  const sale = sales.find((s) => s.id === saleId);
  // It opened, or was taken down, while this was up.
  if (!sale) {
    return (
      <>
        <AlertHeading>Sale reminder</AlertHeading>
        <AlertError>{SALE_GONE_WORDS}</AlertError>
        <Button label="Close" size="lg" fullWidth onPress={onClose} testID="sale-reminder-close" />
      </>
    );
  }
  const choice = reminderChoices(sale);
  const minutesBefore = choice.options.find((o) => o.value === before)?.value ?? choice.selected;

  return (
    <>
      <AlertHeading>Sale reminder</AlertHeading>
      {sales.length > 1 ? (
        <View accessibilityRole="radiogroup" style={styles.sales}>
          {sales.map((s) => {
            const on = s.id === sale.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => {
                  setSaleId(s.id);
                  setBefore(null);
                  save.reset();
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={[styles.sale, { backgroundColor: on ? colors.accentFaded : colors.surfaceRaised }]}
              >
                <View style={styles.saleText}>
                  <Text style={[styles.saleName, { color: colors.ink }]}>{saleName(s)}</Text>
                  <AlertSmall>{s.startsAt ? saleMoment(s.startsAt, s.timeZone) : 'Time not announced'}</AlertSmall>
                </View>
                {on ? <Check size={20} color={colors.accentStrong} strokeWidth={2.5} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.ink }]}>Before the sale</Text>
        <SegmentedControl
          options={choice.options.map((o) => ({ value: String(o.value), label: o.label }))}
          value={String(minutesBefore)}
          onChange={(value) => setBefore(Number(value) as RemindBefore)}
          testID="sale-before"
        />
      </View>
      {hasPhone ? null : <AlertSmall>{NO_PHONE_WORDS}</AlertSmall>}
      {save.error ? <AlertError>{toUserMessage(save.error, 'That didn’t save. Try again.')}</AlertError> : null}
      <Button
        label="Save reminder"
        size="lg"
        fullWidth
        disabled={save.isPending}
        onPress={() => save.mutate({ showId, saleId: sale.id, on: true, minutesBefore })}
        testID="sale-reminder-save"
      />
      {sale.reminder ? (
        <Button
          label="Remove reminder"
          variant="secondary"
          size="lg"
          fullWidth
          disabled={save.isPending}
          onPress={() => save.mutate({ showId, saleId: sale.id, on: false })}
          testID="sale-reminder-remove"
        />
      ) : null}
      <AlertLink label="Alert preferences" onPress={onSettings} testID="sale-alert-settings" />
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 14 },
  sales: { gap: 8 },
  sale: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADII.sm,
  },
  saleText: { flex: 1, minWidth: 0 },
  saleName: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  field: { gap: 8 },
  label: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize },
});
