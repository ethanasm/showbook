"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Ticket, X } from "lucide-react";
import {
  canSubscribe,
  passWhen,
  planChoice,
  planNotice,
  PLAN_WORDS,
  proLine,
  reviewLabel,
  type PlanStatus,
  type SubscriptionPeriod,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { ShowbookMark } from "@/components/design-system";
import { FOLLOWS, passHref, PRO, RESTORE } from "@/components/pro-parts";
import { trpc } from "@/lib/trpc";
import "@/components/preferences/settings.css";
import "./pro-paywall.css";

/**
 * Showbook Pro: the free pass, Free Logbook and the prices, on one screen. For
 * an account without Pro while Free, Pass and Pro apply, which isn't on the
 * live site. Nothing is bought here: the button leads to the review.
 * `showId` is the show it was opened from.
 * Phone twin: `apps/mobile/components/ProPaywall.tsx`.
 */
export function ProPaywall({ plan, showId }: { plan: PlanStatus; showId?: string }) {
  const { subscription } = plan;
  const { offer } = subscription;
  const [picked, setPicked] = useState<SubscriptionPeriod>("yearly");
  const period = offer.yearly === null ? "monthly" : picked;
  const shows = trpc.pass.shows.useQuery(undefined, { enabled: plan.passAvailable && showId !== undefined });
  const show = shows.data?.find(({ id }) => id === showId);
  const notice = planNotice(subscription);
  const away = showId ? `/shows/${showId}` : "/preferences";

  return (
    <div className="set-page pro pro--bare pro-offer" data-testid="pro-paywall">
      <header className="pro-bar">
        <ShowbookMark size={28} />
        <span className="pro-bar__name">showbook</span>
        <span className="pro-tag">PRO</span>
        <Link href={away} className="pro-close" aria-label="Close">
          <X size={20} aria-hidden />
        </Link>
      </header>
      <h1 className="pro-title">{PLAN_WORDS.title}</h1>
      {notice && <p className="pro-small">{notice}</p>}

      <div className="pro-offer__columns">
        <div className="pro-offer__side">
          {plan.passAvailable && (
            <section className="pro-card pro-card--gold" data-testid="pro-pass">
              <h2 className="pro-card__title">
                {PLAN_WORDS.passTitle}
                <Ticket size={22} aria-hidden />
              </h2>
              <p>{PLAN_WORDS.passRules}</p>
              <p>{show ? `For ${show.title} · ${passWhen(show)}` : PLAN_WORDS.passAny}</p>
              <Link href={passHref(show && { show: show.id })} className="pro-link">
                <ArrowRight size={18} aria-hidden />
                {PLAN_WORDS.passPreview}
              </Link>
            </section>
          )}
          {plan.pass && (
            <section className="pro-card pro-card--gold" data-testid="pro-pass-running">
              <h2 className="pro-card__title">
                {PLAN_WORDS.activeTitle}
                <Ticket size={22} aria-hidden />
              </h2>
              <p>
                {plan.pass.title} · {passWhen(plan.pass)}
              </p>
              <Link href={passHref({ show: plan.pass.id })} className="pro-link">
                <ArrowRight size={18} aria-hidden />
                View coverage
              </Link>
            </section>
          )}
          <section className="pro-card">
            <h2 className="pro-card__title">Free Logbook</h2>
            <p>{PLAN_WORDS.free}</p>
            {plan.followsOver > 0 && (
              <Link href={FOLLOWS} className="pro-link">
                <ArrowRight size={18} aria-hidden />
                {PLAN_WORDS.followsTitle}
              </Link>
            )}
          </section>
        </div>

        <section className="pro-sell" aria-labelledby="pro-sell">
          <h2 className="pro-sell__title" id="pro-sell">
            {PLAN_WORDS.proTitle}
          </h2>
          <p>{proLine(plan)}</p>
          {!canSubscribe(subscription) ? null : subscription.soldOnWeb ? (
            <>
              <fieldset className="pro-plans">
                <legend className="sr-only">Price</legend>
                {(["yearly", "monthly"] as const)
                  .filter((each) => each === "monthly" || offer.yearly !== null)
                  .map((each) => {
                    const { price, billed } = planChoice(offer, each);
                    return (
                      <label key={each} className="pro-plan">
                        <input
                          type="radio"
                          name="period"
                          checked={period === each}
                          onChange={() => setPicked(each)}
                        />
                        <span>
                          <strong>{price}</strong>
                          {billed}
                        </span>
                      </label>
                    );
                  })}
              </fieldset>
              <p>{PLAN_WORDS.renews}</p>
              <Button variant="accent" className="pro-wide" href={`${PRO}/review?plan=${period}`}>
                {reviewLabel(offer, period)}
              </Button>
            </>
          ) : (
            <p data-testid="subscription-not-sold">Not sold on our website in your country yet.</p>
          )}
          <Button variant="soft" className="pro-wide pro-outline" href={away}>
            {PLAN_WORDS.stay}
          </Button>
          <div className="pro-foot">
            <Link href={RESTORE} className="pro-link">
              {PLAN_WORDS.restoreTitle}
            </Link>
            <Link href="/terms" className="pro-link">
              Terms
            </Link>
            <Link href="/privacy" className="pro-link">
              Privacy
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
