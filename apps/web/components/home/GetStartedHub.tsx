"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, ChevronRight, Compass, ListMusic, Music, Plus } from "lucide-react";
import { useDismissableFlag } from "@/lib/dismissable-flag";
import { ArtistImportModal } from "@/components/preferences/ArtistImportModal";
import {
  withAccess,
  type AccessFeature,
  type MusicService,
} from "@/lib/account-access";
import "./home.css";

const STORAGE_KEY = "showbook:get-started-dismissed";

export function useGetStartedDismissed() {
  return useDismissableFlag(STORAGE_KEY);
}

type Variant = "expanded" | "card";

/**
 * One row of the Get Started checklist (card variant). Steps are
 * computed by the home view from live queries — the hub stays
 * presentational so it renders without a tRPC provider.
 */
export interface GetStartedStep {
  id: string;
  label: string;
  done: boolean;
  href: string;
}

interface Door {
  id: string;
  icon: ReactNode;
  title: string;
  subtitle: string;
  primary?: boolean;
  href?: string;
  onClick?: () => void;
  /** The per-account switch this door needs, if any. */
  feature?: AccessFeature;
}

/**
 * The Get started surfaces on Home (mockup C-Welcome).
 *
 * - `expanded`: the whole page for a user with no shows. The city
 *   question first (until they have a region), then up to four
 *   primary doors (imports and music services), then two secondary ones. A
 *   music-service door needs the service to be on for the account;
 *   without it, or before the caller knows, it is left out.
 * - `card`: the checklist above the dashboard once a show exists, until
 *   every step is done or it is dismissed.
 */
export function GetStartedHub({
  variant,
  onDismiss,
  steps,
  access = { gmail: false, spotify: false, appleMusic: false },
  cityPrompt,
}: {
  variant: Variant;
  onDismiss?: () => void;
  /** Checklist rows for the card variant; ignored by `expanded`. */
  steps?: GetStartedStep[];
  /**
   * The account's per-user switches; ignored by `card`. Only the
   * music-service doors are gated on it.
   */
  access?: Record<AccessFeature, boolean>;
  /** Asks for a city, above the doors; `expanded` only. Left out once set. */
  cityPrompt?: ReactNode;
}) {
  const [importFrom, setImportFrom] = useState<MusicService | null>(null);

  if (variant === "card") {
    const checklist = steps ?? [];
    const doneCount = checklist.filter((s) => s.done).length;
    return (
      <section
        className="hm-checklist"
        data-testid="get-started-card"
        aria-labelledby="get-started-card-title"
      >
        <div className="hm-checklist__head">
          <h2 id="get-started-card-title" className="hm-checklist__title">
            Get started
            {checklist.length > 0 && (
              <span
                className="hm-checklist__progress"
                data-testid="get-started-progress"
              >
                {doneCount} of {checklist.length}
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
          {checklist.map((s) =>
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

  const allDoors: Door[] = [
    {
      id: "gmail",
      icon: <Image src="/google-g.svg" alt="" width={22} height={22} />,
      title: "Import from Gmail",
      subtitle: "Finds your past shows in your ticket emails.",
      primary: true,
      href: "/shows?view=past&import=gmail",
    },
    {
      id: "setlistfm",
      icon: <ListMusic size={24} aria-hidden="true" />,
      title: "Import from setlist.fm",
      subtitle: "Pull every concert you've marked attended, with setlists.",
      primary: true,
      href: "/shows?view=past&import=setlistfm",
    },
    {
      id: "spotify",
      feature: "spotify",
      icon: <Music size={24} aria-hidden="true" />,
      title: "Follow your Spotify artists",
      subtitle: "Seeds Discover with their announcements. It won't add shows.",
      primary: true,
      onClick: () => setImportFrom("spotify"),
    },
    {
      id: "apple-music",
      feature: "appleMusic",
      icon: <Music size={24} aria-hidden="true" />,
      title: "Follow your Apple Music artists",
      subtitle: "Picks from your library. Seeds Discover; it won't add shows.",
      primary: true,
      onClick: () => setImportFrom("appleMusic"),
    },
    {
      id: "discover",
      icon: <Compass size={22} aria-hidden="true" />,
      title: "Find shows in Discover",
      subtitle: "See announcements from venues and artists you follow.",
      href: "/discover",
    },
    {
      id: "add",
      icon: <Plus size={22} aria-hidden="true" />,
      title: "Add a show manually",
      subtitle: "Log one you remember, or one you just bought tickets to.",
      href: "/add",
    },
  ];

  const doors = withAccess(allDoors, access, (d) => d.feature ?? null);
  const primaryDoors = doors.filter((d) => d.primary);

  const renderDoor = (d: Door) => {
    const cls = `hm-door${d.primary ? "" : " hm-door--row"}`;
    const content = (
      <>
        <span className="hm-door__icon">{d.icon}</span>
        <span className="hm-door__text">
          <span className="hm-door__title">{d.title}</span>
          <span className="hm-door__sub">{d.subtitle}</span>
        </span>
        <ArrowRight size={20} className="hm-door__arrow" aria-hidden="true" />
      </>
    );
    if (d.href) {
      return (
        <Link
          key={d.id}
          href={d.href}
          data-testid={`get-started-door-${d.id}`}
          className={cls}
        >
          {content}
        </Link>
      );
    }
    return (
      <button
        key={d.id}
        type="button"
        onClick={d.onClick}
        data-testid={`get-started-door-${d.id}`}
        className={cls}
        aria-haspopup="dialog"
      >
        {content}
      </button>
    );
  };

  return (
    <div className="hm-page hm-hub" data-testid="get-started-hub">
      <header>
        <p className="hm-hub__eyebrow">Get started</p>
        <h1 className="hm-title hm-hub__title">Build your showbook</h1>
        <p className="hm-hub__lede">
          {cityPrompt
            ? "Start with your city. Then bring in the shows you have already been to."
            : "Bring in the shows you have already been to. You can always add more later."}
        </p>
      </header>
      {cityPrompt}
      {cityPrompt && <h2 className="hm-hub__next">Then find your past shows</h2>}
      <div className="hm-doors hm-doors--primary" data-count={primaryDoors.length}>
        {primaryDoors.map(renderDoor)}
      </div>
      <div className="hm-doors hm-doors--secondary">
        {doors.filter((d) => !d.primary).map(renderDoor)}
      </div>
      {importFrom && (
        <ArtistImportModal
          service={importFrom}
          onClose={() => setImportFrom(null)}
        />
      )}
    </div>
  );
}
