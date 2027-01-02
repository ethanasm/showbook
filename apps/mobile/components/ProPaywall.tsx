/**
 * Showbook Pro: the free pass, Free Logbook and the prices on one screen, and
 * then the review of what is charged. For an account without Pro while Free,
 * Pass and Pro apply, which isn't on the live site. Nothing is bought before
 * the review's button. Web twins: `apps/web/components/ProPaywall.tsx` and
 * `SubscriptionReview.tsx`.
 */

import React from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  passWhen,
  planChoice,
  planNotice,
  PLAN_WORDS,
  proLine,
  reviewLabel,
  reviewLines,
  subscribeLabel,
  SUBSCRIPTION_ACCOUNT_NOTE,
  subscriptionTerms,
  type PlanStatus,
  type SubscriptionOffer,
  type SubscriptionPeriod,
} from '@showbook/shared';
import { appleOffer } from '@/lib/apple-purchases';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { ArrowRight, Clock3, CreditCard, ShieldCheck, Ticket, X } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useLayout } from '@/lib/responsive';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useRefreshSubscription } from '@/lib/useSubscription';
import { BrandMark } from './BrandMark';
import { LegalLink } from './LegalLink';
import { ProButton, ProCard, ProLine, ProLink, ProNote, ProStep, ProText } from './ProParts';
import { type ApplePurchase } from './useApplePurchase';

interface Choice {
  period: SubscriptionPeriod;
  offer: SubscriptionOffer;
}

export function ProPaywall({
  plan,
  apple,
  showId,
  onClose,
}: {
  plan: PlanStatus;
  apple: ApplePurchase;
  /** The show it was opened from. */
  showId?: string;
  onClose: () => void;
}): React.JSX.Element {
  const { online } = useNetwork();
  const [picked, setPicked] = React.useState<SubscriptionPeriod>('yearly');
  const [reviewing, setReviewing] = React.useState(false);
  const { subscription } = plan;
  const viaApple = subscription.appStoreKey !== null;
  const choices = (['yearly', 'monthly'] as const).flatMap((period): Choice[] => {
    if (!viaApple) return period === 'yearly' && subscription.offer.yearly === null ? [] : [{ period, offer: subscription.offer }];
    const sold = apple.plans?.[period];
    return sold ? [{ period, offer: appleOffer(subscription.offer, sold) }] : [];
  });
  // Apple may sell only one of them.
  const chosen = choices.find(({ period }) => period === picked) ?? choices[0];

  if (apple.waiting) {
    const approval = apple.waiting === 'approval';
    return (
      <ProStep title="Confirming purchase" onBack={onClose} testID="pro-confirming">
        <ProCard title={approval ? 'Waiting for approval' : 'Waiting for your store'} testID="subscription-waiting">
          <ProText size="body">
            {approval
              ? 'Pro starts once the purchase is approved, even if you go back to the plans.'
              : "Your current access stays in place. Check again without buying twice: it can take a few minutes."}
          </ProText>
          <ProButton
            label="Check purchase"
            onPress={apple.checkAgain}
            loading={apple.busy}
            disabled={apple.busy || !online}
            testID="subscription-check"
          />
          {approval ? (
            <ProLink label="Back to the plans" onPress={() => { setReviewing(false); apple.stopWaiting(); }} disabled={apple.busy} testID="subscription-stop-waiting" />
          ) : null}
          <ProLink label="Return to settings" onPress={onClose} testID="pro-close" />
        </ProCard>
      </ProStep>
    );
  }
  return (
    <>
      {/* Swiping back from the review would leave the plans too. */}
      <Stack.Screen options={{ gestureEnabled: !(reviewing && chosen) }} />
      {reviewing && chosen ? (
        <Review plan={plan} apple={apple} choice={chosen} viaApple={viaApple} onCancel={() => setReviewing(false)} />
      ) : (
        <Offer
          plan={plan}
          apple={apple}
          showId={showId}
          choices={choices}
          chosen={chosen}
          viaApple={viaApple}
          onPick={setPicked}
          onReview={() => setReviewing(true)}
          onClose={onClose}
        />
      )}
    </>
  );
}

function Offer({
  plan,
  apple,
  showId,
  choices,
  chosen,
  viaApple,
  onPick,
  onReview,
  onClose,
}: {
  plan: PlanStatus;
  apple: ApplePurchase;
  showId?: string;
  choices: Choice[];
  chosen: Choice | undefined;
  viaApple: boolean;
  onPick: (period: SubscriptionPeriod) => void;
  onReview: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { online } = useNetwork();
  const wide = useLayout().breakpoint === 'tablet';
  const shows = trpc.pass.shows.useQuery(undefined, {
    enabled: online && plan.passAvailable && showId !== undefined,
  });
  const show = shows.data?.find(({ id }) => id === showId);
  const openPass = (id?: string) => router.push(id ? { pathname: '/pass', params: { show: id } } : '/pass');
  const notice = planNotice(plan.subscription);
  const android = Platform.OS === 'android';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }} testID="pro-paywall">
      <ScrollView contentContainerStyle={{ paddingBottom: 16 + insets.bottom }}>
        <View testID="content-column" style={[styles.page, { maxWidth: wide ? 1040 : 640 }]}>
          <View style={styles.bar}>
            <BrandMark size={34} />
            <Text style={[styles.name, { color: colors.ink }]}>showbook</Text>
            <View style={[styles.tag, { backgroundColor: colors.accent }]}>
              <Text style={[styles.tagLabel, { color: colors.accentText }]}>PRO</Text>
            </View>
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
          <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
            {PLAN_WORDS.title}
          </Text>
          {notice ? <ProText>{notice}</ProText> : null}

          <View style={wide ? styles.columns : styles.stack}>
            <View style={[styles.stack, wide && styles.column]}>
              {plan.passAvailable ? (
                <ProCard title={PLAN_WORDS.passTitle} icon={Ticket} gold testID="pro-pass">
                  <ProText>{PLAN_WORDS.passRules}</ProText>
                  <ProText>{show ? `For ${show.title} · ${passWhen(show)}` : PLAN_WORDS.passAny}</ProText>
                  <ProLink
                    label={PLAN_WORDS.passPreview}
                    icon={ArrowRight}
                    onPress={() => openPass(show?.id)}
                    testID="pro-pass-preview"
                  />
                </ProCard>
              ) : null}
              {plan.pass ? (
                <ProCard title={PLAN_WORDS.activeTitle} icon={Ticket} gold testID="pro-pass-running">
                  <ProText>
                    {plan.pass.title} · {passWhen(plan.pass)}
                  </ProText>
                  <ProLink
                    label="View coverage"
                    icon={ArrowRight}
                    onPress={() => openPass(plan.pass!.id)}
                    testID="pro-pass-coverage"
                  />
                </ProCard>
              ) : null}
              <ProCard title="Free Logbook">
                <ProText>{PLAN_WORDS.free}</ProText>
              </ProCard>
            </View>

            <View style={[styles.stack, wide && styles.column]}>
              <View>
                <Text accessibilityRole="header" style={[styles.section, { color: colors.ink }]}>
                  {PLAN_WORDS.proTitle}
                </Text>
                <ProText>{proLine(plan)}</ProText>
              </View>
              {/* There is no Google Play payment, so Android must not offer one. */}
              {android || (!viaApple && !plan.subscription.testMode) ? (
                <ProText testID="subscription-not-sold">
                  {android ? "You can't subscribe in the Android app." : "You can't subscribe in the iPhone app yet."}
                </ProText>
              ) : chosen ? (
                <>
                  <View accessibilityRole="radiogroup" style={styles.stack}>
                    {choices.map((each) => (
                      <PriceRow
                        key={each.period}
                        choice={each}
                        on={each.period === chosen.period}
                        onPress={() => onPick(each.period)}
                      />
                    ))}
                  </View>
                  <ProText>{PLAN_WORDS.renews}</ProText>
                  <ProButton label={reviewLabel(chosen.offer, chosen.period)} onPress={onReview} testID="pro-review-button" />
                </>
              ) : (
                <>
                  <ProText testID="subscription-no-prices">
                    {apple.problem === 'old_app'
                      ? 'Update Showbook in the App Store to subscribe.'
                      : apple.problem
                        ? "Couldn't load the prices from the App Store."
                        : 'Loading prices…'}
                  </ProText>
                  {apple.problem === 'failed' ? (
                    <ProButton label="Try again" variant="secondary" onPress={apple.reload} disabled={apple.busy || !online} />
                  ) : null}
                </>
              )}
              <ProButton label={PLAN_WORDS.stay} outline onPress={onClose} testID="pro-stay" />
              <View style={styles.foot}>
                {viaApple && apple.problem !== 'old_app' ? (
                  <ProLink
                    label="Restore purchases"
                    small
                    onPress={apple.restore}
                    disabled={apple.busy || !online}
                    testID="subscription-restore"
                  />
                ) : null}
                <View style={styles.legal}>
                  <Text style={[styles.legalText, { color: colors.accentStrong }]}>
                    <LegalLink path="/terms" label="Terms" color={colors.accentStrong} /> &{' '}
                    <LegalLink path="/privacy" label="privacy" color={colors.accentStrong} />
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function PriceRow({ choice, on, onPress }: { choice: Choice; on: boolean; onPress: () => void }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { price, billed } = planChoice(choice.offer, choice.period);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${price}, ${billed}`}
      testID={`pro-${choice.period}`}
      style={[
        styles.plan,
        {
          backgroundColor: on ? colors.accentFaded : 'transparent',
          borderColor: on ? colors.accentStrong : colors.muted,
          borderWidth: on ? 2 : 1,
          // The thicker border must not move what is inside.
          padding: on ? 9 : 10,
        },
      ]}
    >
      <View style={[styles.radio, { borderColor: on ? colors.accentStrong : colors.muted, borderWidth: on ? 7 : 1.5 }]} />
      <View style={styles.planText}>
        <Text style={[styles.price, { color: colors.ink }]}>{price}</Text>
        <ProText>{billed}</ProText>
      </View>
    </Pressable>
  );
}

/** What is charged and when. Apple's own sheet, where there is one, comes after the button. */
function Review({
  plan,
  apple,
  choice: { period, offer },
  viaApple,
  onCancel,
}: {
  plan: PlanStatus;
  apple: ApplePurchase;
  choice: Choice;
  viaApple: boolean;
  onCancel: () => void;
}): React.JSX.Element {
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const refresh = useRefreshSubscription();
  const subscribe = trpc.subscription.testSubscribe.useMutation({
    onSettled: refresh,
    onError: (err) => showToast({ kind: 'error', text: toUserMessage(err, "Couldn't change that") }),
  });
  const { colors } = useTheme().tokens;
  // It takes the place of the plans, so nothing else says that it opened.
  React.useEffect(() => AccessibilityInfo.announceForAccessibility('Review subscription'), []);
  const { subscription } = plan;
  const busy = subscribe.isPending || apple.busy;
  const now = new Date();
  const lines = reviewLines(offer, period, 'iphone', now);
  return (
    <ProStep title="Review subscription" onBack={onCancel} backLabel="Cancel" testID="pro-review">
      <ProCard title="Showbook Pro">
        <View>
          {lines.map(({ label, value }, index) => (
            <ProLine key={label} label={label} value={value} last={index === lines.length - 1} />
          ))}
        </View>
        <View testID="subscription-terms">
          {subscriptionTerms(offer, period, 'iphone', now).map((line) => (
            <ProText key={line}>{line}</ProText>
          ))}
        </View>
      </ProCard>
      {subscription.testMode ? (
        <ProNote icon={ShieldCheck} title="Test mode">
          Nothing is charged.
        </ProNote>
      ) : null}
      {online ? null : <ProNote icon={Clock3} title="Available when online" />}
      <ProButton
        label={subscribeLabel(offer, period)}
        leftIcon={<CreditCard size={18} color={colors.accentText} strokeWidth={2} />}
        onPress={() => {
          if (viaApple) apple.subscribe(period);
          else subscribe.mutate({ period, store: 'app_store' });
        }}
        loading={busy}
        disabled={busy || !online}
        testID="subscribe-button"
      />
      <ProButton label="Cancel checkout" variant="secondary" onPress={onCancel} disabled={busy} testID="pro-cancel-checkout" />
      <ProText>
        {subscription.email ? `For ${subscription.email}. ` : ''}
        {SUBSCRIPTION_ACCOUNT_NOTE} By subscribing you agree to the <LegalLink path="/terms" label="terms" /> and the{' '}
        <LegalLink path="/privacy" label="privacy policy" />.
      </ProText>
    </ProStep>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', alignSelf: 'center', paddingHorizontal: 20, gap: 10 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  name: { fontFamily: 'Figtree 800', fontSize: 22, letterSpacing: -0.9 },
  tag: { borderRadius: RADII.pill, paddingHorizontal: 9, paddingVertical: 4 },
  tagLabel: { fontFamily: 'Figtree 800', fontSize: 11, letterSpacing: 0.7 },
  close: {
    marginLeft: 'auto',
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...TYPE_RAMP.screenTitle, letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035 },
  section: { fontFamily: 'Figtree 800', fontSize: 20, lineHeight: 26, letterSpacing: -0.5 },
  stack: { gap: 10 },
  columns: { flexDirection: 'row', gap: 48, paddingTop: 8 },
  column: { flex: 1 },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, borderRadius: RADII.md },
  planText: { flexShrink: 1 },
  radio: { width: 22, height: 22, borderRadius: RADII.pill, marginLeft: 6 },
  price: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 20 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 16 },
  legal: { minHeight: 44, justifyContent: 'center' },
  legalText: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 20 },
});
