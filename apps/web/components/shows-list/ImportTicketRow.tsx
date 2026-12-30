"use client";

import { Check } from "lucide-react";
import { Tag } from "@/components/design-system";
import { toDateParts } from "./helpers";
import "./shows-list.css";

/** The fields a review row shows, whichever import produced the ticket. */
export interface ImportTicket {
  headliner: string;
  production_name: string | null;
  venue_name: string | null;
  venue_city: string | null;
  date: string | null;
  seat: string | null;
  price: string | null;
  ticket_count: number | null;
  kind_hint: string | null;
}

function ticketDate(date: string | null): string | null {
  if (!date) return null;
  const p = toDateParts(date);
  return p.year ? `${p.month} ${p.day}, ${p.year}` : date;
}

interface ImportTicketRowProps {
  ticket: ImportTicket;
  checked: boolean;
  onToggle: () => void;
  /** The user already has this show; the row is dimmed and tagged. */
  duplicate: boolean;
  /** The day the user gave for a ticket that came without one. */
  typedDate?: string;
  onTypedDateChange?: (date: string) => void;
}

/**
 * One ticket in an import review list: checkbox, date, name, where, price.
 * Shared by the Gmail / setlist.fm bulk import dialog and the forwarded
 * tickets waiting in Preferences, so a ticket reads the same in both.
 *
 * A ticket whose email had no date asks for one: it can't be added without,
 * and a guessed day would put the show in the wrong place.
 */
export function ImportTicketRow({
  ticket,
  checked,
  onToggle,
  duplicate,
  typedDate = "",
  onTypedDateChange,
}: ImportTicketRowProps) {
  const name = ticket.production_name ?? ticket.headliner;
  const date = ticketDate(ticket.date);
  const meta = [ticket.venue_name, ticket.venue_city, ticket.seat, ticket.kind_hint].filter(Boolean);
  const row = (
    <label className={`sl-imp__row${duplicate ? " sl-imp__row--dup" : ""}`}>
      <span className="sl-imp__check">
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <Check size={14} strokeWidth={3} aria-hidden="true" />
      </span>
      {date && <span className="sl-imp__date">{date}</span>}
      <span className="sl-imp__main">
        <span className="sl-imp__name">
          {name}
          {duplicate && <Tag>Already added</Tag>}
        </span>
        {(meta.length > 0 || date) && (
          <span className="sl-imp__meta">
            {meta.join(", ")}
            {date && (
              <span className="sl-imp__meta-date">
                {meta.length > 0 ? ", " : ""}
                {date}
              </span>
            )}
          </span>
        )}
      </span>
      {ticket.price && (
        <span className="sl-imp__price">
          ${ticket.price}
          {ticket.ticket_count && ticket.ticket_count > 1 ? ` (${ticket.ticket_count} tix)` : ""}
        </span>
      )}
    </label>
  );
  if (ticket.date || !onTypedDateChange) return row;
  return (
    <div className="sl-imp__undated" data-testid="import-undated">
      {row}
      <label className="sl-imp__ask">
        <span>No date in the email. When is it?</span>
        <input
          type="date"
          className="sl-imp__ask-input"
          aria-label={`Date of ${name}`}
          value={typedDate}
          onChange={(e) => onTypedDateChange(e.target.value)}
        />
      </label>
    </div>
  );
}
