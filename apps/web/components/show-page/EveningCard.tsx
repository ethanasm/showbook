"use client";

import { ChevronDown, Navigation, Pencil, Plus } from "lucide-react";
import { directionsUrl, eveningSource, isVenuePlaceholder, placeOf, venueTime } from "@showbook/shared";
import { Button } from "@/components/design-system";
import { CardLine, CardLink, ShowCard } from "./cards";
import type { ShowEvening } from "./types";

/** Show day: how to get there, which door and when, and who says so. */
export function EveningCard({ show, now, onEdit }: { show: ShowEvening; now: number; onEdit: () => void }) {
  const { venue, clock, plan } = show;
  const source = eveningSource(show, now);
  const room = show.listing?.room ?? show.place?.name;
  const lines = [
    ["Room", room === venue.name ? null : room],
    ["Doors", venueTime(clock?.doors, clock?.zone)],
    ["Entrance", plan?.entrance],
    ["Ends", venueTime(clock?.ends, clock?.zone)],
  ] as const;
  const sparse = !clock?.doors && !plan?.entrance && !plan?.entryNotes;
  const place = [isVenuePlaceholder(venue.city) ? null : venue.city, venue.stateRegion].filter(Boolean).join(", ");

  return (
    <ShowCard
      title="Venue & evening"
      testId="evening-card"
      action={
        <CardLink href={directionsUrl(placeOf(venue, show.place))} external icon={<Navigation aria-hidden="true" />} testId="directions">
          Directions
        </CardLink>
      }
    >
      <p>{[venue.name, place].filter(Boolean).join(" · ")}</p>
      {lines.some(([, value]) => value) && (
        <div>
          {lines.map(([label, value]) => value && <CardLine key={label} label={label}>{value}</CardLine>)}
        </div>
      )}
      {plan?.entryNotes && <p className="sp-small sp-note">{plan.entryNotes}</p>}
      <details className="sp-source">
        <summary>
          <span className="sp-row__text">
            <b>{source.title}</b>
            <small>{source.sub}</small>
          </span>
          Source
          <ChevronDown size={18} aria-hidden="true" />
        </summary>
        <div className="sp-source__more">
          {source.sources.map(({ label, text }) => (
            <p key={label} className="sp-small">
              {label}: {text}
            </p>
          ))}
          <p className="sp-small">Times can change. Your ticket and the venue have the last word.</p>
          {!sparse && (
            <CardLink onClick={onEdit} icon={<Pencil aria-hidden="true" />} testId="edit-plan">
              Edit times and entry
            </CardLink>
          )}
        </div>
      </details>
      {sparse && (
        <Button variant="soft" icon={<Plus aria-hidden="true" />} onClick={onEdit} data-testid="add-plan">
          Add doors or entry notes
        </Button>
      )}
    </ShowCard>
  );
}
