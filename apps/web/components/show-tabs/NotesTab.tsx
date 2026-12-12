"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SectionFrame } from "./SectionFrame";
import "../design-system/datebook.css";
import "./show-tabs.css";

interface NotesTabProps {
  isPast: boolean;
  notes: string;
  onSave: (next: string) => Promise<void> | void;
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
export function NotesTab({ isPast, notes, onSave }: NotesTabProps) {
  const [draft, setDraft] = useState<string>(notes);
  const [saving, setSaving] = useState<boolean>(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prompts = isPast ? PROMPTS_POST : PROMPTS_PRE;

  useEffect(() => {
    setDraft(notes);
  }, [notes]);

  const scheduleSave = useCallback(
    (value: string) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(async () => {
        if (value === notes) return;
        setSaving(true);
        try {
          await onSave(value);
          setLastSavedAt(new Date());
        } finally {
          setSaving(false);
        }
      }, 600);
    },
    [notes, onSave],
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

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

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
