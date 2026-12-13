"use client";

import { Clock } from "lucide-react";
import { dailyLimitCopy, type DailyLimitInfo } from "@/lib/daily-limit";
import "./DailyLimitNotice.css";

interface DailyLimitNoticeProps {
  limit: DailyLimitInfo;
  /** Smaller, for a results list or the space under a field. */
  compact?: boolean;
  /** One more sentence saying what still works, e.g. typing a venue by hand. */
  hint?: string;
  className?: string;
}

/**
 * The one "daily limit reached" state. Shown where a capped feature
 * (venue search, AI features, Ticketmaster lookups) would otherwise show
 * a generic failure. Says what is paused and when it comes back, in the
 * reader's local time.
 */
export function DailyLimitNotice({ limit, compact, hint, className }: DailyLimitNoticeProps) {
  const { title, body } = dailyLimitCopy(limit);
  return (
    <div
      className={`dln${compact ? " dln--compact" : ""}${className ? ` ${className}` : ""}`}
      role="status"
      data-testid="daily-limit-notice"
      data-limit={limit.limit}
    >
      <Clock className="dln__icon" size={compact ? 16 : 18} aria-hidden="true" />
      <div className="dln__text">
        <p className="dln__title">{title}</p>
        <p className="dln__body">
          {body}
          {hint ? ` ${hint}` : ""}
        </p>
      </div>
    </div>
  );
}
