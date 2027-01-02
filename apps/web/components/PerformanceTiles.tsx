import { Check } from "lucide-react";
import { formatClockTime, formatPerformanceDay, groupByMonth } from "@showbook/shared";
import "./performance-tiles.css";

export interface PerformanceChoice {
  id: string;
  localDate: string;
  localTime: string | null;
  room: string | null;
}

/** Every performance as a small tile under its month, by the venue's clock. */
export function PerformanceTiles({
  choices,
  chosenId,
  isPending,
  onPick,
}: {
  choices: readonly PerformanceChoice[];
  chosenId?: string | null;
  isPending: boolean;
  onPick: (id: string) => void;
}) {
  const thisYear = String(new Date().getFullYear());
  const rooms = new Set(choices.map((c) => c.room)).size > 1;
  return groupByMonth(choices, thisYear).map((month) => (
    <section key={month.key}>
      <h3 className="discover-performances__month">{month.label}</h3>
      <ul className="discover-performances__grid" aria-label={month.label}>
        {month.performances.map((c) => {
          const time = formatClockTime(c.localTime) || "No time yet";
          const room = rooms ? c.room : null;
          return (
            <li key={c.id}>
              <button
                type="button"
                // With the month: a run can have a Sat 20 in February and in March.
                aria-label={[formatPerformanceDay(c.localDate, thisYear), time, room].filter(Boolean).join(", ")}
                className="discover-performances__tile"
                aria-pressed={c.id === chosenId}
                // Not `disabled`, which would drop the focus out of the dialog.
                aria-disabled={isPending}
                data-testid={`performance-${c.localDate}-${c.localTime ?? "day"}`}
                onClick={() => !isPending && onPick(c.id)}
              >
                <span className="discover-performances__day">
                  {c.day}
                  {c.id === chosenId && <Check size={16} aria-hidden="true" />}
                </span>{" "}
                <span>{time}</span>
                {room && <span className="discover-performances__room"> {room}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
