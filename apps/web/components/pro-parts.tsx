"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, type LucideIcon } from "lucide-react";
import "@/components/preferences/settings.css";
import "./pro-paywall.css";

/** The pages around Showbook Pro. Phone twin: `apps/mobile/components/ProParts.tsx`. */

export const PRO = "/preferences/subscription";
export const RESTORE = `${PRO}/restore`;
export const FOLLOWS = `${PRO}/follows`;
export const passHref = (params: { show?: string; check?: string; from?: "show" } = {}) => {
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

/** A step that says one thing and what to do about it. */
export function ProAnswer({ lead, children, actions }: { lead: string; children: ReactNode; actions: ReactNode }) {
  return (
    <section className="pro-card pro-answer">
      <h2 className="pro-card__title">{lead}</h2>
      <p className="pro-card__lead">{children}</p>
      {actions}
    </section>
  );
}

/** A row that leads out of the page. Without `href` or `onClick` it only says something. */
export function ProRow({
  icon: Icon,
  title,
  detail,
  href,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const inside = (
    <>
      <span className="pro-row__icon">
        <Icon size={20} aria-hidden />
      </span>
      <span className="pro-row__words">
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
      {(href || onClick) && <ChevronRight size={18} aria-hidden />}
    </>
  );
  if (href)
    return (
      <a href={href} className="pro-row">
        {inside}
      </a>
    );
  if (onClick)
    return (
      <button type="button" className="pro-row" onClick={onClick} disabled={disabled}>
        {inside}
      </button>
    );
  return <div className="pro-row">{inside}</div>;
}
