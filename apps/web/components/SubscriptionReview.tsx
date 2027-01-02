"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CreditCard, ShieldCheck } from "lucide-react";
import {
  canSubscribe,
  reviewLines,
  subscribeLabel,
  SUBSCRIPTION_ACCOUNT_NOTE,
  subscriptionTerms,
  type SubscriptionPeriod,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { PRO, ProLine, ProNote, ProPage } from "@/components/pro-parts";
import { checkoutRefusal, STATEMENT_NOTE } from "@/lib/checkout-words";
import { rememberSubscribing } from "@/lib/new-subscriber";
import { trpc } from "@/lib/trpc";
import { useRefreshSubscription, useSubscription } from "@/lib/useSubscription";

/**
 * What is charged and when, before the payment page. Only while Free, Pass and
 * Pro apply. Phone twin: `ReviewStep` in `apps/mobile/components/ProPaywall.tsx`.
 */
export function SubscriptionReview({ period: asked }: { period: SubscriptionPeriod }) {
  const router = useRouter();
  const { status, plan } = useSubscription({ fresh: true });
  const refresh = useRefreshSubscription();
  // Also after a refusal: it may have been bought on the phone meanwhile.
  const subscribe = trpc.subscription.testSubscribe.useMutation({ meta: { errorToast: false }, onSettled: refresh });
  const checkout = trpc.subscription.checkout.useMutation({
    meta: { errorToast: false },
    onSuccess: ({ url }) => window.location.assign(url),
    onError: refresh,
  });
  // Back from the payment page, a browser may show this one as it was left.
  const { reset } = checkout;
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => event.persisted && reset();
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [reset]);
  // Bought, here or on the phone, or not for sale: that page says which.
  const done = status !== undefined && (!plan || !canSubscribe(status) || !status?.soldOnWeb);
  useEffect(() => {
    if (done) router.replace(PRO);
  }, [done, router]);
  if (!status || done) return null;

  const { offer } = status;
  const period = offer.yearly === null ? "monthly" : asked;
  const failed = checkout.error ?? subscribe.error;
  const now = new Date();
  return (
    <ProPage title="Review subscription" back={PRO} backLabel="Cancel" bare testId="pro-review">
      <section className="pro-card">
        <h2 className="pro-card__title">Showbook Pro</h2>
        <dl className="pro-lines">
          {reviewLines(offer, period, "web", now).map(({ label, value }) => (
            <ProLine key={label} label={label}>
              {value}
            </ProLine>
          ))}
        </dl>
        <div data-testid="subscription-terms">
          {subscriptionTerms(offer, period, "web", now).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </section>
      {status.testMode && (
        <ProNote icon={ShieldCheck} title="Test mode">
          Nothing is charged.
        </ProNote>
      )}
      {failed && (
        <p className="set-error" role="alert">
          {checkoutRefusal(failed)}
        </p>
      )}
      <Button
        variant="accent"
        className="pro-wide"
        icon={<CreditCard aria-hidden />}
        disabled={subscribe.isPending || checkout.isPending || checkout.isSuccess}
        onClick={() => {
          rememberSubscribing(status.email);
          if (status.webCheckout) checkout.mutate({ period });
          else subscribe.mutate({ period, store: "stripe" });
        }}
      >
        {subscribeLabel(offer, period)}
      </Button>
      <Button variant="soft" className="pro-wide" href={`${PRO}?checkout=cancelled`}>
        Cancel checkout
      </Button>
      <p className="pro-small">
        {status.email && <>For {status.email}. </>}
        {SUBSCRIPTION_ACCOUNT_NOTE} By subscribing you agree to the <Link href="/terms">terms</Link> and{" "}
        <Link href="/privacy">privacy policy</Link>.{status.webCheckout && ` ${STATEMENT_NOTE}`}
      </p>
    </ProPage>
  );
}
