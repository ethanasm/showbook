"use client";

import { useEffect } from "react";

/** Tells the inline script in `lib/boot-fallback.ts` that React is running. */
export function BootFallback() {
  useEffect(() => {
    window.__showbookBooted?.();
  }, []);
  return null;
}
