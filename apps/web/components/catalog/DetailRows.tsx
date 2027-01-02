"use client";

import { Fragment } from "react";
import Link from "next/link";
import type { Kind } from "@showbook/shared";
import { effectiveShowDate, formatOnSaleDate, localToday, runDates, SHOW_STATE_LABELS } from "@showbook/shared";
import { DateTile } from "@/components/design-system/DateTile";
import { RowMenu, type RowMenuItem } from "@/components/design-system/RowMenu";
import { Tag } from "@/components/design-system/Tag";
import { KIND_LABELS } from "@/lib/kind-icons";
import {
  formatRunRange,
  historySubline,
  kindWithSupport,
  onSaleLabel,
  onSaleTone,
  paidPerTicket,
} from "@/lib/catalog-format";
import "./catalog.css";

function kindLabel(kind: string): string {
  return (KIND_LABELS as Record<string, string>)[kind] ?? kind;
}

function tileKind(kind: string): Kind {
  return (kind in KIND_LABELS ? kind : "unknown") as Kind;
}

const STATE_TAG: Record<string, string> = {
  ticketed: SHOW_STATE_LABELS.ticketed,
  watching: SHOW_STATE_LABELS.watching,
};

export interface HistoryRowShow {
  id: string;
  kind: string;
  state: string;
  date: string | null;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  /** The headliner, or the production for theatre. */
  title: string;
  tourName?: string | null;
  /** Other performers on the bill, linked to their artist pages. */
  lineup?: { shown: { id: string; name: string }[]; more: number };
  /** No id for a stage that has no page here: it is then plain text. */
  venue?: { id?: string; name: string; city?: string | null } | null;
}

/**
 * A show you logged: date tile, title and kind, then venue, seat, price
 * and state. The row links to the show; secondary actions go in `menu`.
 */
export function HistoryRow({
  show,
  menu,
}: {
  show: HistoryRowShow;
  menu?: RowMenuItem[];
}) {
  const paid = paidPerTicket(show.pricePaid, show.ticketCount);
  const state = STATE_TAG[show.state];
  const venueText = show.venue
    ? [show.venue.name, show.venue.city].filter(Boolean).join(", ")
    : null;
  const row = (
    <div className="cat-drow" data-testid="history-row">
      <DateTile date={show.date} kind={tileKind(show.kind)} />
      <div className="cat-drow__title">
        <Link href={`/shows/${show.id}`} className="cat-drow__link cat-drow__name">
          {show.title}
        </Link>
        <span className="cat-drow__sub">
          {historySubline(kindLabel(show.kind), show.date, show.endDate, show.tourName)}
        </span>
        {show.lineup && show.lineup.shown.length > 0 && (
          <span className="cat-drow__lineup" data-testid="history-lineup">
            With{" "}
            {show.lineup.shown.map((p, i) => (
              <Fragment key={p.id}>
                {i > 0 && ", "}
                <Link href={`/artists/${p.id}`} className="cat-drow__artist">
                  {p.name}
                </Link>
              </Fragment>
            ))}
            {show.lineup.more > 0 && ` and ${show.lineup.more} more`}
          </span>
        )}
      </div>
      <div className="cat-drow__facts">
        {show.venue?.id ? (
          <Link href={`/venues/${show.venue.id}`} className="cat-drow__venue">
            {venueText}
          </Link>
        ) : (
          venueText && <span>{venueText}</span>
        )}
        {show.seat && <span>{show.seat}</span>}
        {paid && <span className="cat-drow__strong">{paid}</span>}
        {state && <Tag tone={show.state === "ticketed" ? "positive" : "neutral"}>{state}</Tag>}
      </div>
    </div>
  );
  if (!menu || menu.length === 0) return row;
  return (
    <RowMenu label={show.title} items={menu}>
      {row}
    </RowMenu>
  );
}

export interface AnnouncementRowData {
  id: string;
  kind: string;
  headliner: string;
  headlinerPerformerId: string | null;
  support: string[] | null;
  productionName: string | null;
  showDate: string;
  runStartDate?: string | null;
  runEndDate?: string | null;
  onSaleStatus: string;
  onSaleDate: Date | string | null;
  venue?: {
    id: string | null;
    name: string;
    city: string | null;
    stateRegion: string | null;
  };
}

/** An announced show: date tile, headliner, venue, on-sale date and status. */
export function AnnouncementRow({
  a,
  testId,
}: {
  a: AnnouncementRowData;
  testId?: string;
}) {
  const title = a.productionName ?? a.headliner;
  const location = a.venue
    ? [a.venue.city, a.venue.stateRegion].filter(Boolean).join(", ")
    : "";
  const onSale = formatOnSaleDate(a.onSaleDate, "");
  const run = runDates(a);
  const kind = kindWithSupport(kindLabel(a.kind), a.support);
  return (
    <div className="cat-drow" data-testid={testId}>
      <DateTile
        // An open run sits on today, as on Discover.
        date={run ? effectiveShowDate(a.showDate, localToday()) : a.showDate}
        kind={tileKind(a.kind)}
      />
      <div className="cat-drow__title">
        {a.headlinerPerformerId ? (
          <Link href={`/artists/${a.headlinerPerformerId}`} className="cat-drow__name">
            {title}
          </Link>
        ) : (
          <span className="cat-drow__name">{title}</span>
        )}
        <span className="cat-drow__sub">{run ? `${kind}, ${formatRunRange(run.start, run.end)}` : kind}</span>
      </div>
      <div className="cat-drow__facts">
        {a.venue &&
          (a.venue.id ? (
            <Link href={`/venues/${a.venue.id}`} className="cat-drow__venue">
              <span className="cat-drow__strong">{a.venue.name}</span>
              {location && <> · {location}</>}
            </Link>
          ) : (
            <span className="cat-drow__venue">
              <span className="cat-drow__strong">{a.venue.name}</span>
              {location && <> · {location}</>}
            </span>
          ))}
        {onSale && <span>On sale {onSale}</span>}
        <Tag tone={onSaleTone(a.onSaleStatus)}>{onSaleLabel(a.onSaleStatus)}</Tag>
      </div>
    </div>
  );
}
