"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  APPLE_SUBSCRIPTIONS_URL,
  canSubscribe,
  needsSubscription,
  planNotice,
  subscribeLabel,
  SUBSCRIPTION_ACCOUNT_NOTE,
  subscriptionNotice,
  subscriptionDay,
  subscriptionPrice,
  subscriptionRefund,
  subscriptionStoreNote,
  subscriptionSummary,
  subscriptionTerms,
  subscriptionTestEvents,
  type SubscriptionPeriod,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { CheckoutLeft, PAY_NOTE, PlanSubscription } from "@/components/PlanSubscription";
import { ProPaywall } from "@/components/ProPaywall";
import { DeleteAccountModal, DeleteAllShowsModal } from "@/components/preferences/DeleteModals";
import { checkoutRefusal, STATEMENT_NOTE, TOO_MANY } from "@/lib/checkout-words";
import { rememberSubscribing } from "@/lib/new-subscriber";
import { trpc } from "@/lib/trpc";
import { useRefreshSubscription, useSubscription } from "@/lib/useSubscription";
import "@/components/preferences/settings.css";

/**
 * The subscription: as the page an account that has to subscribe is held on
 * (`paywall`), and as the page behind the Settings row. Paying happens on
 * Stripe's pages. Where Stripe isn't set up, the buttons change a pretend
 * subscription instead. `confirming` is for a payment that is made but not
 * recorded yet.
 */
export function SubscriptionView({
  paywall = false,
  confirming = false,
  showId,
  left,
  compare = false,
}: {
  paywall?: boolean;
  confirming?: boolean;
  /** The show the plans were opened from. */
  showId?: string;
  /** How the payment page was left without buying. Only with plans. */
  left?: "cancelled" | "interrupted";
  /** Show the plans also to someone whose renewal failed. */
  compare?: boolean;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [period, setPeriod] = useState<SubscriptionPeriod>("monthly");
  const [deleting, setDeleting] = useState<"shows" | "account" | null>(null);
  const { status, plan } = useSubscription({ fresh: true });
  const refresh = useRefreshSubscription();
  const subscribe = trpc.subscription.testSubscribe.useMutation({
    // Also after a refusal: it may have been bought on the phone meanwhile.
    onSettled: refresh,
  });
  const testEvent = trpc.subscription.testEvent.useMutation({
    onSuccess: async () => {
      await refresh();
      // The app's layout decides again whether this account may be here.
      router.refresh();
    },
  });
  const leave = { onSuccess: ({ url }: { url: string }) => window.location.assign(url) };
  const checkout = trpc.subscription.checkout.useMutation({
    ...leave,
    onError: refresh,
  });
  const manage = trpc.subscription.manage.useMutation(leave);
  const paysStripe = status?.stores.includes("stripe") === true && !status.pretend;
  const paysApple = status?.stores.includes("app_store") === true && !status.pretend;
  // Its own request: it has to ask the payment provider.
  const withdrawal = trpc.subscription.withdrawal.useQuery(undefined, { enabled: paysStripe });
  const [withdrawing, setWithdrawing] = useState(false);
  const withdraw = trpc.subscription.withdraw.useMutation({
    onSuccess: refresh,
    // It may have gone through all the same, here or in another tab.
    onError: () => utils.subscription.invalidate(),
  });
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    // The server asks the payment provider again each time.
    const again = setInterval(() => router.refresh(), slow ? 60_000 : 15_000);
    const late = setTimeout(() => setSlow(true), 120_000);
    return () => {
      clearInterval(again);
      clearTimeout(late);
    };
  }, [confirming, slow, router]);
  // However it was opened: here, on the phone, or by switching the mode off.
  const open = paywall && status !== undefined && !needsSubscription(status);
  useEffect(() => {
    if (open) router.replace("/home");
  }, [open, router]);
  if (!status || open) return null;
  // Someone with a payment to fix, or one still coming in, buys nothing here.
  // After withdrawing, the page says what happens to the money first.
  if (plan && !confirming && !withdraw.data && !withdraw.error) {
    if (left && canSubscribe(status)) return <CheckoutLeft how={left} />;
    if (plan.tier !== "pro" && (canSubscribe(status) || compare)) return <ProPaywall plan={plan} showId={showId} />;
    // The right to withdraw, in the EU and UK, has its own words below.
    if (!withdrawing)
      return <PlanSubscription plan={plan} onWithdraw={withdrawal.data ? () => setWithdrawing(true) : undefined} />;
  }

  const { offer } = status;
  const busy = [subscribe, testEvent, checkout, manage, withdraw].some((m) => m.isPending);
  const failed = checkout.error ?? manage.error;
  const unpaid = status.state === "unpaid";
  // The state is the first store's: Stripe's page can't fix an Apple payment.
  const fixing =
    (unpaid || status.state === "payment_problem") && status.stores[0] === "stripe";
  const notice = plan ? planNotice(status) : subscriptionNotice(status);
  const [title, intro] = confirming
    ? [
        "Payment received",
        slow
          ? "This is taking longer than usual. Don't pay again: you can close this page, and your account opens as soon as the payment is confirmed."
          : "Opening your account, which can take a minute. There's no need to pay again.",
      ]
    : unpaid
      ? [subscriptionSummary(status), notice]
      : paywall
      ? [
          "Subscribe to Showbook",
          "Log every show you see, keep the photos and setlists, and hear when the artists and venues you follow announce something.",
        ]
      : ["Subscription", subscriptionSummary(status)];
  const storeNote = subscriptionStoreNote(status);
  // Not straight after withdrawing, where it would read as part of it.
  const canBuy = canSubscribe(status) && !confirming && !withdraw.data;
  const periods: SubscriptionPeriod[] =
    offer.yearly === null ? ["monthly"] : ["monthly", "yearly"];

  return (
    <div className="set-page set-page--capped" data-testid="subscription-page">
      <header className="set-head">
        {!paywall && (
          <p className="set-eyebrow">
            <Link href="/preferences">Settings</Link>
          </p>
        )}
        <h1 className="set-title">{title}</h1>
        <p className="set-sub" data-testid="subscription-summary">
          {intro}
        </p>
      </header>

      {notice && !confirming && !unpaid && (
        <p className="set-note" role="status" data-testid="subscription-notice">
          {notice}
        </p>
      )}

      {storeNote && <p className="set-note">{storeNote}</p>}
      {paysApple && (
        <div className="set-actions">
          <a href={APPLE_SUBSCRIPTIONS_URL} className="dbk-btn dbk-btn--soft">
            Manage subscription with Apple
          </a>
        </div>
      )}

      {failed && (
        <p className="set-note" role="alert">
          {checkout.error
            ? checkoutRefusal(checkout.error)
            : failed.data?.code === "CONFLICT"
              ? failed.message
              : failed.data?.code === "TOO_MANY_REQUESTS"
                ? TOO_MANY
                : "Couldn't open your subscription on Stripe. Try again in a minute."}
        </p>
      )}

      {paysStripe && (
        <div className="set-actions">
          <Button variant="accent" disabled={busy} onClick={() => manage.mutate()}>
            {fixing ? "Update payment method" : "Manage subscription"}
          </Button>
          {withdrawal.data && !withdrawing && !withdraw.data && (
            <Button variant="soft" disabled={busy} onClick={() => setWithdrawing(true)}>
              Withdraw from contract here
            </Button>
          )}
          {fixing && <p className="set-note">{PAY_NOTE}</p>}
          <p className="set-note">{STATEMENT_NOTE}</p>
          {withdrawal.error && (
            <p className="set-note" role="alert">
              Couldn&apos;t check whether you can still withdraw from the contract. Reload the page
              to try again.
            </p>
          )}
        </div>
      )}

      {paysStripe && withdrawal.data && withdrawing && !withdraw.data && (
        <section className="dbk-card set-card" aria-label="Withdraw from contract">
          <h2 className="set-card__title">Withdraw from contract?</h2>
          <p className="set-note">
            Your subscription ends now.{" "}
            {withdrawal.data.refund
              ? `You get your last payment back in full: ${subscriptionRefund(withdrawal.data.refund)}.`
              : "You haven't paid anything, so there is nothing to refund."}{" "}
            Your shows are kept. You can do this until {subscriptionDay(withdrawal.data.until)}.
          </p>
          <p className="set-note">
            To keep using Showbook until the end of the period you have, cancel under Manage
            subscription instead.
          </p>
          {withdraw.error && (
            <p className="set-note" role="alert">
              {withdraw.error.data?.code === "CONFLICT"
                ? withdraw.error.message
                : "That didn't go through. Try again in a minute."}{" "}
              You won&apos;t be refunded twice.
            </p>
          )}
          <div className="set-actions">
            <Button variant="danger" disabled={busy} onClick={() => withdraw.mutate()}>
              Confirm withdrawal
            </Button>
            <Button variant="soft" disabled={busy} onClick={() => setWithdrawing(false)}>
              Keep my subscription
            </Button>
          </div>
        </section>
      )}

      {/* Its own window is gone by then, and its message with it. */}
      {withdraw.error && !paysStripe && (
        <p className="set-note" role="status">
          You already withdrew from the contract, here or in another tab.
          {status.email && ` We're emailing a confirmation to ${status.email}.`}
        </p>
      )}

      {withdraw.data && (
        <section className="dbk-card set-card" role="status">
          <h2 className="set-card__title">You withdrew from the contract</h2>
          <p className="set-note">
            {withdraw.data.finished
              ? "Your subscription has ended."
              : "It is taking longer than usual. We'll end your subscription and send back what you paid. You don't have to do anything."}{" "}
            {!withdraw.data.finished
              ? null
              : withdraw.data.refund
              ? `${subscriptionRefund(withdraw.data.refund)} is on its way back to you, which can take 5 to 10 business days.`
              : withdraw.data.open
              ? "You had a payment that hasn't gone through. If it still does, we'll refund it and email you."
              : "Nothing was charged."}
            {status.email && ` We're emailing a confirmation to ${status.email}.`}
          </p>
        </section>
      )}

      {canBuy && !status.soldOnWeb && (
        <p className="set-note" data-testid="subscription-not-sold">
          Not sold on our website in your country yet.
        </p>
      )}

      {canBuy && status.soldOnWeb && (
        <section className="dbk-card set-card" aria-label="Subscribe">
          <fieldset className="set-prices">
            <legend className="sr-only">Price</legend>
            {periods.map((each) => (
              <label key={each} className="set-prices__option">
                <input
                  type="radio"
                  name="period"
                  checked={period === each}
                  onChange={() => setPeriod(each)}
                />
                {subscriptionPrice(offer, each)}
              </label>
            ))}
          </fieldset>
          <div data-testid="subscription-terms">
            {subscriptionTerms(offer, period, "web", new Date()).map((line) => (
              <p key={line} className="set-note">
                {line}
              </p>
            ))}
          </div>
          <Button
            variant="accent"
            disabled={busy}
            onClick={() => {
              rememberSubscribing(status.email);
              if (status.webCheckout) checkout.mutate({ period });
              else subscribe.mutate({ period, store: "stripe" });
            }}
          >
            {subscribeLabel(offer, period)}
          </Button>
          <p className="set-note">
            {status.email && (
              <>
                For <strong>{status.email}</strong>.{" "}
              </>
            )}
            {SUBSCRIPTION_ACCOUNT_NOTE} By subscribing you agree to the{" "}
            <Link href="/terms">terms</Link> and <Link href="/privacy">privacy policy</Link>.
          </p>
          {status.webCheckout && <p className="set-note">{STATEMENT_NOTE}</p>}
          {status.testMode && (
            <p className="set-note">
              Test mode: nothing is charged.{status.webCheckout && " Pay with one of Stripe's test cards."}
            </p>
          )}
        </section>
      )}

      {status.pretend && (
        <section className="dbk-card set-card" aria-label="Test subscription">
          <p className="set-note">
            This is a test subscription and nothing is charged. Try what happens when:
          </p>
          <div className="set-actions">
            {subscriptionTestEvents(status.state).map(({ event, label }) => (
              <Button
                key={event}
                variant="soft"
                size="sm"
                disabled={busy}
                onClick={() => testEvent.mutate({ event })}
              >
                {label}
              </Button>
            ))}
          </div>
        </section>
      )}

      {paywall && (
        <div className="set-actions">
          <Button variant="soft" size="sm" onClick={() => signOut({ callbackUrl: "/" })}>
            Sign out
          </Button>
          <a href="/api/account/export" download className="dbk-btn dbk-btn--soft dbk-btn--sm">
            Download your data
          </a>
          <Button variant="danger" size="sm" onClick={() => setDeleting("shows")}>
            Delete all shows…
          </Button>
          <Button variant="danger" size="sm" onClick={() => setDeleting("account")}>
            Delete account…
          </Button>
        </div>
      )}
      {deleting === "shows" && <DeleteAllShowsModal onClose={() => setDeleting(null)} />}
      {deleting === "account" && (
        <DeleteAccountModal userEmail={status.email ?? ""} onClose={() => setDeleting(null)} />
      )}
    </div>
  );
}
