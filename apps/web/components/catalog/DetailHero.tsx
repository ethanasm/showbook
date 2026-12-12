"use client";

import { Pencil } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/design-system/Button";
import "./catalog.css";

export interface DetailHeroProps {
  photo: ReactNode;
  eyebrow: string;
  name: string;
  /** Saves your own name for this venue or artist. */
  onRename: (name: string) => void;
  maxLength?: number;
  /** Lines under the title: location, tags, reset link. */
  children?: ReactNode;
  /** Follow and the other page actions. */
  actions: ReactNode;
}

/**
 * Venue and artist header: photo, eyebrow, the name as the page h1 with a
 * Rename button (double-clicking the name also edits it), then actions.
 */
export function DetailHero({
  photo,
  eyebrow,
  name,
  onRename,
  maxLength,
  children,
  actions,
}: DetailHeroProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  // Escape then the unmount blur must not save; one finish per edit.
  const finished = useRef(false);
  // Only Enter and Escape hand focus back; a blur already moved it.
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (wasEditing.current && restoreFocus.current) {
      // Hand focus back to the Rename button the input replaced.
      rowRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);

  function start() {
    setDraft(name);
    finished.current = false;
    restoreFocus.current = false;
    setEditing(true);
  }

  function finish(save: boolean, fromKey = false) {
    if (finished.current) return;
    finished.current = true;
    restoreFocus.current = fromKey;
    const next = draft.trim();
    setEditing(false);
    if (save && next && next !== name) onRename(next);
  }

  return (
    <section className="cat-hero">
      {photo}
      <div className="cat-hero__body">
        <p className="cat-hero__eyebrow">{eyebrow}</p>
        <div className="cat-hero__title-row" ref={rowRef}>
          {editing ? (
            <>
              {/* The page keeps its h1 while the name is being edited. */}
              <h1 className="cat-sr">{name}</h1>
              <input
                ref={inputRef}
                type="text"
                className="cat-hero__title-input"
                aria-label="Name"
                value={draft}
                maxLength={maxLength}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => finish(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") finish(true, true);
                  if (e.key === "Escape") finish(false, true);
                }}
              />
            </>
          ) : (
            <>
              <h1
                className="cat-hero__title"
                onDoubleClick={start}
                title="Double-click to rename"
              >
                {name}
              </h1>
              <Button
                variant="soft"
                size="sm"
                icon={<Pencil aria-hidden="true" />}
                aria-label={`Rename ${name}`}
                onClick={start}
              >
                Rename
              </Button>
            </>
          )}
        </div>
        {children}
      </div>
      <div className="cat-hero__actions">{actions}</div>
    </section>
  );
}
