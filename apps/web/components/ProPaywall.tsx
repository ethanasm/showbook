"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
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
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { ShowbookMark } from "@/components/design-system";
import { checkoutRefusal, STATEMENT_NOTE } from "@/lib/checkout-words";
import { rememberSubscribing } from "@/lib/new-subscriber";
import { trpc } from "@/lib/trpc";
import { useRefreshSubscription } from "@/lib/useSubscription";
import "@/components/preferences/settings.css";
import "./pro-paywall.css";

/**
 * Showbook Pro: the free pass, what Pro adds, and the prices. For an account
 * without Pro while Free, Pass and Pro apply, which isn't on the live site.
 * Phone twin: `apps/mobile/components/ProPaywall.tsx`.
 */
export function ProPaywall({ plan }: { plan: PlanStatus }) {
  const refresh = useRefreshSubscription();
  const { subscription } = plan;
  const { offer } = subscription;
  const [picked, setPicked] = useState<SubscriptionPeriod>("yearly");
  const period = offer.yearly === null ? "monthly" : picked;
  // Also after a refusal: it may have been bought on the phone meanwhile.
  const subscribe = trpc.subscription.testSubscribe.useMutation({ onSettled: refresh });
  const checkout = trpc.subscription.checkout.useMutation({
    onSuccess: ({ url }) => window.location.assign(url),
    onError: refresh,
  });
  // Kept here, so that what it says outlives the offer.
  const claim = trpc.pass.claim.useMutation({ onSettled: refresh });
  const claimed = useRef<HTMLHeadingElement>(null);
  const passId = plan.pass?.id;
  useEffect(() => {
    if (claim.isSuccess && passId) claimed.current?.focus();
  }, [claim.isSuccess, passId]);
  const busy = subscribe.isPending || checkout.isPending;
  const notice = planNotice(subscription);
  const failed = checkout.error ?? subscribe.error;

  return (
    <div className="set-page set-page--capped pro" data-testid="pro-paywall">
      <header className="pro-bar">
        <ShowbookMark size={26} />
        <span className="pro-bar__name">showbook</span>
        <span className="pro-pill">PRO</span>
        <Link href="/preferences" className="pro-close" aria-label="Close">
          <X size={20} aria-hidden />
        </Link>
      </header>
      <div className="set-head">
        <h1 className="set-title">{PLAN_WORDS.title}</h1>
        <p className="set-sub">{PLAN_WORDS.subtitle}</p>
      </div>
      {notice && <p className="set-note">{notice}</p>}

      {plan.pass && (
        <section className="pro-pass" aria-label={PLAN_WORDS.passTitle} data-testid="pro-pass-running">
          <h2 className="pro-pass__title" ref={claimed} tabIndex={-1}>
            Your free pass is on {plan.pass.title}
          </h2>
          <p>{passWhen(plan.pass)}</p>
          <p>{passCutoff(plan.pass)}</p>
        </section>
      )}
      {plan.passAvailable && (
        <PassOffer plan={plan} busy={claim.isPending} onUse={(showId) => claim.mutate({ showId })} />
      )}
      {claim.error && (
        <p className="set-error" role="alert">
          {claim.error.data?.code === "CONFLICT" || claim.error.data?.code === "BAD_REQUEST"
            ? claim.error.message
            : "That didn't go through. Try again in a minute."}
        </p>
      )}

      <section className="pro-card" aria-label="What you get">
        <p className="set-note">
          <strong>Free Logbook</strong> {PLAN_WORDS.free}
        </p>
        <h2 className="pro-card__title">Showbook Pro adds</h2>
        <ul className="pro-list">
          {proBenefits(plan).map((line) => (
            <li key={line}>
              <Check size={18} aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      </section>

      {!subscription.soldOnWeb ? (
        <p className="set-note" data-testid="subscription-not-sold">
          Not sold on our website in your country yet.
        </p>
      ) : (
        <section className="pro-buy" aria-label="Subscribe">
          <fieldset className="pro-plans">
            <legend className="sr-only">Price</legend>
            {offer.yearly !== null && (
              <PlanOption label="Yearly" checked={period === "yearly"} onPick={() => setPicked("yearly")}>
                {subscriptionPrice(offer, "yearly")}
              </PlanOption>
            )}
            <PlanOption label="Monthly" checked={period === "monthly"} onPick={() => setPicked("monthly")}>
              {subscriptionPrice(offer, "monthly")}
            </PlanOption>
          </fieldset>
          <div data-testid="subscription-terms">
            {subscriptionTerms(offer, period, "web", new Date()).map((line) => (
              <p key={line} className="set-note">
                {line}
              </p>
            ))}
          </div>
          {failed && (
            <p className="set-error" role="alert">
              {checkoutRefusal(failed)}
            </p>
          )}
          <Button
            variant="accent"
            className="pro-wide"
            disabled={busy}
            onClick={() => {
              rememberSubscribing(subscription.email);
              if (subscription.webCheckout) checkout.mutate({ period });
              else subscribe.mutate({ period, store: "stripe" });
            }}
          >
            {subscribeLabel(offer, period)}
          </Button>
          <p className="set-note">
            {subscription.email && <>For {subscription.email}. </>}
            {SUBSCRIPTION_ACCOUNT_NOTE} By subscribing you agree to the <Link href="/terms">terms</Link> and{" "}
            <Link href="/privacy">privacy policy</Link>.
          </p>
          {subscription.webCheckout && <p className="set-note">{STATEMENT_NOTE}</p>}
          {subscription.testMode && <p className="set-note">Test mode: nothing is charged.</p>}
        </section>
      )}
      <Link href="/preferences" className="set-link pro-stay">
        {PLAN_WORDS.stay}
      </Link>
    </div>
  );
}

function PlanOption({
  label,
  checked,
  onPick,
  children,
}: {
  label: string;
  checked: boolean;
  onPick: () => void;
  children: string;
}) {
  return (
    <label className="pro-plan">
      <input type="radio" name="period" checked={checked} onChange={onPick} />
      <span>{label}</span>
      <span className="pro-plan__price">{children}</span>
    </label>
  );
}

/** Opening it or picking a show uses nothing: only the last button does. */
function PassOffer({
  plan,
  busy,
  onUse,
}: {
  plan: PlanStatus;
  busy: boolean;
  onUse: (showId: string) => void;
}) {
  const select = useId();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<string | null>(null);
  const shows = trpc.pass.shows.useQuery(undefined, { enabled: open });
  const title = useRef<HTMLHeadingElement>(null);
  const show = shows.data?.find((each) => each.id === id) ?? shows.data?.[0];
  const lookalike = show && passLookalike(show, shows.data ?? []);

  return (
    <section className="pro-pass" aria-label={PLAN_WORDS.passTitle} data-testid="pro-pass">
      <div className="pro-pass__head">
        <h2 className="pro-pass__title" ref={title} tabIndex={-1}>{PLAN_WORDS.passTitle}</h2>
        <span className="pro-pill">No card required</span>
      </div>
      <p>{PLAN_WORDS.passIntro}</p>
      {!open && (
        <button
          type="button"
          className="pro-pass__open"
          onClick={() => {
            setOpen(true);
            // The button goes away.
            title.current?.focus();
          }}
        >
          Preview free pass
        </button>
      )}
      {open && shows.isLoading && <p role="status">Loading your shows…</p>}
      {open && shows.error && (
        <button type="button" className="pro-pass__open" onClick={() => void shows.refetch()}>
          Couldn&apos;t load your shows. Try again
        </button>
      )}
      {open && shows.data && !show && <p>{PLAN_WORDS.noShows}</p>}
      {open && shows.data && show && (
        <>
          <label htmlFor={select} className="pro-pass__label">
            Show
          </label>
          <select id={select} className="dbk-in" value={show.id} onChange={(e) => setId(e.target.value)}>
            {shows.data.map((each) => (
              <option key={each.id} value={each.id}>
                {passChoice(each)}
              </option>
            ))}
          </select>
          {/* The picker cuts off a long one. */}
          <p className="pro-pass__label">
            {show.title}, {passWhen(show)}
          </p>
          {lookalike && <p>{lookalike}</p>}
          <PassPreview show={show} plan={plan} busy={busy} onUse={() => onUse(show.id)} />
        </>
      )}
    </section>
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
}) {
  const benefits = passBenefits(show, plan);
  if (benefits.length === 0) return <p>{PLAN_WORDS.nothingExtra}</p>;
  return (
    <>
      <ul className="pro-list">
        {benefits.map((line) => (
          <li key={line}>
            <Check size={18} aria-hidden />
            {line}
          </li>
        ))}
      </ul>
      <p data-testid="pro-pass-cutoff" role="status">{passCutoff(show)}</p>
      <p>{PLAN_WORDS.once}</p>
      <Button variant="ink" className="pro-wide" disabled={busy} onClick={onUse}>
        Use my free pass on this show
      </Button>
    </>
  );
}
