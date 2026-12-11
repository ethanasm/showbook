"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "./design-system/Button";
import "./design-system/states.css";

/**
 * A page-title name the user can rename in place (venue and artist
 * detail). Double-click the name, or use the Rename button: it shows on
 * hover and keyboard focus with a mouse and always on touch, so renaming
 * never depends on a double-click. Enter or blur saves, Escape cancels.
 */
export function EditableName({
  value,
  onSave,
  displayValue,
  compact,
  maxLength,
}: {
  value: string;
  onSave: (name: string) => void;
  displayValue?: ReactNode;
  /** Kept for call sites; the title size is the same at every width. */
  compact?: boolean;
  /** Caps the edited name so the client matches the server-side length
   * limit (venue / performer name). */
  maxLength?: number;
}) {
  void compact;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      rootRef.current?.querySelector<HTMLButtonElement>(".dbk-ename__btn")?.focus();
    }
  }, [editing]);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  function startEditing(fromKeyboardOrButton: boolean) {
    restoreFocus.current = fromKeyboardOrButton;
    setEditing(true);
  }

  function commit() {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== value) {
      onSave(trimmed);
    } else {
      setDraft(value);
    }
  }

  if (editing) {
    return (
      <div className="dbk-ename">
        <input
          ref={inputRef}
          value={draft}
          aria-label="Name"
          onChange={(e) => setDraft(e.target.value)}
          maxLength={maxLength}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(value);
              setEditing(false);
            }
          }}
          className="dbk-ename__input"
        />
      </div>
    );
  }

  return (
    <div ref={rootRef} className="dbk-ename">
      <div
        className="dbk-ename__text"
        onDoubleClick={() => startEditing(false)}
        title="Double-click to edit"
      >
        {displayValue ?? value}
      </div>
      <Button
        variant="soft"
        size="sm"
        className="dbk-ename__btn"
        aria-label={`Rename ${value}`}
        onClick={() => startEditing(true)}
      >
        Rename
      </Button>
    </div>
  );
}
