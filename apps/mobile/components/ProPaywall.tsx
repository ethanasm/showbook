/**
 * Showbook Pro: the free pass, what Pro adds, and the prices. For an account
 * without Pro while Free, Pass and Pro apply, which isn't on the live site.
 * Web twin: `apps/web/components/ProPaywall.tsx`.
 */

import React from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  passBenefits,
  passChoice,
  passCutoff,
  passLookalike,
  passWhen,
  planNotice,
  PLAN_WORDS,
  proBenefits,
  subscribeLabel,
  SUBSCRIPTION_ACCOUNT_NOTE,
  subscriptionPrice,
  subscriptionTerms,
  type PassShow,
  type PlanStatus,
  type SubscriptionPeriod,
} from '@showbook/shared';
import { appleOffer } from '@/lib/apple-purchases';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { Check, X } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useRefreshSubscription } from '@/lib/useSubscription';
import { BrandMark } from './BrandMark';
import { Button, ContentColumn } from './design-system';
import { LegalLink } from './LegalLink';
import { type ApplePurchase } from './useApplePurchase';

export function ProPaywall({
  plan,
  apple,
  onClose,
}: {
  plan: PlanStatus;
  apple: ApplePurchase;
  onClose: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const notice = planNotice(plan.subscription);
  const body = [styles.body, { color: colors.ink }];
  const note = [styles.body, { color: colors.muted }];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }} testID="pro-paywall">
      <ContentColumn kind="form" style={styles.column}>
        <View style={[styles.bar, { borderBottomColor: colors.rule }]}>
          <BrandMark size={34} />
          <Text style={[styles.name, { color: colors.ink }]}>showbook</Text>
          <Pill label="PRO" gold />
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            testID="pro-close"
            style={({ pressed }) => [
              styles.close,
              { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
            ]}
          >
            <X size={20} color={colors.ink} strokeWidth={2} />
          </Pressable>
        </View>
      </ContentColumn>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 + insets.bottom }}>
        <ContentColumn kind="form" style={[styles.column, styles.content]}>
          <View>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
              {PLAN_WORDS.title}
            </Text>
            <Text style={note}>{PLAN_WORDS.subtitle}</Text>
          </View>
          {notice ? <Text style={note}>{notice}</Text> : null}

          {plan.pass ? (
            <PassBox testID="pro-pass-running">
              <Text accessibilityRole="header" style={[styles.boxTitle, { color: colors.ink }]}>
                Your free pass is on {plan.pass.title}
              </Text>
              <Text style={body}>{passWhen(plan.pass)}</Text>
              <Text style={body}>{passCutoff(plan.pass)}</Text>
            </PassBox>
          ) : null}
          {plan.passAvailable ? <PassOffer plan={plan} /> : null}

          <View style={[styles.box, { backgroundColor: colors.surface }]}>
            <Text style={note}>
              <Text style={styles.bold}>Free Logbook</Text> {PLAN_WORDS.free}
            </Text>
            <View style={[styles.rule, { backgroundColor: colors.rule }]} />
            <Text accessibilityRole="header" style={[styles.boxTitle, { color: colors.ink }]}>
              Showbook Pro adds
            </Text>
            <Benefits lines={proBenefits(plan)} />
          </View>

          <Buy plan={plan} apple={apple} />
          <Button label={PLAN_WORDS.stay} variant="ghost" onPress={onClose} fullWidth testID="pro-stay" />
        </ContentColumn>
      </ScrollView>
    </View>
  );
}

/** What Apple sells, or the pretend subscription where Apple isn't set up. */
function Buy({ plan, apple }: { plan: PlanStatus; apple: ApplePurchase }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const refresh = useRefreshSubscription();
  const [picked, setPicked] = React.useState<SubscriptionPeriod>('yearly');
  const subscribe = trpc.subscription.testSubscribe.useMutation({
    onSettled: refresh,
    onError: (err) => showToast({ kind: 'error', text: toUserMessage(err, "Couldn't change that") }),
  });
  const { subscription } = plan;
  const { offer } = subscription;
  const viaApple = subscription.appStoreKey !== null;
  const busy = subscribe.isPending || apple.busy || !online;
  const note = [styles.body, { color: colors.muted }];

  // There is no Google Play payment, so Android must not offer one.
  if (Platform.OS === 'android' || (!viaApple && !subscription.testMode)) {
    return (
      <Text style={note} testID="subscription-not-sold">
        {Platform.OS === 'android'
          ? "You can't subscribe in the Android app."
          : "You can't subscribe in the iPhone app yet."}
      </Text>
    );
  }
  if (apple.waiting) {
    return (
      <View style={styles.group}>
        <Text style={note} testID="subscription-waiting">
          {apple.waiting === 'approval'
            ? 'Waiting for the purchase to be approved. Pro starts once it is, even if you go back to the plans.'
            : "Apple has your subscription. It can take a few minutes for Pro to start. Don't subscribe again."}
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
          <Button label="Back to the plans" variant="ghost" onPress={apple.stopWaiting} disabled={busy} fullWidth />
        ) : null}
      </View>
    );
  }

  const offers = (['yearly', 'monthly'] as const).flatMap((period) => {
    if (!viaApple) return period === 'yearly' && offer.yearly === null ? [] : [{ period, offer }];
    const sold = apple.plans?.[period];
    return sold ? [{ period, offer: appleOffer(offer, sold) }] : [];
  });
  // Apple may sell only one of them.
  const chosen = offers.find(({ period }) => period === picked) ?? offers[0];
  return (
    <View style={styles.group}>
      {chosen ? (
        <>
          <View accessibilityRole="radiogroup" style={styles.group}>
            {offers.map((each) => {
              const on = each.period === chosen.period;
              const label = each.period === 'yearly' ? 'Yearly' : 'Monthly';
              const price = subscriptionPrice(each.offer, each.period);
              return (
                <Pressable
                  key={each.period}
                  onPress={() => setPicked(each.period)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${label}, ${price}`}
                  testID={`pro-${each.period}`}
                  style={[
                    styles.plan,
                    {
                      backgroundColor: on ? colors.accentFaded : colors.surface,
                      borderColor: on ? colors.accent : colors.surface,
                    },
                  ]}
                >
                  <View style={[styles.radio, { borderColor: on ? colors.ink : colors.muted }]}>
                    {on ? <View style={[styles.dot, { backgroundColor: colors.ink }]} /> : null}
                  </View>
                  <Text style={[styles.planLabel, { color: colors.ink }]}>{label}</Text>
                  <Text style={[styles.price, { color: colors.ink }]}>{price}</Text>
                </Pressable>
              );
            })}
          </View>
          <View testID="subscription-terms">
            {subscriptionTerms(chosen.offer, chosen.period, 'iphone', new Date()).map((line) => (
              <Text key={line} style={[styles.body, { color: colors.ink }]}>
                {line}
              </Text>
            ))}
          </View>
          <Button
            label={subscribeLabel(chosen.offer, chosen.period)}
            size="lg"
            onPress={() => {
              if (viaApple) apple.subscribe(chosen.period);
              else subscribe.mutate({ period: chosen.period, store: 'app_store' });
            }}
            loading={apple.busy}
            disabled={busy}
            fullWidth
            testID="subscribe-button"
          />
          <Text style={note}>
            {subscription.email ? `For ${subscription.email}. ` : ''}
            {SUBSCRIPTION_ACCOUNT_NOTE} By subscribing you agree to the <LegalLink path="/terms" label="terms" /> and the{' '}
            <LegalLink path="/privacy" label="privacy policy" />.
          </Text>
          {subscription.testMode ? <Text style={note}>Test mode: nothing is charged.</Text> : null}
        </>
      ) : (
        <>
          <Text style={note} testID="subscription-no-prices">
            {apple.problem === 'old_app'
              ? 'Update Showbook in the App Store to subscribe.'
              : apple.problem
                ? "Couldn't load the prices from the App Store."
                : 'Loading prices…'}
          </Text>
          {apple.problem === 'failed' ? (
            <Button label="Try again" onPress={apple.reload} disabled={busy} fullWidth />
          ) : null}
        </>
      )}
      {viaApple && apple.problem !== 'old_app' ? (
        <Button
          label="Restore purchases"
          variant="ghost"
          onPress={apple.restore}
          disabled={busy}
          fullWidth
          testID="subscription-restore"
        />
      ) : null}
    </View>
  );
}

/** Opening it or picking a show uses nothing: only the last button does. */
function PassOffer({ plan }: { plan: PlanStatus }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const refresh = useRefreshSubscription();
  const [open, setOpen] = React.useState(false);
  const [id, setId] = React.useState<string | null>(null);
  const [choosing, setChoosing] = React.useState(false);
  const shows = trpc.pass.shows.useQuery(undefined, { enabled: open && online });
  const claim = trpc.pass.claim.useMutation({
    onSuccess: async () => {
      await refresh();
      AccessibilityInfo.announceForAccessibility('Your free pass is in use.');
    },
    onError: (err) => {
      showToast({ kind: 'error', text: toUserMessage(err, "That didn't go through. Try again in a minute.") });
      // Another phone may have used it, or the show may be over.
      void refresh();
      void shows.refetch();
    },
  });
  const show = shows.data?.find((each) => each.id === id) ?? shows.data?.[0];
  const body = [styles.body, { color: colors.ink }];
  const lookalike = show && passLookalike(show, shows.data ?? []);

  return (
    <PassBox testID="pro-pass">
      <View style={styles.passHead}>
        <Text accessibilityRole="header" style={[styles.boxTitle, { color: colors.ink }]}>
          {PLAN_WORDS.passTitle}
        </Text>
        <Pill label="No card required" />
      </View>
      <Text style={body}>{PLAN_WORDS.passIntro}</Text>
      {!open ? <TextLink label="Preview free pass" onPress={() => setOpen(true)} testID="pro-pass-preview" /> : null}
      {open && !shows.data ? (
        shows.error ? (
          <TextLink label="Couldn't load your shows. Try again" onPress={() => void shows.refetch()} />
        ) : (
          <Text style={body}>{online ? 'Loading your shows…' : 'Available when online'}</Text>
        )
      ) : null}
      {open && shows.data && !show ? <Text style={body}>{PLAN_WORDS.noShows}</Text> : null}
      {open && show && choosing
        ? shows.data?.map((each) => (
            <TextLink
              key={each.id}
              label={passChoice(each)}
              onPress={() => {
                setId(each.id);
                setChoosing(false);
              }}
              testID={`pro-pass-show-${each.id}`}
            />
          ))
        : null}
      {open && show && !choosing ? (
        <>
          <Text style={[styles.body, styles.bold, { color: colors.ink }]}>{passChoice(show)}</Text>
          {lookalike ? <Text style={body}>{lookalike}</Text> : null}
          {(shows.data?.length ?? 0) > 1 ? (
            <TextLink label="Pick another show" onPress={() => setChoosing(true)} testID="pro-pass-pick" />
          ) : null}
          <PassPreview
            show={show}
            plan={plan}
            busy={claim.isPending || !online}
            onUse={() => claim.mutate({ showId: show.id })}
          />
        </>
      ) : null}
    </PassBox>
  );
}

function PassPreview({
  show,
  plan,
  busy,
  onUse,
}: {
  show: PassShow;
  plan: PlanStatus;
  busy: boolean;
  onUse: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const body = [styles.body, { color: colors.ink }];
  const benefits = passBenefits(show, plan);
  if (benefits.length === 0) return <Text style={body}>{PLAN_WORDS.nothingExtra}</Text>;
  return (
    <>
      <Benefits lines={benefits} />
      <Text style={body} testID="pro-pass-cutoff">
        {passCutoff(show)}
      </Text>
      <Text style={body}>{PLAN_WORDS.once}</Text>
      <Button
        label="Use my free pass on this show"
        variant="secondary"
        onPress={onUse}
        disabled={busy}
        fullWidth
        testID="pro-pass-use"
      />
    </>
  );
}

function PassBox({ children, testID }: { children: React.ReactNode; testID: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View
      testID={testID}
      style={[styles.box, { backgroundColor: colors.accentFaded, borderColor: colors.accent, borderWidth: 1 }]}
    >
      {children}
    </View>
  );
}

function Benefits({ lines }: { lines: string[] }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <>
      {lines.map((line) => (
        <View key={line} style={styles.benefit}>
          <View style={styles.tick}>
            <Check size={18} color={colors.positive} strokeWidth={2.2} />
          </View>
          <Text style={[styles.body, styles.shrink, { color: colors.ink }]}>{line}</Text>
        </View>
      ))}
    </>
  );
}

function Pill({ label, gold = false }: { label: string; gold?: boolean }): React.JSX.Element {
  const { mode, tokens } = useTheme();
  return (
    <View style={[styles.pill, mode === 'dark' && { borderColor: tokens.colors.ruleStrong, borderWidth: 1 }]}>
      <Text style={[styles.pillLabel, { color: gold ? '#FFD166' : '#FFFFFF' }]}>{label}</Text>
    </View>
  );
}

function TextLink({
  label,
  onPress,
  testID,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={styles.link}>
      <Text style={[styles.body, styles.bold, { color: colors.ink, textDecorationLine: 'underline' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  column: { paddingHorizontal: 16 },
  content: { gap: 16, paddingTop: 20 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { fontFamily: 'Figtree 700', fontSize: 20, letterSpacing: -0.4 },
  close: {
    marginLeft: 'auto',
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...TYPE_RAMP.screenTitle, letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035 },
  body: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  bold: { fontFamily: 'Figtree 700' },
  shrink: { flexShrink: 1 },
  box: { borderRadius: RADII.md, padding: 16, gap: 10 },
  boxTitle: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, flexShrink: 1 },
  passHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rule: { height: StyleSheet.hairlineWidth },
  tick: { flexShrink: 0 },
  benefit: { flexDirection: 'row', gap: 10 },
  pill: { backgroundColor: '#14151A', borderRadius: RADII.pill, paddingHorizontal: 12, paddingVertical: 4 },
  pillLabel: { fontFamily: 'Figtree 600', fontSize: TYPE_RAMP.bodySmall.fontSize },
  link: { minHeight: 44, justifyContent: 'center' },
  group: { gap: 12 },
  plan: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    gap: 12,
    minHeight: 60,
    padding: 14,
    borderRadius: RADII.md,
    borderWidth: 2,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: RADII.pill,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 10, height: 10, borderRadius: RADII.pill },
  planLabel: { fontFamily: 'Figtree 600', fontSize: TYPE_RAMP.body.fontSize },
  price: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, marginLeft: 'auto' },
});
