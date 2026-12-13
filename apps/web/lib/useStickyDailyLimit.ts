"use client";

import { useCallback, useEffect, useState } from "react";
import { getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";

/** Longest delay `setTimeout` accepts. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Remembers a daily-limit refusal until its reset.
 *
 * A search query gets a new key with every settled keystroke, so its
 * `error` clears while the next request is in flight: the notice would
 * flicker, at the cost of one refused request per keystroke. A caller
 * reports each error here, shows the returned limit, and pauses its query
 * while one is set. It clears itself at `resetsAt`.
 */
export function useStickyDailyLimit(): {
  limit: DailyLimitInfo | null;
  /** Pass any error; only a daily-limit refusal is kept. */
  report: (err: unknown) => void;
} {
  const [limit, setLimit] = useState<DailyLimitInfo | null>(null);

  const report = useCallback((err: unknown) => {
    const info = getDailyLimit(err);
    if (!info) return;
    setLimit((prev) =>
      prev && prev.limit === info.limit && prev.resetsAt === info.resetsAt ? prev : info,
    );
  }, []);

  useEffect(() => {
    if (!limit) return;
    const untilReset = Date.parse(limit.resetsAt) - Date.now();
    // An unreadable reset time still clears, after a minute.
    const delay = Number.isFinite(untilReset) ? Math.max(0, untilReset) : 60_000;
    const timer = setTimeout(() => setLimit(null), Math.min(delay, MAX_TIMEOUT_MS));
    return () => clearTimeout(timer);
  }, [limit]);

  return { limit, report };
}
