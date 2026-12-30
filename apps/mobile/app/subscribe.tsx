/**
 * The subscription: the screen an account that has to subscribe is held on
 * (`SubscriptionGate`), and the one behind the row on Me. No payment provider
 * is connected, so the buttons change a test subscription. Web twin:
 * `apps/web/components/SubscriptionView.tsx`.
 */

import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  needsSubscription,
  subscribeLabel,
  SUBSCRIPTION_ACCOUNT_NOTE,
  subscriptionNotice,
  subscriptionPrice,
  subscriptionStoreNote,
  subscriptionSummary,
  subscriptionTerms,
  subscriptionTestEvents,
  type SubscriptionPeriod,
} from '@showbook/shared';
import { DeleteDataSheet } from '../components/DeleteDataSheet';
import { Button } from '../components/design-system';
import { LegalLink } from '../components/LegalLink';
import { SegmentedControl } from '../components/SegmentedControl';
import { SettingsRow, SettingsScreen, SettingsSection } from '../components/settings/SettingsList';
import { useAccountActions } from '../components/settings/useAccountActions';
import { useFeedback } from '@/lib/feedback';
import { Download, LogOut, Trash2 } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { toUserMessage } from '@/lib/errors';
import { trpc } from '@/lib/trpc';

export default function SubscribeScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const network = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const account = useAccountActions();
  const [period, setPeriod] = React.useState<SubscriptionPeriod>('monthly');
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const query = trpc.subscription.status.useQuery(undefined, {
    enabled: network.online,
    // It may have been bought or cancelled on the website since.
    refetchOnMount: 'always',
  });
  const status = query.data;
  const handlers = {
    onSuccess: () => void utils.subscription.status.invalidate(),
    onError: (err: unknown) =>
      showToast({ kind: 'error', text: toUserMessage(err, "Couldn't change that") }),
  };
  const subscribe = trpc.subscription.testSubscribe.useMutation(handlers);
  const testEvent = trpc.subscription.testEvent.useMutation(handlers);
  const busy = subscribe.isPending || testEvent.isPending || !network.online;
  const onBack = () => (router.canGoBack() ? router.back() : router.replace('/me'));

  if (!status) {
    return (
      <SettingsScreen
        title="Subscription"
        subtitle={
          !network.online ? 'Available when online' : query.isLoading ? 'Checking…' : 'Nothing to see here'
        }
        onBack={onBack}
      >
        {null}
      </SettingsScreen>
    );
  }

  const { offer } = status;
  const locked = needsSubscription(status);
  const storeNote = subscriptionStoreNote(status);
  const notice = subscriptionNotice(status);
  // There is no Google Play payment, so Android must not offer one.
  const canBuy = locked && Platform.OS !== 'android';
  const note = [styles.note, { color: colors.muted }];
  const prices = [
    { value: 'monthly' as const, label: subscriptionPrice(offer.monthlyUsd, 'monthly') },
    ...(offer.yearlyUsd === null
      ? []
      : [{ value: 'yearly' as const, label: subscriptionPrice(offer.yearlyUsd, 'yearly') }]),
  ];

  return (
    <SettingsScreen
      title={locked ? 'Subscribe to Showbook' : 'Subscription'}
      subtitle={locked ? undefined : subscriptionSummary(status)}
      onBack={locked ? undefined : onBack}
    >
      <Stack.Screen options={{ gestureEnabled: !locked }} />
      {locked ? (
        <Text style={note}>
          Log every show you see, keep the photos and setlists, and hear when the artists and venues
          you follow announce something.
        </Text>
      ) : null}
      {notice ? (
        <Text style={note} testID="subscription-notice">
          {notice}
        </Text>
      ) : null}

      {storeNote ? <Text style={note}>{storeNote}</Text> : null}

      {locked && !canBuy ? (
        <Text style={note} testID="subscription-not-sold">
          You can&apos;t subscribe in the Android app.
        </Text>
      ) : null}
      {canBuy ? (
        <View style={styles.actions}>
          <SegmentedControl
            options={prices}
            value={period}
            onChange={setPeriod}
            testID="subscription-period"
          />
          <View testID="subscription-terms">
            {subscriptionTerms(offer, period, 'iphone', new Date()).map((line) => (
              <Text key={line} style={[styles.note, { color: colors.ink }]}>
                {line}
              </Text>
            ))}
          </View>
          <Button
            label={subscribeLabel(offer)}
            onPress={() => subscribe.mutate({ period, store: 'app_store' })}
            disabled={busy}
            fullWidth
            testID="subscribe-button"
          />
          <Text style={note}>
            {status.email ? `For ${status.email}. ` : ''}
            {SUBSCRIPTION_ACCOUNT_NOTE} By subscribing you agree to the{' '}
            <LegalLink path="/terms" label="terms" /> and the{' '}
            <LegalLink path="/privacy" label="privacy policy" />.
          </Text>
          <Text style={note}>Test mode: nothing is charged.</Text>
        </View>
      ) : null}

      {!locked && status.sandbox ? (
        <View style={styles.actions}>
          <Text style={note}>
            This is a test subscription and nothing is charged. Try what happens when:
          </Text>
          {subscriptionTestEvents(status.state).map(({ event, label }) => (
            <Button
              key={event}
              label={label}
              variant="secondary"
              onPress={() => testEvent.mutate({ event })}
              disabled={busy}
              fullWidth
              testID={`subscription-test-${event}`}
            />
          ))}
        </View>
      ) : null}

      {locked ? (
        <>
          <SettingsSection title="Account" testID="subscribe-account">
            <SettingsRow
              icon={Download}
              label={account.exporting ? 'Preparing your data…' : 'Download your data'}
              onPress={account.onExport}
              disabled={account.exporting || !network.online}
              testID="subscribe-export"
            />
            <SettingsRow
              icon={LogOut}
              label="Sign out"
              onPress={account.onSignOut}
              testID="subscribe-sign-out"
            />
            <SettingsRow
              icon={Trash2}
              label="Delete shows or account"
              destructive
              onPress={() => setDeleteOpen(true)}
              testID="subscribe-delete"
            />
          </SettingsSection>
          <DeleteDataSheet
            open={deleteOpen}
            onClose={() => setDeleteOpen(false)}
            email={status.email}
            onAccountDeleted={account.onAccountDeleted}
          />
        </>
      ) : null}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  note: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    paddingTop: 6,
  },
  actions: { gap: 10, paddingTop: 20 },
});
