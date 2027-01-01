import { Eye, Ticket as TicketIcon } from "lucide-react";
import "./import.css";

interface ImportTicketCardProps {
  badge: string;
  kind: string | null;
  title: string;
  venue: string;
  city: string | null;
  day: string;
  time: string;
}

/** The show an import is about, as a ticket: its room, its day and its start. */
export function ImportTicketCard({ badge, kind, title, venue, city, day, time }: ImportTicketCardProps) {
  const Icon = badge === "Have tickets" || badge === "Attended" ? TicketIcon : Eye;
  return (
    <div className="imp-ticket" data-testid="import-ticket">
      <div className="imp-ticket__main">
        <div className="imp-ticket__top">
          <span className="imp-ticket__badge">
            <Icon size={15} aria-hidden="true" />
            {badge}
          </span>
          {kind && <span className="imp-ticket__kind">{kind}</span>}
        </div>
        <h2 className="imp-ticket__title">{title}</h2>
        <p className="imp-ticket__venue">{venue}</p>
        {city && <p className="imp-ticket__city">{city}</p>}
      </div>
      <div className="imp-ticket__stub">
        <span>{day}</span>
        <span>{time}</span>
      </div>
    </div>
  );
}
