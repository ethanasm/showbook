"use client";

import type { ShowKind } from "@/components/design-system";
import { Ticket } from "@/components/design-system";
import {
  StagedMediaPreview,
  type StagedMediaItem,
} from "@/components/media";
import type { PerformerSetlist } from "@showbook/shared";
import {
  classifyShowDate,
  destinationName,
  KIND_LABELS,
  parseValidTicketCount,
  relativeDayLabel,
  setlistTotalSongs,
  validatePricePaid,
  validateShowDate,
  validateShowEndDate,
} from "@showbook/shared";

/**
 * The Add page's preview: the record as a Datebook ticket. Read-only —
 * every value comes in from the form. The stub says where the show
 * goes (Logbook or Upcoming), which the date alone decides.
 */

export interface LivePreviewProps {
  kind: ShowKind | null;
  date: string;
  endDate?: string;
  venue: { name: string; city: string };
  headliner: { name: string };
  productionName: string;
  performers: { name: string }[];
  seat: string;
  pricePaid: string;
  ticketCount: string;
  tourName: string;
  /** Upcoming shows only: the "Got tickets?" answer. */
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

  const status = isEditMode
    ? null
    : timing === "past"
      ? "went"
      : timing === "upcoming"
        ? hasTickets === false
          ? "watching"
          : count > 1
            ? `have ${count} tickets`
            : "have tickets"
        : null;
  const metaParts = [
    kind ? KIND_LABELS[kind] : "Show",
    status,
    count > 1 && status !== `have ${count} tickets` ? `${count} tickets` : null,
    kind === "festival" && performers.length > 0 ? `${performers.length} artists` : null,
  ].filter(Boolean);

  const details: [string, string][] = [];
  if (seat && kind !== "festival") details.push(["Seat", seat]);
  const validPrice = pricePaid.trim() && validatePricePaid(pricePaid) === null ? pricePaid.trim() : "";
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

  const venueLine = [venue.name, venue.city].filter(Boolean).join(", ");
  const relative = validDate ? relativeDayLabel(validDate, undefined, runEnd) : "";

  return (
    <section
      data-testid={isEditMode ? "live-preview" : "live-preview-compact"}
      aria-label={isEditMode ? "Preview" : "Live preview"}
    >
      <Ticket
        stubWidth={104}
        stub={
          <div className="add-ticket__stub-label">
            Goes to
            <span className="add-ticket__stub-dest">
              {timing ? destinationName(timing) : "Pick a date"}
            </span>
          </div>
        }
      >
        <div className="add-ticket__eyebrow">{isEditMode ? "Preview" : "Live preview"}</div>
        <div
          className={`add-ticket__title${title ? "" : " add-ticket__title--empty"}`}
          title={title || undefined}
        >
          {title || (titled ? "Title" : "Artist")}
        </div>
        {titled && headliner.name && (
          <div className="add-ticket__line" title={headliner.name}>{headliner.name}</div>
        )}
        {performers.length > 0 && kind !== "festival" && (
          <div className="add-ticket__line" title={performers.map((p) => p.name).join(", ")}>
            with {performers.map((p) => p.name).join(", ")}
          </div>
        )}
        {validDate && (
          <div className="add-ticket__line add-ticket__line--strong">
            {formatPreviewDate(validDate, validEndDate)}
            {relative ? ` · ${relative}` : ""}
          </div>
        )}
        {venueLine && <div className="add-ticket__line">{venueLine}</div>}
        <div className="add-ticket__line">{metaParts.join(", ")}</div>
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
