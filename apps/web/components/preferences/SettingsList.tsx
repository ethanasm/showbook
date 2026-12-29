"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import "./settings.css";

/**
 * The rows of the settings page: a titled group holding one filled card, and
 * in it lines that carry a control, open in place, or lead to another page.
 */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="set-group" aria-labelledby={id}>
      <h2 id={id} className="set-group__title">
        {title}
      </h2>
      <div className="dbk-card set-card set-group__card">{children}</div>
    </section>
  );
}

interface LineProps {
  icon: LucideIcon;
  label: string;
  /** Second line: the state of the thing, not an explanation of it. */
  detail?: string;
  danger?: boolean;
}

function LineText({ icon: Icon, label, detail, danger }: LineProps) {
  return (
    <>
      <Icon
        size={20}
        aria-hidden="true"
        className={`set-line__icon${danger ? " set-line__danger" : ""}`}
      />
      <span className="set-line__text">
        <span className={`set-line__label${danger ? " set-line__danger" : ""}`}>{label}</span>
        {detail && <span className="set-line__detail">{detail}</span>}
      </span>
    </>
  );
}

/** A setting with its control on the right. */
export function SettingsLine({ children, ...line }: LineProps & { children: ReactNode }) {
  return (
    <div className="set-line">
      <div className="set-line__main">
        <LineText {...line} />
      </div>
      <div className="set-line__control">{children}</div>
    </div>
  );
}

/** A line that leads to another page. */
export function SettingsLinkLine({ href, id, ...line }: LineProps & { href: string; id?: string }) {
  return (
    <Link href={href} id={id} className="set-line set-line--press">
      <span className="set-line__main">
        <LineText {...line} />
      </span>
      <ChevronRight size={18} aria-hidden="true" className="set-line__chev" />
    </Link>
  );
}

/**
 * A line that opens in place. `control` sits beside the opener, for a row
 * that also has a switch. Links to `#id` arrive with the line already open.
 * The body stays mounted while closed, so a sign-in window or a half-made
 * choice survives closing it.
 */
export function SettingsExpandLine({
  id,
  control,
  children,
  testId,
  ...line
}: LineProps & { id: string; control?: ReactNode; children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const openFromHash = () => {
      if (window.location.hash !== `#${id}`) return;
      setOpen(true);
      requestAnimationFrame(() => rootRef.current?.scrollIntoView?.({ block: "start" }));
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [id]);

  return (
    <div ref={rootRef} id={id} data-testid={testId} className="set-expand">
      <div className="set-line">
        <button
          type="button"
          className="set-line__main set-line__toggle"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setOpen((o) => !o)}
        >
          <LineText {...line} />
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={`set-line__chev${open ? " set-line__chev--open" : ""}`}
          />
        </button>
        {control && <div className="set-line__control">{control}</div>}
      </div>
      <div id={`${id}-body`} className="set-expand__body" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
