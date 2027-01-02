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

interface Left {
  url: string;
  draft: KeptDraft;
  cameBack: boolean;
}

let left: Left | null = null;
let listening = false;

const here = () => window.location.pathname + window.location.search;

function onPopState() {
  if (left && left.url === here() && !left.draft.done) left.cameBack = true;
}

/** One form's draft. `off` keeps nothing. */
export function useKeptDraft(off = false): KeptDraft {
  const [draft] = useState<KeptDraft>(() => {
    const kept =
      typeof window !== "undefined" && !off && left?.cameBack && left.url === here() ? left.draft : null;
    const values = kept?.values ?? new Map<string, unknown>();
    const get = <T,>(key: string, initial: T) => (values.has(key) ? (values.get(key) as T) : initial);
    return {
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
    const url = here();
    if (!listening) {
      listening = true;
      // Before React hears of it: it can render the page within the event.
      window.addEventListener("popstate", onPopState, { capture: true });
    }
    return () => {
      if (!draft.done) left = { url, draft, cameBack: false };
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
