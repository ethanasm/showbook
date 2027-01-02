"use client";

import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import { useDismissableFlag } from "@/lib/dismissable-flag";
import "./home.css";

export function useGetStartedDismissed() {
  return useDismissableFlag("showbook:get-started-dismissed");
}

/** One setup step; Home works out which are done from live data. */
export interface GetStartedStep {
  id: string;
  label: string;
  done: boolean;
  href: string;
}

/** The setup steps under Home's lists, until every one is done or it is dismissed. */
export function GetStartedCard({ steps, onDismiss }: { steps: GetStartedStep[]; onDismiss: () => void }) {
  const done = steps.filter((step) => step.done).length;
  return (
    <section
      className="hm-checklist"
      data-testid="get-started-card"
      aria-labelledby="get-started-card-title"
    >
      <div className="hm-checklist__head">
        <h2 id="get-started-card-title" className="hm-checklist__title">
          Get started
          {steps.length > 0 && (
            <span
              className="hm-checklist__progress"
              data-testid="get-started-progress"
            >
              {done} of {steps.length}
            </span>
          )}
        </h2>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss get started"
          className="hm-checklist__dismiss"
        >
          Dismiss
        </button>
      </div>
      <p className="hm-checklist__copy">
        A couple of steps and Showbook starts working for you.
      </p>
      <div className="hm-checklist__steps">
        {steps.map((s) =>
          s.done ? (
            <span
              key={s.id}
              data-testid={`get-started-step-${s.id}`}
              className="hm-step hm-step--done"
            >
              <span className="hm-step__mark" aria-hidden="true">
                <Check size={14} strokeWidth={3} />
              </span>
              <span className="hm-step__label">
                {s.label}
                <span className="sr-only"> (done)</span>
              </span>
            </span>
          ) : (
            <Link
              key={s.id}
              href={s.href}
              data-testid={`get-started-step-${s.id}`}
              className="hm-step"
            >
              <span className="hm-step__mark" aria-hidden="true" />
              <span className="hm-step__label">{s.label}</span>
              <ChevronRight
                size={18}
                className="hm-step__arrow"
                aria-hidden="true"
              />
            </Link>
          ),
        )}
      </div>
    </section>
  );
}
