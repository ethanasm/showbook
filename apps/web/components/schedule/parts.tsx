"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { ArrowLeft, ChevronRight, type LucideIcon } from "lucide-react";
import "./schedule.css";

/** A soft box for the one thing worth noticing in a card. */
export function Note({ icon: Icon, title, ok, children }: { icon: LucideIcon; title: string; ok?: boolean; children: ReactNode }) {
  return (
    <div className={`sch-note${ok ? " sch-note--ok" : ""}`}>
      <Icon size={20} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {children}
      </div>
    </div>
  );
}

/** A quiet gold action. With `href` it is a link, and one to another site opens in a new tab. */
export function TextAction({
  icon: Icon,
  href,
  children,
  ...button
}: { icon?: LucideIcon; href?: string; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  const content = (
    <>
      {Icon && <Icon size={19} aria-hidden="true" />}
      {children}
    </>
  );
  if (href?.startsWith("/")) return <Link href={href} className="sch-link">{content}</Link>;
  if (href) return <a href={href} target="_blank" rel="noreferrer" className="sch-link">{content}</a>;
  return <button type="button" className="sch-link" {...button}>{content}</button>;
}

/** A row that leads somewhere, with its icon on a tile. */
export function TileRow({ icon: Icon, label, detail, href }: { icon: LucideIcon; label: string; detail?: string; href: string }) {
  const content = (
    <>
      <span className="sch-row__tile">
        <Icon size={20} aria-hidden="true" />
      </span>
      <span className="sch-row__text">
        <strong>{label}</strong>
        {detail && <span className="sch-small">{detail}</span>}
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </>
  );
  return href.startsWith("/") ? (
    <Link href={href} className="sch-row">{content}</Link>
  ) : (
    <a href={href} target="_blank" rel="noreferrer" className="sch-row">{content}</a>
  );
}

/** A short page opened from a show or from Settings. */
export function SmallPage({ title, back, children }: { title: string; back: string; children: ReactNode }) {
  return (
    <div className="sch-page">
      <div className="sch-page__head">
        <Link href={back} className="sch-back">
          <ArrowLeft size={19} aria-hidden="true" />
          Back
        </Link>
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}
