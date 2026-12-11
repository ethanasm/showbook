import type { Kind } from "@showbook/shared";
import "./datebook.css";

export interface DateTileProps {
  /** ISO calendar date (YYYY-MM-DD, or a longer ISO string whose first ten characters are the date). */
  date: string | null | undefined;
  kind: Kind;
  size?: "md" | "sm";
  /** Date to be announced: shows "TBD" over "?". */
  tbd?: boolean;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function parts(date: string | null | undefined): { month: string; day: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return null;
  return { month, day: String(Number(m[3])) };
}

export function DateTile({ date, kind, size = "md", tbd }: DateTileProps) {
  const p = tbd ? null : parts(date);
  const unknown = tbd || !p;
  return (
    <span
      className={`dbk-tile dbk-tile--${kind} dbk-tone--${kind}${size === "sm" ? " dbk-tile--sm" : ""}`}
      role="img"
      aria-label={
        unknown ? "Date to be announced" : `${p!.month} ${p!.day}`
      }
    >
      <span className="dbk-date__top" aria-hidden="true">
        {unknown ? "TBD" : p!.month}
      </span>
      <span className="dbk-date__bottom" aria-hidden="true">
        {unknown ? "?" : p!.day}
      </span>
    </span>
  );
}
