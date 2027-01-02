/**
 * The subscription while Free, Pass and Pro apply: the plans, what someone with
 * Pro has, and the ways back from a purchase that didn't finish. Web twin:
 * `apps/web/components/PlanSubscription.tsx`.
 */

import React from 'react';
import { AccessibilityInfo, Linking, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  APPLE_SUBSCRIPTIONS_URL,
  canSubscribe,
  planCard,
  PLAN_WORDS,
  subscriptionTestEvents,
  type PlanStatus,
} from '@showbook/shared';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { Clock3, CreditCard, RefreshCw, RotateCcw } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { useRefreshSubscription } from '@/lib/useSubscription';
import { ProPaywall } from './ProPaywall';
import { ProButton, ProCard, ProLink, ProNote, ProRow, ProStep, ProText } from './ProParts';
import type { ApplePurchase } from './useApplePurchase';

interface Props {
  plan: PlanStatus;
  apple: ApplePurchase;
  /** The show the plans were opened from. */
  showId?: string;
  onClose: () => void;
}

export function PlanSubscription({ plan, apple, showId, onClose }: Props): React.JSX.Element {
  const [view, setView] = React.useState<'plans' | 'restore' | 'help' | 'cancelled' | null>(null);
  const { outcome, clearOutcome } = apple;
  const missing = outcome === 'not_found' || view === 'help';
  // There is one, and its renewal failed: their page says so and how to fix it.
  const unpaid = missing && plan.subscription.state === 'unpaid';
  React.useEffect(() => {
    if (outcome !== 'open' && !unpaid) return;
    setView(null);
    clearOutcome();
  }, [outcome, unpaid, clearOutcome]);
  const go = (next: typeof view) => {
    clearOutcome();
    setView(next);
  };
  const buying = plan.tier !== 'pro' && canSubscribe(plan.subscription);

  if (apple.waiting) return <Confirming apple={apple} onClose={onClose} />;
  if (missing && !unpaid) {
    return (
      <Answer
        title={PLAN_WORDS.notFoundTitle}
        lead={PLAN_WORDS.notFoundLead}
        text={PLAN_WORDS.notFound}
        button="Try again"
        onPress={() => go('restore')}
        link={PLAN_WORDS.stay}
        onLink={onClose}
        onBack={() => go(null)}
        testID="restore-none"
      />
    );
  }
  if (view === 'restore') return <Restore apple={apple} onBack={() => go(null)} onHelp={() => go('help')} />;
  if (buying && (outcome === 'cancelled' || view === 'cancelled')) {
    return (
      <Answer
        title={PLAN_WORDS.cancelledTitle}
        lead={PLAN_WORDS.cancelledLead}
        text={PLAN_WORDS.cancelled}
        button={PLAN_WORDS.stay}
        onPress={onClose}
        link="Review plans"
        onLink={() => go(null)}
        onBack={() => go(null)}
        testID="checkout-cancelled"
      />
    );
  }
  if (buying && outcome === 'interrupted') {
    return (
      <Answer
        title={PLAN_WORDS.interruptedTitle}
        lead={PLAN_WORDS.interruptedLead}
        text={PLAN_WORDS.interrupted}
        button="Review checkout"
        onPress={() => go(null)}
        link={PLAN_WORDS.stay}
        onLink={onClose}
        onBack={() => go(null)}
        testID="checkout-interrupted"
      >
        {/* Apple can fail after taking the money. */}
        <ProLink label="Charged anyway? Restore purchases" onPress={() => go('restore')} testID="interrupted-restore" />
      </Answer>
    );
  }
  if (buying || view === 'plans') {
    return (
      <ProPaywall
        plan={plan}
        apple={apple}
        showId={showId}
        onClose={buying ? onClose : () => go(null)}
        onCancelled={() => go('cancelled')}
        onRestore={() => go('restore')}
      />
    );
  }
  return <Current plan={plan} onClose={onClose} onCompare={() => go('plans')} onRestore={() => go('restore')} />;
}

/** These take the place of another step, so nothing else says that they opened. */
function useAnnounce(title: string): void {
  React.useEffect(() => AccessibilityInfo.announceForAccessibility(title), [title]);
}

/** One thing to know and what to do about it. */
function Answer({
  title,
  lead,
  text,
  button,
  onPress,
  link,
  onLink,
  onBack,
  testID,
  children,
}: {
  title: string;
  lead: string;
  text: string;
  button: string;
  onPress: () => void;
  link: string;
  onLink: () => void;
  onBack: () => void;
  testID: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  useAnnounce(title);
  return (
    <ProStep title={title} onBack={onBack} testID={testID}>
      <ProCard title={lead} roomy>
        <ProText size="body">{text}</ProText>
        <ProButton label={button} onPress={onPress} testID={`${testID}-button`} />
        <ProLink label={link} onPress={onLink} testID={`${testID}-link`} />
        {children}
      </ProCard>
    </ProStep>
  );
}

function Confirming({ apple, onClose }: { apple: ApplePurchase; onClose: () => void }): React.JSX.Element {
  const { online } = useNetwork();
  const { colors } = useTheme().tokens;
  const approval = apple.waiting === 'approval';
  useAnnounce(PLAN_WORDS.confirmingTitle);
  return (
    <ProStep title={PLAN_WORDS.confirmingTitle} onBack={onClose} testID="pro-confirming">
      <ProCard roomy>
        <ProNote
          icon={Clock3}
          title={approval ? 'Waiting for approval' : PLAN_WORDS.confirmingLead}
          testID="subscription-waiting"
        >
          {approval ? 'Pro starts once the purchase is approved, even if you go back to the plans.' : PLAN_WORDS.confirming}
        </ProNote>
        <ProButton
          label="Check purchase"
          leftIcon={<RefreshCw size={18} color={colors.accentText} strokeWidth={2} />}
          onPress={apple.checkAgain}
          loading={apple.busy}
          disabled={apple.busy || !online}
          testID="subscription-check"
        />
        {approval ? (
          <ProLink
            label="Back to the plans"
            onPress={apple.stopWaiting}
            disabled={apple.busy}
            testID="subscription-stop-waiting"
          />
        ) : null}
        <ProLink label="Return to settings" onPress={onClose} testID="pro-close" />
      </ProCard>
    </ProStep>
  );
}

function Restore({
  apple,
  onBack,
  onHelp,
}: {
  apple: ApplePurchase;
  onBack: () => void;
  onHelp: () => void;
}): React.JSX.Element {
  const { online } = useNetwork();
  const { colors } = useTheme().tokens;
  useAnnounce(PLAN_WORDS.restoreTitle);
  return (
    <ProStep title={PLAN_WORDS.restoreTitle} onBack={onBack} testID="restore-purchases">
      <ProCard title={PLAN_WORDS.restoreLead} roomy>
        <ProText size="body">{PLAN_WORDS.restore}</ProText>
        {online ? null : <ProNote icon={Clock3} title="Available when online" />}
        <ProButton
          label="Check purchases"
          leftIcon={<RotateCcw size={18} color={colors.accentText} strokeWidth={2} />}
          onPress={apple.restore}
          loading={apple.busy}
          disabled={apple.busy || !online}
          testID="restore-check"
        />
        <ProLink label="No purchase found?" onPress={onHelp} testID="restore-help" />
      </ProCard>
    </ProStep>
  );
}

/** What someone with Pro, or whose renewal failed, has and where to change it. */
function Current({
  plan,
  onClose,
  onCompare,
  onRestore,
}: {
  plan: PlanStatus;
  onClose: () => void;
  onCompare: () => void;
  onRestore: () => void;
}): React.JSX.Element {
  const router = useRouter();
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const refresh = useRefreshSubscription();
  const testEvent = trpc.subscription.testEvent.useMutation({
    onSettled: refresh,
    onError: (err) => showToast({ kind: 'error', text: toUserMessage(err, "Couldn't change that") }),
  });
  const { subscription } = plan;
  const card = planCard(plan);
  const openApple = () =>
    void Linking.openURL(APPLE_SUBSCRIPTIONS_URL).catch(() =>
      showToast({ kind: 'error', text: "Couldn't open Apple's page" }),
    );
  return (
    <ProStep title="Subscription" onBack={onClose} testID="plan-subscription">
      <ProCard title={card.title}>
        {card.text ? <ProText size="body">{card.text}</ProText> : null}
        {card.warning ? (
          <ProNote icon={CreditCard} title={card.warning.title} gold>
            {card.warning.detail}
          </ProNote>
        ) : null}
        <View>
          {card.manage.map(({ store, title, detail }, index) => {
            const apple = store === 'app_store' && !subscription.pretend;
            return (
              <ProRow
                key={store}
                icon={CreditCard}
                title={title}
                first={index === 0}
                // Apple doesn't let the app lead to paying anywhere else.
                detail={
                  subscription.pretend
                    ? 'A test subscription. Change it below.'
                    : apple
                      ? detail
                      : 'You subscribed on the website. Change it there, under Settings.'
                }
                onPress={apple ? openApple : undefined}
                testID={`manage-${store}`}
              />
            );
          })}
        </View>
        {plan.tier !== 'pro' ? <ProButton label="Compare plans" onPress={onCompare} testID="compare-plans" /> : null}
      </ProCard>
      <View style={{ paddingLeft: 4, gap: 4 }}>
        {plan.followsOver > 0 ? (
          <ProLink label={PLAN_WORDS.followsTitle} onPress={() => router.push('/active-follows')} testID="pro-follows" />
        ) : null}
        <ProLink label={PLAN_WORDS.restoreTitle} onPress={onRestore} testID="subscription-restore" />
        <ProLink label="Account settings" onPress={() => router.navigate('/me')} testID="account-settings" />
      </View>
      {card.manage.some(({ store }) => store === 'app_store') && !subscription.pretend ? (
        <ProText>For a refund, open Purchase History in your Apple Account.</ProText>
      ) : null}
      {subscription.pretend ? (
        <ProCard>
          <ProText>This is a test subscription and nothing is charged. Try what happens when:</ProText>
          {subscriptionTestEvents(subscription.state).map(({ event, label }) => (
            <ProButton
              key={event}
              label={label}
              variant="secondary"
              onPress={() => testEvent.mutate({ event })}
              disabled={testEvent.isPending || !online}
              testID={`subscription-test-${event}`}
            />
          ))}
        </ProCard>
      ) : null}
    </ProStep>
  );
}
