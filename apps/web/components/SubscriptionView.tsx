"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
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
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { DeleteAccountModal, DeleteAllShowsModal } from "@/components/preferences/DeleteModals";
import { trpc } from "@/lib/trpc";
import "@/components/preferences/settings.css";

const STATEMENT_NOTE =
  "Payments are handled by Link, a Stripe company. Your statement will show LINK.COM.";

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
}: {
  paywall?: boolean;
  confirming?: boolean;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [period, setPeriod] = useState<SubscriptionPeriod>("monthly");
  const [deleting, setDeleting] = useState<"shows" | "account" | null>(null);
  const { data: status } = trpc.subscription.status.useQuery(undefined, {
    // It may have been bought or cancelled on the phone since.
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const subscribe = trpc.subscription.testSubscribe.useMutation({
    // Also after a refusal: it may have been bought on the phone meanwhile.
    onSettled: () => utils.subscription.status.invalidate(),
  });
  const testEvent = trpc.subscription.testEvent.useMutation({
    onSuccess: async () => {
      await utils.subscription.status.invalidate();
      // The app's layout decides again whether this account may be here.
      router.refresh();
    },
  });
  const leave = { onSuccess: ({ url }: { url: string }) => window.location.assign(url) };
  const checkout = trpc.subscription.checkout.useMutation({
    ...leave,
    onError: () => utils.subscription.status.invalidate(),
  });
  const manage = trpc.subscription.manage.useMutation(leave);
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

  const { offer } = status;
  const busy = [subscribe, testEvent, checkout, manage].some((m) => m.isPending);
  const failed = checkout.error ?? manage.error;
  const paysStripe = status.stores.includes("stripe") && !status.pretend;
  const notice = confirming ? null : subscriptionNotice(status);
  const [title, intro] = confirming
    ? [
        "Payment received",
        slow
          ? "This is taking longer than usual. Don't pay again: you can close this page, and your account opens as soon as the payment is confirmed."
          : "Opening your account, which can take a minute. There's no need to pay again.",
      ]
    : paywall
      ? [
          "Subscribe to Showbook",
          "Log every show you see, keep the photos and setlists, and hear when the artists and venues you follow announce something.",
        ]
      : ["Subscription", subscriptionSummary(status)];
  const storeNote = subscriptionStoreNote(status);
  const canBuy = needsSubscription(status) && !confirming;
  const prices: { period: SubscriptionPeriod; usd: number }[] = [
    { period: "monthly", usd: offer.monthlyUsd },
    ...(offer.yearlyUsd === null ? [] : [{ period: "yearly" as const, usd: offer.yearlyUsd }]),
  ];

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

      {notice && (
        <p className="set-note" role="status" data-testid="subscription-notice">
          {notice}
        </p>
      )}

      {storeNote && <p className="set-note">{storeNote}</p>}

      {failed && (
        <p className="set-note" role="alert">
          {failed.data?.code === "CONFLICT"
            ? failed.message
            : failed.data?.code === "TOO_MANY_REQUESTS"
              ? "You've opened this page many times. Try again in 10 minutes."
              : checkout.error
                ? "Couldn't open the payment page. Nothing was charged. Try again in a minute."
                : "Couldn't open your subscription on Stripe. Try again in a minute."}
        </p>
      )}

      {paysStripe && (
        <div className="set-actions">
          <Button variant="accent" disabled={busy} onClick={() => manage.mutate()}>
            {status.state === "payment_problem" ? "Update payment method" : "Manage subscription"}
          </Button>
          <p className="set-note">{STATEMENT_NOTE}</p>
        </div>
      )}

      {canBuy && (
        <section className="dbk-card set-card" aria-label="Subscribe">
          <fieldset className="set-prices">
            <legend className="sr-only">Price</legend>
            {prices.map((price) => (
              <label key={price.period} className="set-prices__option">
                <input
                  type="radio"
                  name="period"
                  checked={period === price.period}
                  onChange={() => setPeriod(price.period)}
                />
                {subscriptionPrice(price.usd, price.period)}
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
            onClick={() =>
              status.webCheckout
                ? checkout.mutate({ period })
                : subscribe.mutate({ period, store: "stripe" })
            }
          >
            {subscribeLabel(offer)}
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
          <p className="set-note">
            Test mode: nothing is charged.{status.webCheckout && " Pay with one of Stripe's test cards."}
          </p>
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
          <Button variant="soft" size="sm" onClick={() => signOut({ callbackUrl: "/signin" })}>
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
