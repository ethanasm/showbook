"use client";

import { useEffect, useState } from "react";

/**
 * What was typed into a form, kept when the person leaves the page for another
 * one in the app and comes back to it with the browser's Back (or Forward).
 * Opening the form any other way starts a new one.
 *
 * It lives in the page's memory only, so a reload or signing out, which loads
 * the page again, drops it and nobody else can get it.
 */
export interface KeptDraft {
  /** Marks the form's places in the browser history. */
  id: string;
  /** True when this form was filled in before the person left it. */
  restored: boolean;
  values: Map<string, unknown>;
  /** What was kept under this name, or `initial` in a new form. */
  get<T>(key: string, initial: T): T;
  /** The same for what a ref held. */
  ref<T>(key: string, initial: T): T;
  /** The form was sent for good, so coming back starts a new one. */
  done: boolean;
}

let left: KeptDraft | null = null;
let count = 0;

/** The id of the draft this place in the history belongs to. */
const placeOf = () => (window.history.state as { keptDraft?: string } | null)?.keptDraft;

/**
 * One form's draft. `off` keeps nothing. A page that adds its own history
 * entries puts `{ keptDraft: draft.id }` in their state.
 */
export function useKeptDraft(off = false): KeptDraft {
  const [draft] = useState<KeptDraft>(() => {
    // The history has already moved when Back draws the page. A link only
    // moves it afterwards, so this still reads the page it was pressed on.
    const kept = !off && left && typeof window !== "undefined" && placeOf() === left.id ? left : null;
    const values = kept?.values ?? new Map<string, unknown>();
    const get = <T,>(key: string, initial: T) => (values.has(key) ? (values.get(key) as T) : initial);
    return {
      id: kept?.id ?? `${Date.now()}-${++count}`,
      restored: kept !== null,
      done: false,
      values,
      get,
      ref: <T,>(key: string, initial: T) => get(key, { current: initial }).current,
    };
  });
  useEffect(() => {
    left = null;
    if (off) return;
    if (placeOf() !== draft.id) {
      window.history.replaceState({ ...window.history.state, keptDraft: draft.id }, "");
    }
    return () => {
      if (!draft.done) left = draft;
    };
  }, [draft, off]);
  return draft;
}

/** Keeps these values, and refs by what they hold, with the draft. */
export function useKeepInDraft(draft: KeptDraft, values: Record<string, unknown>): void {
  useEffect(() => {
    for (const [key, value] of Object.entries(values)) draft.values.set(key, value);
  });
}
