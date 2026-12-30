"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SectionFrame } from "./SectionFrame";
import "../design-system/datebook.css";
import "./show-tabs.css";

interface NotesTabProps {
  isPast: boolean;
  notes: string;
  /** Typed earlier and not saved yet: the last save failed or is under way. */
  unsaved?: string | null;
  onSave: (next: string) => Promise<void> | void;
  /** Save as the page closes or reloads, when `onSave` would be cut off. */
  onLeave?: (next: string) => void;
}

const PROMPTS_PRE = [
  "Songs I want to hear",
  "Who I'm going with",
  "Pre-show plan",
  "What this show means to me",
];
const PROMPTS_POST = [
  "My favorite moment",
  "Who I went with · vibe",
  "A song I'll never forget",
  "Would I see them again?",
];

/**
 * Notes tab: a textarea bound to `shows.notes` beside a card of quick
 * prompts (below it under 900). Phase 1 wires the textarea to `shows.update`
 * via the parent show-detail page; the save handler is passed in.
 */
export function NotesTab({ isPast, notes, unsaved = null, onSave, onLeave }: NotesTabProps) {
  const [draft, setDraft] = useState<string>(unsaved ?? notes);
  const [saving, setSaving] = useState<boolean>(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Typed but not saved yet. Null when the server has everything.
  const pendingRef = useRef<string | null>(unsaved);
  // What the page last sent while closing, so two events don't send it twice.
  const leftWithRef = useRef<string | null>(null);
  // Saves run one after another, so an older note can't land on a newer one.
  const savingRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);
  const onSaveRef = useRef(onSave);
  const onLeaveRef = useRef(onLeave);
  const prompts = isPast ? PROMPTS_POST : PROMPTS_PRE;

  useEffect(() => {
    onSaveRef.current = onSave;
    onLeaveRef.current = onLeave;
  }, [onSave, onLeave]);

  // Take the server's copy, but never over something typed since.
  useEffect(() => {
    if (pendingRef.current === null) setDraft(notes);
  }, [notes]);

  /** Save whatever is waiting, now. */
  const flush = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = null;
    if (pendingRef.current === null) return;
    savingRef.current = savingRef.current.then(async () => {
      const value = pendingRef.current;
      if (value === null) return;
      if (mountedRef.current) setSaving(true);
      try {
        await onSaveRef.current(value);
        // Typed more while this was saving: that is still waiting.
        if (pendingRef.current === value) pendingRef.current = null;
        if (mountedRef.current) setLastSavedAt(new Date());
      } catch {
        // The mutation shows its own error. The text stays waiting, so the
        // next keystroke, or leaving the tab, tries again.
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    });
  }, []);

  const scheduleSave = useCallback(
    (value: string) => {
      pendingRef.current = value;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(flush, 600);
    },
    [flush],
  );

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const value = event.target.value;
      setDraft(value);
      scheduleSave(value);
    },
    [scheduleSave],
  );

  const appendPrompt = useCallback(
    (prompt: string) => {
      const next = draft.length === 0 ? `${prompt}: ` : `${draft.trimEnd()}\n\n${prompt}: `;
      setDraft(next);
      scheduleSave(next);
    },
    [draft, scheduleSave],
  );

  // Leaving the tab or the page saves what is waiting instead of dropping it.
  useEffect(() => {
    mountedRef.current = true;
    // Picks up text whose last save failed while this tab was closed.
    if (pendingRef.current !== null) flush();
    const leave = () => {
      const value = pendingRef.current;
      if (value === null || value === leftWithRef.current) return;
      leftWithRef.current = value;
      onLeaveRef.current?.(value);
    };
    // A phone that switches apps and then closes the browser only ever
    // reports the page as hidden.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
    };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVisibility);
      mountedRef.current = false;
      flush();
    };
  }, [flush]);

  const status = saving
    ? "Saving…"
    : lastSavedAt
      ? `Saved ${lastSavedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : "Only you see this. Saves as you type.";

  return (
    <div data-testid="show-tab-notes" className="sd-cols">
      <SectionFrame title="Your notes">
        <p className="sd-notes__status" role="status" aria-live="polite">
          {status}
        </p>
        <textarea
          aria-label="Show notes"
          data-testid="show-notes-textarea"
          className="sd-notes__area"
          value={draft}
          onChange={handleChange}
          placeholder={
            isPast
              ? "Capture a memory before it fades: what blew you away, the people, the bar, the walk home."
              : "Capture a thought before the show: what you're hoping to hear, who you're going with, the bar plan."
          }
        />
      </SectionFrame>
      <SectionFrame title="Quick prompts">
        <div className="sd-actions">
          {prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => appendPrompt(prompt)}
              data-testid={`notes-prompt-${prompt.toLowerCase().replace(/\s+/g, "-")}`}
              className="dbk-btn dbk-btn--soft dbk-btn--md sd-prompt"
            >
              {prompt}
            </button>
          ))}
          <p className="sd-footnote">A prompt drops a heading into your notes.</p>
        </div>
      </SectionFrame>
    </div>
  );
}
