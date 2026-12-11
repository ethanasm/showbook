"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "./design-system/Button";
import "./design-system/states.css";

/**
 * A page-title name the user can rename in place (venue and artist
 * detail). Double-click the name, or use the Rename button beside it, so
 * renaming never depends on a double-click (touch, keyboard). Enter or
 * blur saves, Escape cancels.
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

  function startEditing() {
    restoreFocus.current = false;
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
          // A blur means focus went somewhere the user chose: leave it there.
          onBlur={() => {
            restoreFocus.current = false;
            commit();
          }}
          onKeyDown={(e) => {
            // Enter and Escape finish from the keyboard: hand focus to Rename.
            if (e.key === "Enter") {
              restoreFocus.current = true;
              commit();
            }
            if (e.key === "Escape") {
              restoreFocus.current = true;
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
        onDoubleClick={startEditing}
        title="Double-click to edit"
      >
        {displayValue ?? value}
      </div>
      <Button
        variant="soft"
        size="sm"
        className="dbk-ename__btn"
        aria-label={`Rename ${value}`}
        onClick={startEditing}
      >
        Rename
      </Button>
    </div>
  );
}
