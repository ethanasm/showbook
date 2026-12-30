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

/**
 * The subscription: as the page an account that has to subscribe is held on
 * (`paywall`), and as the page behind the Settings row. No payment provider
 * is connected, so the buttons change a test subscription.
 */
export function SubscriptionView({ paywall = false }: { paywall?: boolean }) {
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
  // However it was opened: here, on the phone, or by switching the mode off.
  const open = paywall && status !== undefined && !needsSubscription(status);
  useEffect(() => {
    if (open) router.replace("/home");
  }, [open, router]);
  if (!status || open) return null;

  const { offer } = status;
  const busy = subscribe.isPending || testEvent.isPending;
  const notice = subscriptionNotice(status);
  const storeNote = subscriptionStoreNote(status);
  const canBuy = needsSubscription(status);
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
        <h1 className="set-title">{paywall ? "Subscribe to Showbook" : "Subscription"}</h1>
        <p className="set-sub" data-testid="subscription-summary">
          {paywall
            ? "Log every show you see, keep the photos and setlists, and hear when the artists and venues you follow announce something."
            : subscriptionSummary(status)}
        </p>
      </header>

      {notice && (
        <p className="set-note" role="status" data-testid="subscription-notice">
          {notice}
        </p>
      )}

      {storeNote && <p className="set-note">{storeNote}</p>}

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
          <Button variant="accent" disabled={busy} onClick={() => subscribe.mutate({ period, store: "stripe" })}>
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
          <p className="set-note">Test mode: nothing is charged.</p>
        </section>
      )}

      {!canBuy && status.sandbox && (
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
