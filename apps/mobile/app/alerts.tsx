/**
 * Show alerts: what to be told about, and when not. Opened from Me, or from a
 * show (`?show=`), which can then be muted too. Saved online only, because a
 * "no" has to hold from now. Website twin:
 * `apps/web/components/alerts/ShowAlertsView.tsx`; the words are shared.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ALERT_WORDS,
  PRESALE_PROGRAMS,
  alertDraft,
  alertPlan,
  alertProblem,
  alertSave,
  zoneWords,
  type AlertDraft,
} from '@showbook/shared';

import { AlertCard, AlertError, AlertHeading, AlertLink, AlertNote, AlertSmall } from '../components/alerts/AlertParts';
import { usePushPermission } from '../components/alerts/usePushPermission';
import { CheckRow } from '../components/CheckRow';
import { Button } from '../components/design-system';
import { FormField } from '../components/FormField';
import { SettingsScreen } from '../components/settings/SettingsList';
import { TimeField } from '../components/TimeField';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { BellOff } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { parseTime } from '@/lib/timeInput';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default function ShowAlertsScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const params = useLocalSearchParams<{ show?: string }>();
  const showId = params.show && UUID.test(params.show) ? params.show : null;
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  const { permission, allow } = usePushPermission();
  const query = trpc.alerts.get.useQuery(showId ? { showId } : undefined);
  const save = trpc.alerts.save.useMutation();
  const mute = trpc.alerts.muteShow.useMutation();
  const [changes, setChanges] = React.useState<Partial<AlertDraft>>({});
  const [failed, setFailed] = React.useState<string | null>(null);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/me'));

  const settings = query.data;
  if (!settings) {
    return (
      <SettingsScreen title={ALERT_WORDS.title} onBack={back}>
        {query.isLoading ? null : (
          <View style={styles.empty}>
            <Text style={[styles.text, { color: colors.muted }]}>
              {query.data === null ? 'Show alerts aren’t available yet.' : 'Couldn’t load your alert settings.'}
            </Text>
            {query.data === null ? null : <Button label="Try again" onPress={() => void query.refetch()} />}
          </View>
        )}
      </SettingsScreen>
    );
  }

  const draft = { ...alertDraft(settings), ...changes };
  const plan = alertPlan(settings);
  const set = (next: Partial<AlertDraft>) => {
    setChanges((before) => ({ ...before, ...next }));
    setFailed(null);
  };
  const submit = async () => {
    // The save button can be pressed while a time is still being typed.
    const typed = {
      ...draft,
      quietStart: parseTime(draft.quietStart) ?? '',
      quietEnd: parseTime(draft.quietEnd) ?? '',
    };
    const problem = alertProblem(typed);
    setFailed(problem);
    if (problem) return;
    try {
      await save.mutateAsync(alertSave(typed));
      if (settings.show && typed.muted !== settings.show.muted) {
        await mute.mutateAsync({ showId: settings.show.id, muted: typed.muted });
      }
    } catch (err) {
      setFailed(toUserMessage(err, ALERT_WORDS.failed));
      return;
    } finally {
      void utils.sales.invalidate();
      void utils.preferences.invalidate();
      await utils.alerts.get.invalidate();
    }
    setChanges({});
    showToast({ kind: 'success', text: ALERT_WORDS.saved });
  };
  const check = (
    key: 'push' | 'dailyEmail' | 'follows' | 'seenArtists' | 'presales' | 'muted',
    label: string,
  ) => <CheckRow label={label} checked={draft[key]} onChange={(on) => set({ [key]: on })} testID={`alerts-${key}`} />;
  const here = permission === 'granted';
  const reachable = here || (permission === 'unavailable' && settings.hasPhone);

  return (
    <SettingsScreen title={ALERT_WORDS.title} onBack={back} scrollProps={{ keyboardShouldPersistTaps: 'handled' }}>
      <View style={styles.page}>
        {!settings.pushAvailable || permission === 'checking' ? null : reachable ? (
          check('push', here ? 'Notifications on this device' : 'Notifications on my iPhone')
        ) : (
          <View>
            <AlertNote
              Icon={BellOff}
              title={ALERT_WORDS.noPhone}
              text={permission === 'unavailable'
                ? ALERT_WORDS.noPhoneText
                : 'Check changes in the app. Your reminders won’t reach this device until enabled.'}
            />
            {permission === 'unavailable' ? null : (
              <AlertLink label="Allow on this device" onPress={() => void allow()} testID="alerts-allow" />
            )}
          </View>
        )}
        <AlertCard testID="alerts-card">
          <AlertHeading>{plan.title}</AlertHeading>
          {plan.text ? <AlertSmall>{plan.text}</AlertSmall> : null}
          {plan.everything ? (
            <>
              {check('dailyEmail', ALERT_WORDS.dailyEmail)}
              {check('follows', ALERT_WORDS.follows)}
              {check('seenArtists', ALERT_WORDS.seenArtists)}
              {check('presales', ALERT_WORDS.presales)}
              {draft.presales ? (
                <View style={styles.programs}>
                  <FormField
                    label={ALERT_WORDS.programs}
                    value={draft.programs}
                    onChangeText={(programs) => set({ programs })}
                    placeholder={ALERT_WORDS.programsExample}
                    maxLength={PRESALE_PROGRAMS.max * (PRESALE_PROGRAMS.maxLength + 2)}
                    testID="alerts-programs"
                  />
                  <AlertSmall>{ALERT_WORDS.programsHint}</AlertSmall>
                </View>
              ) : null}
            </>
          ) : null}
          {settings.show ? check('muted', ALERT_WORDS.mute) : null}
          <AlertHeading>{ALERT_WORDS.quiet}</AlertHeading>
          <View style={styles.hours}>
            <TimeField label="From" flex={1} value={draft.quietStart} onChange={(quietStart) => set({ quietStart })} testID="alerts-quiet-start" />
            <TimeField label="Until" flex={1} value={draft.quietEnd} onChange={(quietEnd) => set({ quietEnd })} testID="alerts-quiet-end" />
          </View>
          <AlertSmall>
            {zoneWords(settings.timeZone)} · {ALERT_WORDS.quietText}
          </AlertSmall>
        </AlertCard>
        {failed ? <AlertError>{failed}</AlertError> : null}
        <Button
          label={ALERT_WORDS.save}
          size="lg"
          fullWidth
          disabled={save.isPending || mute.isPending}
          onPress={() => void submit()}
          testID="alerts-save"
        />
      </View>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  page: { gap: 14, paddingHorizontal: 4 },
  empty: { gap: 16, paddingHorizontal: 16, alignItems: 'flex-start' },
  text: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 22 },
  programs: { gap: 8 },
  hours: { flexDirection: 'row', gap: 12 },
});
