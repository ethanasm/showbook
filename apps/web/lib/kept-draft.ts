"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  /** True once the person came back to it. */
  restored: boolean;
  values: Map<string, unknown>;
  /** What was kept under this name, or `initial` in a new form. */
  get<T>(key: string, initial: T): T;
  /** The same for what a ref held. */
  ref<T>(key: string, initial: T): T;
  /** The form was sent for good, so coming back starts a new one. */
  done: boolean;
  /** Settles when the save that is running has, whichever way it went. */
  saving: Promise<void> | null;
  /** Why the last save failed. */
  saveError: unknown;
  /**
   * The id the show is saved under and every version that was sent. They are
   * here and not in the form, so that one come back to during a save has them.
   */
  showId: string | null;
  sent: string[];
}

let left: KeptDraft | null = null;
let count = 0;

/** The id of the draft this place in the history belongs to. */
const placeOf = () => (window.history.state as { keptDraft?: string } | null)?.keptDraft;

/** Whether a form that was left is waiting to be come back to. */
export const hasKeptDraft = () => left !== null && !left.done;

/** One form's draft. `off` keeps nothing. */
export function useKeptDraft(off = false): KeptDraft {
  const [draft] = useState<KeptDraft>(() => {
    // The history has already moved when Back draws the page. A link only
    // moves it afterwards, so this still reads the page it was pressed on.
    if (!off && left && !left.done && typeof window !== "undefined" && placeOf() === left.id) {
      left.restored = true;
      return left;
    }
    const values = new Map<string, unknown>();
    const get = <T,>(key: string, initial: T) => (values.has(key) ? (values.get(key) as T) : initial);
    return {
      id: `${Date.now()}-${++count}`,
      restored: false,
      done: false,
      saving: null,
      saveError: null,
      showId: null,
      sent: [],
      values,
      get,
      ref: <T,>(key: string, initial: T) => get(key, { current: initial }).current,
    };
  });
  const url = useRef("");
  useEffect(() => {
    left = null;
    url.current = window.location.pathname;
    if (off) return;
    return () => {
      if (!draft.done) left = draft;
    };
  }, [draft, off]);
  // Marked again on every click, key and draw: the page's own steps have places
  // too, an older form may have marked one of them, and the router drops the
  // mark when a link leads to the page it is on. Going back to another page
  // moves the history before this page is gone, so that one is left alone.
  const mark = useCallback(() => {
    if (off || placeOf() === draft.id || window.location.pathname !== url.current) return;
    window.history.replaceState({ ...window.history.state, keptDraft: draft.id }, "");
  }, [draft, off]);
  useEffect(mark);
  useEffect(() => {
    const events = ["click", "keydown"] as const;
    for (const event of events) document.addEventListener(event, mark, { capture: true });
    return () => {
      for (const event of events) document.removeEventListener(event, mark, { capture: true });
    };
  }, [mark]);
  return draft;
}

/** Keeps these values, and refs by what they hold, with the draft. */
export function useKeepInDraft(draft: KeptDraft, values: Record<string, unknown>): void {
  useEffect(() => {
    for (const [key, value] of Object.entries(values)) draft.values.set(key, value);
  });
}
