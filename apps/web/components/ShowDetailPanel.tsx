"use client";

import Link from "next/link";
import {
  daysUntil,
} from "@showbook/shared";
import { formatDateParts } from "@/lib/date-parts";
import {
  getHeadliner,
  getHeadlinerId,
  getSupport,
  getSupportPerformers,
  type ShowLike,
} from "@/lib/show-accessors";
import {
  Button,
  type ShowKind,
  type ShowState,
} from "@/components/design-system";
import { STATE_TRANSITIONS } from "@/lib/show-state";
import "./show-tabs/show-tabs.css";

export interface ShowDetailPanelShow extends ShowLike {
  id: string;
  kind: ShowKind;
  state: ShowState;
  date: string;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
}

interface ShowDetailPanelProps {
  show: ShowDetailPanelShow;
  venueName: string;
  venueId: string;
  onEdit: () => void;
  onDelete: () => void;
  onStateTransition: () => void;
}

export function ShowDetailPanel({
  show,
  venueName,
  onEdit,
  onDelete,
  onStateTransition,
}: ShowDetailPanelProps) {
  const support = getSupport(show);
  const dateParts = formatDateParts(show.date);
  const days = daysUntil(show.date);
  const countdown =
    show.state !== "past" && days > 0
      ? `in ${days} day${days !== 1 ? "s" : ""}`
      : null;
  const transition = STATE_TRANSITIONS[show.state];

  const headlinerId = getHeadlinerId(show);
  const headlinerName = getHeadliner(show);
  const supportRich = getSupportPerformers(show);

  return (
    <div className="sd-panel" data-testid="show-detail-panel">
      <div className="sd-panel__col">
        <div className="sd-panel__label">Details</div>
        <div className="sd-panel__title">
          {headlinerId ? (
            <Link href={`/artists/${headlinerId}`} className="sd-panel__link">
              {headlinerName}
            </Link>
          ) : (
            headlinerName
          )}
        </div>
        {support.length > 0 && (
          <div className="sd-panel__sub">
            with{" "}
            {support.map((name, i) => {
              const id = supportRich.find((p) => p.name === name)?.id;
              return (
                <span key={`${name}-${i}`}>
                  {id ? (
                    <Link href={`/artists/${id}`} className="sd-panel__link">
                      {name}
                    </Link>
                  ) : (
                    name
                  )}
                  {i < support.length - 1 ? ", " : ""}
                </span>
              );
            })}
          </div>
        )}
        {show.tourName && <div className="sd-panel__sub">{show.tourName}</div>}
      </div>

      <div className="sd-panel__col">
        <div className="sd-panel__label">Venue</div>
        <div className="sd-panel__value">{venueName}</div>
        {show.seat && <div className="sd-panel__sub">Seat {show.seat}</div>}
      </div>

      <div className="sd-panel__col">
        <div className="sd-panel__label">Date</div>
        <div className="sd-panel__value sd-panel__tnum">
          {dateParts.dow}, {dateParts.month} {dateParts.day}, {dateParts.year}
        </div>
        {countdown && <div className="sd-panel__sub">{countdown}</div>}
        {show.pricePaid && (
          <div className="sd-panel__sub sd-panel__tnum">
            Paid ${parseFloat(show.pricePaid).toFixed(0)}
            {show.ticketCount > 1 &&
              `, $${(parseFloat(show.pricePaid) / show.ticketCount).toFixed(0)} each for ${show.ticketCount}`}
          </div>
        )}
      </div>

      <div className="sd-panel__col sd-panel__actions">
        <div className="sd-panel__label">Actions</div>
        {show.state === "watching" && (
          <Button variant="ink" size="sm" onClick={onStateTransition}>
            Buy tickets
          </Button>
        )}
        {transition && show.state === "ticketed" && (
          <Button variant="ink" size="sm" onClick={onStateTransition}>
            {transition.label}
          </Button>
        )}
        <Button variant="soft" size="sm" onClick={onEdit}>
          Edit
        </Button>
        <Button variant="danger" size="sm" onClick={onDelete}>
          Delete
        </Button>
      </div>
    </div>
  );
}
