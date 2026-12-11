"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/design-system";
import "../design-system/datebook.css";
import "./show-tabs.css";

interface DeleteShowConfirmModalProps {
  /** Headliner / title shown in the prompt so the user knows what they're deleting. */
  showName: string;
  /** True while the delete mutation is in flight — disables both buttons. */
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation popup for deleting a show from its detail page.
 *
 * Replaces the native `window.confirm()` with an in-app dialog so the
 * destructive action gets a styled, dismissable prompt with explicit
 * Delete / Cancel options, on the Datebook modal surface (a bottom
 * sheet under 600, centred above): click-outside + Escape dismiss it,
 * except while the delete is in flight. Focus starts on Cancel. Mobile
 * already has the equivalent via `Alert.alert` in
 * `apps/mobile/components/ShowActionSheet.tsx`.
 */
export function DeleteShowConfirmModal({
  showName,
  deleting,
  onConfirm,
  onCancel,
}: DeleteShowConfirmModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  // Focus Cancel in a passive mount effect rather than with `autoFocus`.
  // Under 600 the dialog opens from the "Show actions" sheet, whose Modal
  // hands focus back to its opener in a passive cleanup when it closes in
  // the same commit; `autoFocus` (applied in the layout phase) would lose
  // to that and leave focus on the More button behind this dialog.
  useEffect(() => {
    dialogRef.current
      ?.querySelector<HTMLButtonElement>('[data-testid="delete-show-cancel"]')
      ?.focus();
  }, []);

  // Escape closes the dialog (unless a delete is already in flight).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !deleting) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, onCancel]);

  return (
    <div
      className="dbk-modal-backdrop"
      data-testid="delete-show-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-show-title"
        aria-describedby="delete-show-body"
        className="dbk-modal dbk-modal--md sd-confirm"
      >
        <h2 id="delete-show-title" className="dbk-modal__title">
          Delete this show?
        </h2>
        <p id="delete-show-body" className="sd-confirm__body">
          This removes{" "}
          {showName ? <strong>{showName}</strong> : "this show"}, its
          setlists, and any tagged media. This cannot be undone.
        </p>
        <div className="sd-confirm__actions">
          <Button
            variant="soft"
            onClick={onCancel}
            disabled={deleting}
            data-testid="delete-show-cancel"
          >
            Cancel
          </Button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            data-testid="delete-show-confirm"
            className="dbk-btn dbk-btn--md sd-confirm__delete"
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}
