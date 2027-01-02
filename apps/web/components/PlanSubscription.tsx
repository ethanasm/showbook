"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock3, CreditCard, RefreshCw, RotateCcw } from "lucide-react";
import {
  APPLE_SUBSCRIPTIONS_URL,
  planCard,
  PLAN_WORDS,
  subscriptionTestEvents,
  type PlanStatus,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { FOLLOWS, PRO, ProAnswer, ProNote, ProPage, ProRow, RESTORE } from "@/components/pro-parts";
import { TOO_MANY } from "@/lib/checkout-words";
import { trpc } from "@/lib/trpc";
import { useRefreshSubscription, useSubscription } from "@/lib/useSubscription";

/**
 * The subscription while Free, Pass and Pro apply, and the ways back from a
 * purchase that didn't finish. Phone twin: `apps/mobile/components/PlanSubscription.tsx`.
 */

const SETTINGS = "/preferences";

const Stay = () => (
  <Link href="/shows" className="pro-link">
    {PLAN_WORDS.stay}
  </Link>
);

/** What someone with Pro, or whose renewal failed, has and where to change it. */
export function PlanSubscription({
  plan,
  onWithdraw,
}: {
  plan: PlanStatus;
  /** Only while the law lets them, in the EU and UK. */
  onWithdraw?: () => void;
}) {
  const refresh = useRefreshSubscription();
  const manage = trpc.subscription.manage.useMutation({
    meta: { errorToast: false },
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const testEvent = trpc.subscription.testEvent.useMutation({ onSettled: refresh });
  const { subscription } = plan;
  const card = planCard(plan);
  // Stripe's page can't fix an Apple payment.
  const fixing = plan.stores.some(
    ({ store, state }) => store === "stripe" && (state === "unpaid" || state === "payment_problem"),
  );
  return (
    <ProPage title="Subscription" back={SETTINGS} testId="plan-subscription">
      <section className="pro-card">
        <h2 className="pro-card__title">{card.title}</h2>
        {card.text && <p className="pro-card__lead">{card.text}</p>}
        {card.warning && (
          <ProNote icon={CreditCard} title={card.warning.title} gold>
            {card.warning.detail}
          </ProNote>
        )}
        {card.manage.length > 0 && (
          <div>
            {card.manage.map(({ store, title, detail }) => (
              <ProRow
                key={store}
                icon={CreditCard}
                title={title}
                detail={subscription.pretend ? "A test subscription. Change it below." : detail}
                {...(subscription.pretend
                  ? {}
                  : store === "app_store"
                    ? { href: APPLE_SUBSCRIPTIONS_URL }
                    : { onClick: () => manage.mutate(), disabled: manage.isPending })}
              />
            ))}
          </div>
        )}
        {manage.error && (
          <p className="set-error" role="alert">
            {manage.error.data?.code === "TOO_MANY_REQUESTS"
              ? TOO_MANY
              : "Couldn't open your subscription on Stripe. Try again in a minute."}
          </p>
        )}
        {fixing && !subscription.pretend && <p>{PAY_NOTE}</p>}
        {plan.tier !== "pro" && (
          <Button variant="accent" className="pro-wide" href={`${PRO}?compare=1`}>
            Compare plans
          </Button>
        )}
      </section>
      <div className="pro-links">
        {plan.followsOver > 0 && (
          <Link href={FOLLOWS} className="pro-link">
            {PLAN_WORDS.followsTitle}
          </Link>
        )}
        <Link href={RESTORE} className="pro-link">
          {PLAN_WORDS.restoreTitle}
        </Link>
        {onWithdraw && (
          <button type="button" className="pro-link" onClick={onWithdraw}>
            Withdraw from contract here
          </button>
        )}
        <Link href={SETTINGS} className="pro-link">
          Account settings
        </Link>
      </div>
      {subscription.pretend && (
        <section className="pro-card" aria-label="Test subscription">
          <p>This is a test subscription and nothing is charged. Try what happens when:</p>
          <div className="set-actions">
            {subscriptionTestEvents(subscription.state).map(({ event, label }) => (
              <Button
                key={event}
                variant="soft"
                size="sm"
                disabled={testEvent.isPending}
                onClick={() => testEvent.mutate({ event })}
              >
                {label}
              </Button>
            ))}
          </div>
        </section>
      )}
    </ProPage>
  );
}

/** The words on Stripe's buttons. */
export const PAY_NOTE =
  'On Stripe\'s page, press your plan under "Active plans", then "Pay failed amount". Pick a card that works and press "Pay and save". Later payments use that card too.';

/** Back from the payment page without having bought anything. */
export function CheckoutLeft({ how }: { how: "cancelled" | "interrupted" }) {
  if (how === "cancelled")
    return (
      <ProPage title={PLAN_WORDS.cancelledTitle} back={PRO} testId="checkout-cancelled">
        <ProAnswer
          lead={PLAN_WORDS.cancelledLead}
          actions={
            <>
              <Button variant="accent" className="pro-wide" href="/shows">
                {PLAN_WORDS.stay}
              </Button>
              <Link href={PRO} className="pro-link">
                Review plans
              </Link>
            </>
          }
        >
          {PLAN_WORDS.cancelled}
        </ProAnswer>
      </ProPage>
    );
  return (
    <ProPage title={PLAN_WORDS.interruptedTitle} back={PRO} testId="checkout-interrupted">
      <ProAnswer
        lead={PLAN_WORDS.interruptedLead}
        actions={
          <>
            <Button variant="accent" className="pro-wide" href={PRO}>
              Review checkout
            </Button>
            <Stay />
          </>
        }
      >
        {PLAN_WORDS.interrupted}
      </ProAnswer>
    </ProPage>
  );
}

/** Paid, and not recorded yet. The server asks the payment provider again on each load. */
export function ConfirmingPurchase() {
  const router = useRouter();
  const [checks, setChecks] = useState(0);
  // Theirs don't slow ours down.
  const [ours, setOurs] = useState(0);
  const slow = ours >= 8;
  useEffect(() => {
    const again = setTimeout(
      () => {
        setChecks((n) => n + 1);
        setOurs((n) => n + 1);
        router.refresh();
      },
      slow ? 60_000 : 15_000,
    );
    return () => clearTimeout(again);
  }, [checks, slow, router]);
  return (
    <ProPage title={PLAN_WORDS.confirmingTitle} back={SETTINGS} testId="checkout-confirming">
      <section className="pro-card pro-answer">
        <ProNote icon={Clock3} title={PLAN_WORDS.confirmingLead}>
          {PLAN_WORDS.confirming}
        </ProNote>
        <p role="status">{checks > 0 ? `Not confirmed yet, checked ${checks === 1 ? "once" : `${checks} times`}. We keep checking while this page is open.` : ""}</p>
        <Button
          variant="accent"
          className="pro-wide"
          icon={<RefreshCw aria-hidden />}
          onClick={() => {
            setChecks((n) => n + 1);
            router.refresh();
          }}
        >
          Check purchase
        </Button>
        <Link href={SETTINGS} className="pro-link">
          Return to settings
        </Link>
      </section>
    </ProPage>
  );
}

/** Looks for a purchase on this account that Showbook doesn't know of. */
export function RestorePurchases() {
  const router = useRouter();
  const { plan } = useSubscription();
  const refresh = useRefreshSubscription();
  const [missing, setMissing] = useState(false);
  const restore = trpc.subscription.refresh.useMutation({
    meta: { errorToast: false },
    onSuccess: async ({ open }) => {
      await refresh();
      if (open) router.replace(PRO);
      else setMissing(true);
    },
  });
  // There is one, and its renewal failed: their page says so and how to fix it.
  const unpaid = missing && plan?.subscription.state === "unpaid";
  useEffect(() => {
    if (unpaid) router.replace(PRO);
  }, [unpaid, router]);
  if (!plan || unpaid) return null;
  if (missing)
    return (
      <ProPage title={PLAN_WORDS.notFoundTitle} back={PRO} testId="restore-none">
        <ProAnswer
          lead={PLAN_WORDS.notFoundLead}
          actions={
            <>
              <Button variant="accent" className="pro-wide" onClick={() => setMissing(false)}>
                Try again
              </Button>
              <Stay />
            </>
          }
        >
          {PLAN_WORDS.notFound}
        </ProAnswer>
      </ProPage>
    );
  return (
    <ProPage title={PLAN_WORDS.restoreTitle} back={PRO} testId="restore-purchases">
      <ProAnswer
        lead={PLAN_WORDS.restoreLead}
        actions={
          <>
            {restore.error && (
              <p className="set-error" role="alert">
                {restore.error.data?.code === "TOO_MANY_REQUESTS"
                  ? TOO_MANY
                  : "Couldn't check your purchases. Try again in a minute."}
              </p>
            )}
            <Button
              variant="accent"
              className="pro-wide"
              icon={<RotateCcw aria-hidden />}
              disabled={restore.isPending}
              onClick={() => restore.mutate()}
            >
              Check purchases
            </Button>
            <button type="button" className="pro-link" onClick={() => setMissing(true)}>
              No purchase found?
            </button>
          </>
        }
      >
        {PLAN_WORDS.restoreWeb}
      </ProAnswer>
    </ProPage>
  );
}
