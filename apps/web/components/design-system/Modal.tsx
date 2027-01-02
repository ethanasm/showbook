"use client";

import { X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./datebook.css";

export interface ModalProps {
  title: string;
  onClose: () => void;
  /** `sm` is for a few lines: on a phone it is only as tall as they are. */
  size?: "sm" | "md" | "lg";
  /** Where focus goes when what opened this is gone (a turned tablet) or never had it. */
  returnTo?: () => HTMLElement | null;
  children: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog: a bottom sheet under 600 wide (CSS), centred otherwise. Focus
 * moves in on open, Tab and Shift+Tab wrap inside, Escape and a backdrop
 * click close it, and focus returns to whatever had it before, or else to
 * `returnTo`.
 */
export function Modal({ title, onClose, size = "md", returnTo, children }: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const returnToRef = useRef(returnTo);
  const [mounted, setMounted] = useState(false);
  // Read during the first render, before any child (an autoFocus input,
  // say) can take focus.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document === "undefined"
      ? null
      : (document.activeElement as HTMLElement | null),
  );

  useEffect(() => {
    onCloseRef.current = onClose;
    returnToRef.current = returnTo;
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = dialogRef.current;
    // Prefer the first control in the body over the close button.
    const controls = Array.from(
      dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
    );
    const first =
      controls.find((el) => !el.classList.contains("dbk-modal__close")) ??
      controls[0];
    // A child that already took focus (autoFocus) keeps it.
    if (!dialog?.contains(document.activeElement)) (first ?? dialog)?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      // Safari leaves the focus on the page when a button is clicked.
      const kept = opener?.isConnected && opener !== document.body;
      ((!kept && returnToRef.current?.()) || opener)?.focus?.();
    };
  }, [mounted, opener]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (e.key !== "Tab") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const list = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (list.length === 0) {
      e.preventDefault();
      dialog.focus();
      return;
    }
    const firstEl = list[0]!;
    const lastEl = list[list.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === firstEl || active === dialog)) {
      e.preventDefault();
      lastEl.focus();
    } else if (!e.shiftKey && active === lastEl) {
      e.preventDefault();
      firstEl.focus();
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="dbk-modal-backdrop"
      data-testid="modal-backdrop"
      onClick={(e) => {
        // React events bubble through the portal to the opener's ancestors
        // (a row's click handler, say); a dismiss must not reach them.
        e.stopPropagation();
        onCloseRef.current();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`dbk-modal dbk-modal--${size}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="dbk-modal__head">
          <h2 id={titleId} className="dbk-modal__title">
            {title}
          </h2>
          <button
            type="button"
            className="dbk-modal__close"
            aria-label="Close"
            onClick={() => onCloseRef.current()}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
