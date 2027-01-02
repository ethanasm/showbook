/**
 * The subscription: the screen an account that has to subscribe is held on
 * (`SubscriptionGate`), and the one behind the row on Me. Apple takes the
 * payment (`useApplePurchase`). Where it isn't set up, the buttons change a
 * pretend subscription. Web twin:
 * `apps/web/components/SubscriptionView.tsx`.
 */

import React from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  APPLE_SUBSCRIPTIONS_URL,
  canSubscribe,
  needsSubscription,
  planNotice,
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
import { ProPaywall } from '../components/ProPaywall';
import { SegmentedControl } from '../components/SegmentedControl';
import { SettingsRow, SettingsScreen, SettingsSection } from '../components/settings/SettingsList';
import { useApplePurchase } from '../components/useApplePurchase';
import { useAccountActions } from '../components/settings/useAccountActions';
import { useFeedback } from '@/lib/feedback';
import { Download, LogOut, Trash2 } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { appleOffer } from '@/lib/apple-purchases';
import { toUserMessage } from '@/lib/errors';
import { trpc } from '@/lib/trpc';
import { useRefreshSubscription, useSubscription } from '@/lib/useSubscription';

export default function SubscribeScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { show } = useLocalSearchParams<{ show?: string }>();
  const network = useNetwork();
  const { showToast } = useFeedback();
  const refresh = useRefreshSubscription();
  const account = useAccountActions();
  const [period, setPeriod] = React.useState<SubscriptionPeriod>('monthly');
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const { status, plan, isLoading } = useSubscription({
    enabled: network.online,
    // It may have been bought or cancelled on the website since.
    refetchOnMount: 'always',
  });
  const handlers = {
    onSuccess: () => void refresh(),
    onError: (err: unknown) =>
      showToast({ kind: 'error', text: toUserMessage(err, "Couldn't change that") }),
  };
  const subscribe = trpc.subscription.testSubscribe.useMutation(handlers);
  const testEvent = trpc.subscription.testEvent.useMutation(handlers);
  const apple = useApplePurchase(
    canSubscribe(status) && network.online ? (status?.appStoreKey ?? null) : null,
  );
  // It went through while nobody was looking.
  const { waiting, stopWaiting } = apple;
  const settled = waiting !== null && !!status && !canSubscribe(status);
  React.useEffect(() => {
    if (settled) stopWaiting();
  }, [settled, stopWaiting]);
  const busy = subscribe.isPending || testEvent.isPending || apple.busy || !network.online;
  const onBack = () => (router.canGoBack() ? router.back() : router.replace('/me'));

  if (!status) {
    return (
      <SettingsScreen
        title="Subscription"
        subtitle={
          !network.online ? 'Available when online' : isLoading ? 'Checking…' : 'Nothing to see here'
        }
        onBack={onBack}
      >
        {null}
      </SettingsScreen>
    );
  }

  // Someone with a payment to fix doesn't buy another.
  if (plan && plan.tier !== 'pro' && canSubscribe(status)) {
    return <ProPaywall plan={plan} apple={apple} showId={show} onClose={onBack} />;
  }

  const { offer } = status;
  // With plans the rest of the app stays open.
  const locked = !plan && needsSubscription(status);
  const unpaid = status.state === 'unpaid';
  const storeNote = subscriptionStoreNote(status);
  const notice = plan ? planNotice(status) : subscriptionNotice(status);
  // There is no Google Play payment, so Android must not offer one.
  const viaApple = status.appStoreKey != null;
  const canBuy = canSubscribe(status) && Platform.OS !== 'android' && (viaApple || status.testMode);
  const paysApple = status.stores.includes('app_store') && !status.pretend;
  const note = [styles.note, { color: colors.muted }];
  const offers = (['monthly', 'yearly'] as const).flatMap((value) => {
    if (!viaApple) return value === 'yearly' && offer.yearly === null ? [] : [{ value, offer }];
    const plan = apple.plans?.[value];
    return plan ? [{ value, offer: appleOffer(offer, plan) }] : [];
  });
  // Apple may sell only one of them.
  const chosen = offers.find(({ value }) => value === period) ?? offers[0];

  return (
    <SettingsScreen
      title={unpaid ? subscriptionSummary(status) : locked ? 'Subscribe to Showbook' : 'Subscription'}
      subtitle={locked ? undefined : subscriptionSummary(status)}
      onBack={locked ? undefined : onBack}
    >
      <Stack.Screen options={{ gestureEnabled: !locked }} />
      {locked && !unpaid ? (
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
      {paysApple ? (
        <View style={styles.actions}>
          <Button
            label={unpaid ? 'Update payment method' : 'Manage subscription'}
            variant={unpaid ? 'primary' : 'secondary'}
            onPress={() =>
              void Linking.openURL(APPLE_SUBSCRIPTIONS_URL).catch(() =>
                showToast({ kind: 'error', text: "Couldn't open Apple's page" }),
              )
            }
            fullWidth
            testID="subscription-manage"
          />
          <Text style={note}>
            For a refund, or to withdraw from a purchase, open Purchase History in your Apple Account.
          </Text>
        </View>
      ) : null}

      {unpaid && !status.pretend ? (
        <View style={styles.actions}>
          <Button
            label="Check again"
            variant="secondary"
            onPress={apple.checkAgain}
            loading={apple.busy}
            disabled={busy}
            fullWidth
            testID="subscription-check-payment"
          />
        </View>
      ) : null}
      {locked && !unpaid && !canBuy ? (
        <Text style={note} testID="subscription-not-sold">
          {Platform.OS === 'android'
            ? "You can't subscribe in the Android app."
            : "You can't subscribe in the iPhone app yet."}
        </Text>
      ) : null}
      {canBuy && viaApple && apple.waiting ? (
        <View style={styles.actions}>
          <Text style={note} testID="subscription-waiting">
            {apple.waiting === 'approval'
              ? 'Waiting for the purchase to be approved. Showbook opens once it is, even if you go back to the plans.'
              : "Apple has your subscription. It can take a few minutes to open Showbook. Don't subscribe again."}
          </Text>
          <Button
            label="Check again"
            onPress={apple.checkAgain}
            loading={apple.busy}
            disabled={busy}
            fullWidth
            testID="subscription-check"
          />
          {apple.waiting === 'approval' ? (
            <Button
              label="Back to the plans"
              variant="ghost"
              onPress={apple.stopWaiting}
              disabled={busy}
              fullWidth
              testID="subscription-stop-waiting"
            />
          ) : null}
        </View>
      ) : null}
      {canBuy && !apple.waiting && !chosen ? (
        <View style={styles.actions}>
          <Text style={note} testID="subscription-no-prices">
            {apple.problem === 'old_app'
              ? 'Update Showbook in the App Store to subscribe.'
              : apple.problem
                ? "Couldn't load the prices from the App Store."
                : 'Loading prices…'}
          </Text>
          {apple.problem === 'failed' ? (
            <Button label="Try again" onPress={apple.reload} disabled={busy} fullWidth testID="subscription-reload" />
          ) : null}
        </View>
      ) : null}
      {canBuy && !apple.waiting && chosen ? (
        <View style={styles.actions}>
          <SegmentedControl
            options={offers.map((each) => ({
              value: each.value,
              label: subscriptionPrice(each.offer, each.value),
            }))}
            value={chosen.value}
            onChange={setPeriod}
            testID="subscription-period"
          />
          <View testID="subscription-terms">
            {subscriptionTerms(chosen.offer, chosen.value, 'iphone', new Date()).map((line) => (
              <Text key={line} style={[styles.note, { color: colors.ink }]}>
                {line}
              </Text>
            ))}
          </View>
          <Button
            label={subscribeLabel(chosen.offer, chosen.value)}
            onPress={() => {
              if (viaApple) apple.subscribe(chosen.value);
              else subscribe.mutate({ period: chosen.value, store: 'app_store' });
            }}
            loading={apple.busy}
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
          {status.testMode ? <Text style={note}>Test mode: nothing is charged.</Text> : null}
        </View>
      ) : null}
      {canBuy && viaApple && apple.problem !== 'old_app' ? (
        <View style={styles.restore}>
          <Button
            label="Restore purchases"
            variant="ghost"
            onPress={apple.restore}
            disabled={busy}
            fullWidth
            testID="subscription-restore"
          />
        </View>
      ) : null}

      {status.pretend ? (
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
  restore: { paddingTop: 10 },
});
