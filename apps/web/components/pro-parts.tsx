"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import "@/components/preferences/settings.css";
import "./pro-paywall.css";

/** The pages around Showbook Pro. Phone twin: `apps/mobile/components/ProParts.tsx`. */

export const PRO = "/preferences/subscription";
export const passHref = (params: { show?: string; check?: string } = {}) => {
  const query = new URLSearchParams(params).toString();
  return `${PRO}/pass${query ? `?${query}` : ""}`;
};

/**
 * A page with a way back and a heading, which takes the focus when it replaces
 * another step without the page loading anew. `bare` leaves the app's own
 * header out, for the steps on the way to paying.
 */
export function ProPage({
  title,
  intro,
  back,
  backLabel = "Back",
  bare = false,
  testId,
  children,
}: {
  title: string;
  intro?: string;
  back: string;
  backLabel?: string;
  bare?: boolean;
  testId: string;
  children: ReactNode;
}) {
  return (
    <div className={`set-page set-page--capped pro${bare ? " pro--bare" : ""}`} data-testid={testId}>
      <header className="pro-head">
        <Link href={back} className="pro-back">
          <ArrowLeft size={18} aria-hidden />
          {backLabel}
        </Link>
        <StepTitle key={title}>{title}</StepTitle>
        {intro && <p className="pro-intro">{intro}</p>}
      </header>
      {children}
    </div>
  );
}

function StepTitle({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  return (
    <h1 className="pro-title" ref={title} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function ProNote({
  icon: Icon,
  title,
  gold = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  gold?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`pro-note${gold ? " pro-note--gold" : ""}`}>
      <Icon size={20} aria-hidden />
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
    </div>
  );
}

export function ProLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pro-line">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
