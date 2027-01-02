"use client";

import {
  Ban,
  CalendarDays,
  Check,
  CircleSlash,
  Clock,
  MapPin,
  Music,
  Pencil,
  StickyNote,
  Ticket,
  Trash2,
} from "lucide-react";
import { presenterOf, SHOW_STATE_ACTIONS } from "@showbook/shared";
import { Modal } from "@/components/design-system";
import { ShowRowLink } from "./cards";

export interface ShowMenuProps {
  show: {
    id: string;
    date: string | null;
    state: string;
    ticketStatus?: "sold_out" | "cancelled" | null;
    venue: { id: string; name: string };
  };
  artist: { href: string; name: string } | null;
  over: boolean;
  onClose: () => void;
  /** Each one only when it makes sense now. */
  onPlan?: () => void;
  onTicket?: () => void;
  onWent?: () => void;
  onTicketStatus?: (status: "sold_out" | "cancelled") => void;
  onDelete: () => void;
}

/** Everything else there is to do with a show, behind the three dots. */
export function ShowMenu({ show, artist, over, onClose, onPlan, onTicket, onWent, onTicketStatus, onDelete }: ShowMenuProps) {
  const then = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <Modal title="Show options" onClose={onClose}>
      <div className="sp-rows sp-menu">
        {onWent && (
          <ShowRowLink icon={<Check size={19} />} title={SHOW_STATE_ACTIONS.past} onClick={then(onWent)} testId="action-mark-went" />
        )}
        {onTicket && (
          <ShowRowLink icon={<Ticket size={19} />} title={SHOW_STATE_ACTIONS.ticketed} onClick={then(onTicket)} testId="action-have-tickets" />
        )}
        <ShowRowLink icon={<MapPin size={19} />} title={presenterOf(show) ? "Presenter" : "Venue"} sub={show.venue.name} href={`/venues/${show.venue.id}`} onClick={onClose} />
        {artist && <ShowRowLink icon={<Music size={19} />} title="Artist" sub={artist.name} href={artist.href} onClick={onClose} />}
        <ShowRowLink icon={<StickyNote size={19} />} title="Private note" href={`/shows/${show.id}?tab=notes`} onClick={onClose} />
        {onPlan && <ShowRowLink icon={<Clock size={19} />} title="Doors and entry" onClick={then(onPlan)} testId="action-plan" />}
        {show.date && !over && (
          <ShowRowLink icon={<CalendarDays size={19} />} title="Add to calendar" href={`/api/shows/${show.id}/ical`} onClick={onClose} />
        )}
        <ShowRowLink icon={<Pencil size={19} />} title="Correct details" href={`/add?editId=${show.id}`} onClick={onClose} testId="action-edit-show" />
        {onTicketStatus && (
          <>
            {/* Says nothing to someone who has a ticket. */}
            {(show.state === "watching" || show.ticketStatus === "sold_out") && (
              <ShowRowLink
                icon={<CircleSlash size={19} />}
                title={show.ticketStatus === "sold_out" ? "Clear sold out" : "Mark sold out"}
                onClick={then(() => onTicketStatus("sold_out"))}
                testId="action-mark-sold-out"
              />
            )}
            <ShowRowLink
              icon={<Ban size={19} />}
              title={show.ticketStatus === "cancelled" ? "Clear cancelled" : "Mark cancelled"}
              onClick={then(() => onTicketStatus("cancelled"))}
              testId="action-mark-cancelled"
            />
          </>
        )}
        <ShowRowLink icon={<Trash2 size={19} />} title="Delete show" danger onClick={then(onDelete)} testId="action-delete-show" />
      </div>
    </Modal>
  );
}
