"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";
import { DateTile, RowMenu, type RowMenuItem } from "@/components/design-system";
import { KIND_LABELS } from "@/lib/kind-icons";
import {
  getHeadliner,
  getHeadlinerId,
  getSupport,
  getSupportPerformers,
} from "@/lib/show-accessors";
import { getNeighborhood, relativeWhen, shortDate, spanLabel, type ShowData } from "./helpers";
import "./shows-list.css";
import { countsAsSeen, pastShowLabel, playsAt, presenterOf, SHOW_STATE_LABELS } from "@showbook/shared";

export interface ShowsListRowProps {
  show: ShowData;
  /** Edit, Delete, ... through RowMenu: hover popover, right-click, or a More sheet on touch. */
  menu: RowMenuItem[];
  compact?: boolean;
  /** Today, or null until the client has mounted (see useToday). */
  today: Date | null;
}

/**
 * One show on /shows. Date tile, the show (linked artists), the venue
 * (linked), the state and how far away it is. The whole row opens the
 * show. Layout per width class lives in shows-list.css.
 */
export function ShowsListRow({ show, menu, compact, today }: ShowsListRowProps) {
  const router = useRouter();
  const headliner = getHeadliner(show);
  const headlinerId = getHeadlinerId(show);
  const support = getSupport(show);
  const supportPerformers = getSupportPerformers(show);
  const neighborhood = getNeighborhood(show);
  const when = today ? relativeWhen(show.date, today, show.endDate) : null;
  const span = spanLabel(show.date, show.endDate);
  // Past is what the list says already, unless they weren't there.
  const stateLabel =
    show.state !== "past" ? SHOW_STATE_LABELS[show.state] : countsAsSeen(show) ? null : pastShowLabel(show);
  const missingCoords = show.venue.latitude == null || show.venue.longitude == null;

  const open = () => router.push(`/shows/${show.id}`);
  const stop = (e: MouseEvent) => e.stopPropagation();

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  }

  const subParts: React.ReactNode[] = [KIND_LABELS[show.kind]];
  if (span) subParts.push(`, ${span}`);
  if (support.length > 0) {
    subParts.push(", with ");
    support.forEach((name, i) => {
      const id = supportPerformers.find((p) => p.name === name)?.id;
      if (i > 0) subParts.push(", ");
      subParts.push(
        id ? (
          <Link key={`${name}-${i}`} href={`/artists/${id}`} onClick={stop}>
            {name}
          </Link>
        ) : (
          <span key={`${name}-${i}`}>{name}</span>
        ),
      );
    });
  }

  return (
    <RowMenu label={headliner} items={menu}>
      <div
        className="sl-row show-row"
        role="link"
        tabIndex={0}
        aria-label={`${headliner}, ${show.date ? shortDate(show.date) : "date to be announced"}, ${playsAt(show)}`}
        data-show-id={show.id}
        onClick={open}
        onKeyDown={onKeyDown}
      >
        <span className="sl-row__date show-row__date">
          <DateTile date={show.date} kind={show.kind} size={compact ? "sm" : "md"} tbd={!show.date} />
        </span>
        <span className="sl-row__main">
          {headlinerId ? (
            <Link
              href={`/artists/${headlinerId}`}
              className="show-row__headliner"
              onClick={stop}
            >
              {headliner}
            </Link>
          ) : (
            <span className="show-row__headliner">{headliner}</span>
          )}
          <span className="sl-row__sub">{subParts}</span>
        </span>
        <span className="sl-row__venue">
          <span className="sl-row__venue-name">
            {presenterOf(show) ? (
              playsAt(show)
            ) : (
              <Link href={`/venues/${show.venue.id}`} onClick={stop}>
                {show.venue.name}
              </Link>
            )}
            {missingCoords && <span className="sl-row__nomap">Not on the map</span>}
          </span>
          {neighborhood && <span className="sl-row__place">{neighborhood}</span>}
        </span>
        <span className="sl-row__status">
          {stateLabel && (
            <span className={`sl-row__state sl-row__state--${show.state}`}>{stateLabel}</span>
          )}
          <span className="sl-row__when">{show.date ? when : "Date TBD"}</span>
        </span>
        <span className="sl-row__chev" aria-hidden="true">
          <ChevronRight size={20} />
        </span>
      </div>
    </RowMenu>
  );
}
