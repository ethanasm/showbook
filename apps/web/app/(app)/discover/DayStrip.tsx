"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { stripDayWords } from "@showbook/shared";

/**
 * "All dates", the next days with something on, and a calendar for any other
 * day. Picking one leaves only that day's shows in the list.
 */
export function DayStrip({
  today,
  days,
  selected,
  onPick,
}: {
  today: string;
  days: readonly string[];
  /** Null for all dates. */
  selected: string | null;
  onPick: (date: string | null) => void;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  // Browsers without showPicker get the date input itself, shown in place
  // of the button, so the user can type a date.
  const [typing, setTyping] = useState(false);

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
    <div className="discover-days" role="group" aria-label="Filter by date">
      <button
        type="button"
        className="discover-day discover-day--all"
        aria-pressed={selected === null}
        onClick={() => onPick(null)}
      >
        All dates
      </button>
      {days.map((date) => {
        const { top, num, label } = stripDayWords(date, today);
        return (
          <button
            key={date}
            type="button"
            className="discover-day"
            aria-pressed={selected === date}
            aria-label={label}
            onClick={() => onPick(date)}
          >
            <span>{top}</span>
            <span className="discover-day__num">{num}</span>
          </button>
        );
      })}
      <div className="discover-day discover-day--pick">
        {!typing && (
          <button
            type="button"
            className="discover-day__pick-btn"
            onClick={openPicker}
            aria-label="Pick a date"
          >
            <CalendarDays aria-hidden="true" />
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
            // Typed by hand, `min` doesn't stop a day that has passed.
            if (!value || value < today) return;
            onPick(value);
            // Cleared, so choosing the same date again still fires.
            e.target.value = "";
            setTyping(false);
          }}
        />
      </div>
    </div>
  );
}
