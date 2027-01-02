import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref, type RefObject } from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/design-system";
import "./import.css";

export function Note({ icon, title, tone, children }: { icon: ReactNode; title: string; tone?: "ok" | "check"; children: ReactNode }) {
  return (
    <div className={`imp-note${tone ? ` imp-note--${tone}` : ""}`}>
      {icon}
      <div>
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </div>
  );
}

/** Where the details come from, or who can see them. */
export function Source({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="imp-source">
      <span className="imp-source__icon">{icon}</span>
      <div>
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </div>
  );
}

export function Choice({ checked, onPick, label, detail, name = "import-choice" }: { checked: boolean; onPick: () => void; label: string; detail?: string; name?: string }) {
  return (
    <label className={`imp-choice${checked ? " imp-choice--on" : ""}`}>
      <input type="radio" name={name} checked={checked} onChange={onPick} />
      <span>
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </span>
    </label>
  );
}

/** A way in: what it is, one line about it, and where it leads. */
export function PickRow({
  icon,
  title,
  detail,
  onClick,
  className = "",
  tone,
  busy = false,
  expanded,
  ref,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  onClick: () => void;
  className?: string;
  tone?: "gold" | "green" | "blue";
  /** Working: takes no press, but keeps the focus, which `disabled` would drop. */
  busy?: boolean;
  /** For a row that opens something under it. */
  expanded?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type="button" aria-expanded={expanded} className={`imp-row ${className}`.trim()} onClick={busy ? undefined : onClick} aria-disabled={busy || undefined} aria-busy={busy || undefined}>
      <span className={`imp-source__icon${tone ? ` imp-source__icon--${tone}` : ""}`}>{icon}</span>
      <span>
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  );
}

/** Where a control is between the page's top edge and the phone's tabs. In a low window both scroll with the page. */
function placeOf(control: Element) {
  const { top, bottom } = control.getBoundingClientRect();
  const from = Math.max(0, control.closest(".app-shell__content")?.getBoundingClientRect().top ?? 0);
  const tabs = document.querySelector(".app-shell__bottom-bar")?.getBoundingClientRect();
  const to = Math.min(window.innerHeight, tabs?.height ? tabs.top : Infinity);
  const middle = (top + bottom) / 2;
  return { top, seen: middle > from && middle < to, whole: top >= from && bottom <= to };
}

/**
 * What went wrong with what is in `of`. In large text it can land below the
 * screen, so it is scrolled to while the focus is still there. Somebody who
 * moved on keeps the control they moved to in view instead: this box pushes
 * down what is under it.
 */
export function Refusal({ of, children }: { of: RefObject<HTMLElement | null>; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [refusal, focused] = [box.current, document.activeElement];
    if (!refusal || !focused || focused === document.body) return;
    if (of.current?.contains(focused)) {
      refusal.scrollIntoView?.({ block: "nearest" });
      return;
    }
    const now = placeOf(focused);
    refusal.hidden = true;
    const before = placeOf(focused);
    refusal.hidden = false;
    if (before.seen && !now.whole && now.top !== before.top) focused.scrollIntoView?.({ block: "nearest" });
  }, [of]);
  return <div ref={box} className="imp-refusal">{children}</div>;
}

/** Back, close, the heading and the two columns every import page has. */
export function ImportFrame({
  title,
  intro,
  back,
  onBack,
  onClose,
  side,
  testId,
  children,
}: {
  title: string;
  intro: string;
  back: string;
  onBack: () => void;
  onClose: () => void;
  side: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.closest(".app-shell__content")?.scrollTo?.(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="imp-page" data-testid={testId}>
      <div className="imp-bar">
        <button type="button" className="imp-link imp-link--muted" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" />
          {back}
        </button>
        <Button variant="soft" size="sm" onClick={onClose} aria-label="Close" icon={<X aria-hidden="true" />} />
      </div>
      <header className="imp-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p>{intro}</p>
      </header>
      <div className="imp-cols">
        <div className="imp-side">{side}</div>
        <div className="imp-box">{children}</div>
      </div>
    </div>
  );
}
