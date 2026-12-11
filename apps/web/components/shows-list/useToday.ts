"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

function localKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Today's local date, or null on the server and during hydration. Rows
 * render server-side, where the clock and time zone differ from the
 * browser's, so anything relative to today ("tomorrow", "in 3 days") waits
 * for the client instead of causing a hydration mismatch.
 */
export function useToday(): Date | null {
  const key = useSyncExternalStore(subscribe, localKey, () => null);
  if (!key) return null;
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}
