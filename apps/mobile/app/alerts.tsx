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
  alertsLeft,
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
import { TIME_ERROR } from '@/lib/timeInput';
import { isClock, quietTime } from '@/lib/quietTime';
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
    const problem = alertProblem(draft);
    setFailed(problem);
    if (problem) return;
    // Ticked and unticked again is no change.
    const touched = alertsLeft(changes, alertDraft(settings));
    const input = alertSave(touched, draft);
    const { muted } = touched;
    const query = showId ? { showId } : undefined;
    try {
      if (input) await save.mutateAsync(input);
      // Known at once, so that nothing flips back while it is read again.
      utils.alerts.get.setData(query, (old) => old && { ...old, ...input });
      setChanges((now) => alertsLeft(now, { ...draft, muted: undefined }));
    } catch (err) {
      setFailed(toUserMessage(err, ALERT_WORDS.failed));
      return;
    }
    try {
      if (settings.show && muted !== undefined) {
        await mute.mutateAsync({ showId: settings.show.id, muted });
        utils.alerts.get.setData(query, (old) => old && { ...old, show: old.show && { ...old.show, muted } });
      }
    } catch (err) {
      setFailed(input ? ALERT_WORDS.muteFailed : toUserMessage(err, ALERT_WORDS.failed));
      return;
    } finally {
      void utils.sales.invalidate();
      void utils.preferences.invalidate();
      await utils.alerts.get.invalidate();
    }
    setChanges((now) => alertsLeft(now, { muted: draft.muted }));
    showToast({ kind: 'success', text: ALERT_WORDS.saved });
  };
  const check = (
    key: 'push' | 'dailyEmail' | 'follows' | 'seenArtists' | 'presales' | 'muted',
    label: string,
  ) => <CheckRow label={label} checked={draft[key]} onChange={(on) => set({ [key]: on })} testID={`alerts-${key}`} />;
  const hour = (key: 'quietStart' | 'quietEnd', label: string, testID: string) => (
    <TimeField
      label={label}
      flex={1}
      value={draft[key]}
      onChange={(typed) => {
        const value = quietTime(typed, draft[key]);
        // Only looking at it isn't a change.
        if (value !== draft[key]) set({ [key]: value });
      }}
      error={failed === ALERT_WORDS.quietMissing && !isClock(draft[key]) ? TIME_ERROR : undefined}
      testID={testID}
    />
  );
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
              text={
                permission === 'unavailable'
                  ? ALERT_WORDS.noPhoneText
                  : permission === 'unregistered'
                    ? 'iOS allows them, but Showbook couldn’t set up this device. Check your connection.'
                    : 'Check changes in the app. Your reminders won’t reach this device until enabled.'
              }
            />
            {permission === 'unavailable' ? null : (
              <AlertLink label={permission === 'unregistered' ? 'Try again' : 'Allow on this device'} onPress={() => void allow()} testID="alerts-allow" />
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
            {hour('quietStart', 'From', 'alerts-quiet-start')}
            {hour('quietEnd', 'Until', 'alerts-quiet-end')}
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
