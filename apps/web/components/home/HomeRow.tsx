import Link from "next/link";
import { Bookmark, Ticket } from "lucide-react";
import { pastShowLabel, SHOW_STATE_LABELS, type Attendance, type ShowState } from "@showbook/shared";
import { toDateParts } from "@/lib/date-parts";
import "./home.css";

export interface HomeRowProps {
  showId: string;
  kind: string;
  state: ShowState;
  /** Missed or sold, which every width says in words. */
  attendance?: Attendance | null;
  title: string;
  /** YYYY-MM-DD, or null while the show has no date. */
  date: string | null;
  /** Venue, city and start time, joined; an unknown part is left out. */
  detail: string;
  testId: string;
}

/**
 * A show on Home: its date on a tile in the kind's colour, its name and
 * place, and whether there are tickets. The whole row opens the show.
 */
export function HomeRow({ showId, kind, state, attendance, title, date, detail, testId }: HomeRowProps) {
  const parts = toDateParts(date);
  const status = state === "past" ? pastShowLabel({ attendance }) : SHOW_STATE_LABELS[state];
  const Icon = state === "watching" ? Bookmark : Ticket;
  const day = date ? `${parts.dow}, ${parts.month} ${parts.day}, ${parts.year}` : "No date yet";
  return (
    <Link
      href={`/shows/${showId}`}
      className="hm-row"
      data-testid={testId}
      data-show-id={showId}
      aria-label={`${title}, ${day}, ${detail}, ${status}`}
    >
      <span className={`hm-row__tile dbk-tone--${kind}`} aria-hidden="true">
        {date ? (
          <>
            <span className="hm-row__month">{parts.month}</span>
            <span className="hm-row__day">{parts.day}</span>
          </>
        ) : (
          <span className="hm-row__month">TBD</span>
        )}
      </span>
      <span className="hm-row__main">
        <span className="hm-row__title">{title}</span>
        <span className="hm-row__sub">{detail}</span>
      </span>
      <span className="hm-row__status" title={status}>
        <Icon size={20} aria-hidden="true" />
        <span className={`hm-row__status-text${attendance ? " hm-row__status-text--always" : ""}`}>{status}</span>
      </span>
    </Link>
  );
}
