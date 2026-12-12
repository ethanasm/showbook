"use client";

import { useEffect, useRef, useState } from "react";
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

function monthName(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "long",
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
  // Browsers without showPicker get the date input itself, shown in place
  // of the button, so the user can type a date.
  const [typing, setTyping] = useState(false);
  const days = Array.from({ length: DAY_COUNT }, (_, i) => addDays(today, i));

  useEffect(() => {
    if (typing) pickerRef.current?.focus();
  }, [typing]);

  function openPicker() {
    const input = pickerRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        // Falls through to the visible input.
      }
    }
    setTyping(true);
  }

  return (
    <div className="discover-days" role="group" aria-label="Jump to a day">
      {days.map((date, i) => (
        <button
          key={date}
          type="button"
          className={`discover-day${i >= 5 ? " discover-day--extra" : ""}`}
          aria-pressed={selected === date}
          onClick={() => onJump(date)}
        >
          {/* The accessible name starts with the visible text ("Fri 11"),
              then the month (WCAG 2.5.3). */}
          <span className="discover-day__dow">{i === 0 ? "Today" : weekday(date)}</span>{" "}
          <span className="discover-day__num">{Number(date.slice(8))}</span>
          <span className="sr-only">
            {i === 0 ? `, ${longDate(date)}` : ` ${monthName(date)}`}
          </span>
        </button>
      ))}
      <div className="discover-day discover-day--pick">
        {!typing && (
          <button
            type="button"
            className="discover-day__pick-btn"
            onClick={openPicker}
            aria-label="Pick a date"
          >
            <CalendarDays aria-hidden="true" />
            <span className="discover-day__pick-label">Pick a date</span>
          </button>
        )}
        <input
          ref={pickerRef}
          type="date"
          min={today}
          tabIndex={typing ? 0 : -1}
          aria-hidden={typing ? undefined : true}
          aria-label="Pick a date"
          className={`discover-day__picker${typing ? " discover-day__picker--typing" : ""}`}
          data-testid="discover-day-picker"
          onBlur={() => setTyping(false)}
          onChange={(e) => {
            const value = e.target.value;
            if (!value) return;
            onJump(value);
            // Cleared, so choosing the same date again still fires.
            e.target.value = "";
            setTyping(false);
          }}
        />
      </div>
    </div>
  );
}
