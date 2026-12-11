"use client";

import { useRef } from "react";
import { CalendarDays } from "lucide-react";

const DAY_COUNT = 7;

/** "2026-12-10" plus `n` days, as a calendar date (no timezone shift). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

function weekday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "short",
    timeZone: "UTC",
  });
}

function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * "Jump to a day": today and the six days after it, plus a date picker.
 * Choosing a day scrolls the feed to that day's section, or the next day
 * that has shows. Under 600 wide only the first five days show.
 */
export function DayStrip({
  today,
  selected,
  onJump,
}: {
  today: string;
  selected: string | null;
  onJump: (date: string) => void;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const days = Array.from({ length: DAY_COUNT }, (_, i) => addDays(today, i));

  function openPicker() {
    const input = pickerRef.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      // showPicker is missing in older browsers; focusing the input still
      // lets the user type a date.
      input.focus();
    }
  }

  return (
    <div className="discover-days" role="group" aria-label="Jump to a day">
      {days.map((date, i) => (
        <button
          key={date}
          type="button"
          className={`discover-day${i >= 5 ? " discover-day--extra" : ""}`}
          aria-pressed={selected === date}
          aria-label={i === 0 ? `Today, ${longDate(date)}` : longDate(date)}
          onClick={() => onJump(date)}
        >
          <span className="discover-day__dow">{i === 0 ? "Today" : weekday(date)}</span>
          <span className="discover-day__num">{Number(date.slice(8))}</span>
        </button>
      ))}
      <div className="discover-day discover-day--pick">
        <button
          type="button"
          className="discover-day__pick-btn"
          onClick={openPicker}
          aria-label="Pick a date"
        >
          <CalendarDays aria-hidden="true" />
          <span className="discover-day__pick-label">Pick a date</span>
        </button>
        <input
          ref={pickerRef}
          type="date"
          min={today}
          tabIndex={-1}
          aria-hidden="true"
          className="discover-day__picker"
          data-testid="discover-day-picker"
          onChange={(e) => {
            if (e.target.value) onJump(e.target.value);
          }}
        />
      </div>
    </div>
  );
}
