"use client";

import { ChevronDown, Mail, Navigation, Pencil, Plus } from "lucide-react";
import { directionsUrl, eveningSource, placeOf, rulesLine, venueInfoSources, venueLine, venueTime } from "@showbook/shared";
import { Button } from "@/components/design-system";
import { CardLine, CardLink, ShowCard } from "./cards";
import type { ShowEvening } from "./types";

/** Show day: how to get there, which door and when, and who says so. */
export function EveningCard({ show, now, onEdit }: { show: ShowEvening; now: number; onEdit: () => void }) {
  const { venue, clock, plan, venueInfo } = show;
  const room = show.listing?.room ?? show.place?.name;
  const lines = [
    ["Room", room === venue.name ? null : room],
    ["Doors", venueTime(clock?.doors, clock?.zone)],
    ["Entrance", plan?.entrance],
    ["Curfew", venueTime(venueInfo.curfew, clock?.zone)],
    ["Ends", venueTime(clock?.ends, clock?.zone)],
  ] as const;
  const sparse = !clock?.doors && !plan?.entrance && !plan?.entryNotes;
  const email = show.news.find((n) => n.update.kind === "info");
  const source = eveningSource({ ...show, email }, now);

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
      <p>{venueLine(venue, show.place?.address ?? venueInfo.address)}</p>
      {lines.some(([, value]) => value) && (
        <div>
          {lines.map(([label, value]) => value && <CardLine key={label} label={label}>{value}</CardLine>)}
        </div>
      )}
      {plan?.entryNotes && <p className="sp-small sp-note">{plan.entryNotes}</p>}
      {venueInfo.rules && <p className="sp-small" data-testid="venue-rules">{rulesLine(venueInfo.rules, show, now)}</p>}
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
          {[...source.sources, ...venueInfoSources(venueInfo, show, now)].map(({ label, text }) => (
            <p key={label} className="sp-small sp-note">
              {`${label}: ${text}`}
            </p>
          ))}
          <p className="sp-small">Times can change. Your ticket and the venue have the last word.</p>
          {email && (
            <CardLink href={`/add/news/${email.id}`} icon={<Mail aria-hidden="true" />} testId="venue-email">
              Read the venue&apos;s email
            </CardLink>
          )}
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
