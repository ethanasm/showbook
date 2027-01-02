"use client";

import { Check, Eye, TicketCheck } from "lucide-react";
import type { ShowKind } from "@/components/design-system";
import { Ticket } from "@/components/design-system";
import {
  StagedMediaPreview,
  type StagedMediaItem,
} from "@/components/media";
import type { PerformerSetlist } from "@showbook/shared";
import {
  classifyShowDate,
  formatClockTime,
  KIND_LABELS,
  parseValidTicketCount,
  relativeDayLabel,
  setlistTotalSongs,
  validatePricePaid,
  validateShowDate,
  validateShowEndDate,
  SHOW_STATE_LABELS,
} from "@showbook/shared";

/**
 * The Add page's preview: the record as a Datebook ticket. Read-only —
 * every value comes in from the form. The stub has the day and the start.
 */

export interface LivePreviewProps {
  kind: ShowKind | null;
  date: string;
  endDate?: string;
  /** HH:MM at the venue. */
  localTime?: string;
  venue: { name: string; city: string };
  headliner: { name: string };
  productionName: string;
  performers: { name: string }[];
  seat: string;
  pricePaid: string;
  ticketCount: string;
  tourName: string;
  /** Upcoming shows only: "I have tickets". */
  hasTickets?: boolean;
  setlistsByPerformer: Record<string, PerformerSetlist>;
  stagedMedia: StagedMediaItem[];
  isEditMode: boolean;
}

function formatDay(date: string, withYear: boolean): string {
  const d = new Date(`${date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

/** "Sun, Feb 7, 2027", or "Fri, Aug 6 to Sun, Aug 8, 2027" for a run. */
export function formatPreviewDate(date: string, endDate?: string): string {
  if (!date) return "";
  if (endDate && endDate !== date) {
    const sameYear = endDate.slice(0, 4) === date.slice(0, 4);
    return `${formatDay(date, !sameYear)} to ${formatDay(endDate, true)}`;
  }
  return formatDay(date, true);
}

export function LivePreview({
  kind,
  date,
  endDate,
  localTime,
  venue,
  headliner,
  productionName,
  performers,
  seat,
  pricePaid,
  ticketCount,
  tourName,
  hasTickets,
  setlistsByPerformer,
  stagedMedia,
  isEditMode,
}: LivePreviewProps) {
  const titled = kind === "theatre" || kind === "festival";
  const title = titled ? productionName : headliner.name;
  const validDate = date && validateShowDate(date) === null ? date : "";
  const validEndDate =
    kind === "festival" && endDate && validateShowEndDate(validDate, endDate) === null
      ? endDate
      : undefined;
  const runEnd = validEndDate;
  const timing = classifyShowDate(validDate, undefined, runEnd);
  const count = parseValidTicketCount(ticketCount);

  const StatusIcon = timing === "past" ? Check : hasTickets || isEditMode ? TicketCheck : Eye;
  const status =
    timing === "past"
      ? SHOW_STATE_LABELS.past
      : isEditMode
        ? null
        : hasTickets
          ? count > 1 ? `Have ${count} tickets` : "Have tickets"
          : "Watching";
  // A seat typed before "I have tickets" was unticked isn't saved, so not shown.
  const ticketed = isEditMode || timing !== "upcoming" || Boolean(hasTickets);

  const details: [string, string][] = [];
  if (ticketed && seat && kind !== "festival") details.push(["Seat", seat]);
  const validPrice = ticketed && pricePaid.trim() && validatePricePaid(pricePaid) === null ? pricePaid.trim() : "";
  if (validPrice) {
    const perTicket = (parseFloat(validPrice) / count).toFixed(2);
    details.push([
      "Paid",
      `$${validPrice}${count > 1 ? ` ($${perTicket} each × ${count})` : ""}`,
    ]);
  }
  if (tourName && kind !== "festival") details.push(["Tour", tourName]);
  const totalSongs = Object.values(setlistsByPerformer).reduce(
    (sum, sl) => sum + setlistTotalSongs(sl),
    0,
  );
  if (totalSongs > 0) details.push(["Setlist", `${totalSongs} songs`]);

  const venueLine = [venue.name, venue.city].filter(Boolean).join(" · ");
  const relative = validDate ? relativeDayLabel(validDate, undefined, runEnd) : "";
  const time = kind !== "festival" && !isEditMode ? formatClockTime(localTime) : "";
  const artists = kind === "festival" && performers.length > 0 ? `${performers.length} artists` : "";

  return (
    <section
      data-testid={isEditMode ? "live-preview" : "live-preview-compact"}
      aria-label="Preview"
    >
      <p className="add-preview__label" aria-hidden="true">Preview</p>
      <Ticket
        stub={
          <div className="add-ticket__stub">
            <div>
              <b>{validDate ? formatPreviewDate(validDate, validEndDate) : "No date selected"}</b>
              {(time || relative) && <span>{time ? "Venue time" : relative}</span>}
            </div>
            {kind !== "festival" && !isEditMode && validDate && (
              <b>{time || "Time unknown"}</b>
            )}
          </div>
        }
      >
        <div className="add-ticket__head">
          {status && (
            <span className="add-ticket__status">
              <StatusIcon size={16} aria-hidden="true" />
              {status}
            </span>
          )}
          <span className="add-ticket__kind">{kind ? KIND_LABELS[kind] : ""}</span>
        </div>
        <div
          className={`add-ticket__title${title ? "" : " add-ticket__title--empty"}`}
          title={title || undefined}
        >
          {title || "Your show"}
        </div>
        {titled && headliner.name && (
          <div className="add-ticket__line" title={headliner.name}>{headliner.name}</div>
        )}
        {performers.length > 0 && kind !== "festival" && (
          <div className="add-ticket__line" title={performers.map((p) => p.name).join(", ")}>
            with {performers.map((p) => p.name).join(", ")}
          </div>
        )}
        <div className="add-ticket__line add-ticket__line--strong">
          {venueLine || "Venue to be decided"}
        </div>
        {artists && <div className="add-ticket__line">{artists}</div>}
        {details.length > 0 && (
          <dl className="add-ticket__details">
            {details.map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {stagedMedia.length > 0 && (
          <div className="add-ticket__media">
            <StagedMediaPreview staged={stagedMedia} />
          </div>
        )}
      </Ticket>
    </section>
  );
}
