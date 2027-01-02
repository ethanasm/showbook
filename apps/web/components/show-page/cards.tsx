import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import "./show-page.css";

/** A card on the show page: a title, an optional gold action beside it, and its lines. */
export function ShowCard({
  title,
  action,
  children,
  testId,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <section className="sp-card" data-testid={testId}>
      <header className="sp-card__head">
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function CardLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sp-line">
      <span>{label}</span>
      <b>{children}</b>
    </div>
  );
}

type Go = { href: string; external?: boolean; onClick?: () => void } | { href?: undefined; onClick: () => void };

/** A link or a button with the same looks. */
function Press({ go, className, testId, children }: { go: Go; className: string; testId?: string; children: ReactNode }) {
  if (go.href === undefined) {
    return (
      <button type="button" className={className} onClick={go.onClick} data-testid={testId}>
        {children}
      </button>
    );
  }
  if (go.external || go.href.startsWith("/api/")) {
    return (
      <a
        href={go.href}
        className={className}
        onClick={go.onClick}
        data-testid={testId}
        {...(go.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {children}
      </a>
    );
  }
  return (
    <Link href={go.href} className={className} onClick={go.onClick} data-testid={testId}>
      {children}
    </Link>
  );
}

/** Gold words with an icon. */
export function CardLink({ icon, children, testId, ...go }: Go & { icon?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <Press go={go as Go} className="sp-link" testId={testId}>
      {icon}
      {children}
    </Press>
  );
}

/** An icon, a title and a line under it, leading somewhere. */
export function ShowRowLink({
  icon,
  title,
  sub,
  danger,
  testId,
  ...go
}: Go & { icon: ReactNode; title: string; sub?: string; danger?: boolean; testId?: string }) {
  return (
    <Press go={go as Go} className={`sp-row${danger ? " sp-row--danger" : ""}`} testId={testId}>
      <span className="sp-row__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="sp-row__text">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight size={18} aria-hidden="true" className="sp-row__go" />
    </Press>
  );
}
