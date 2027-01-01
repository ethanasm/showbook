"use client";

import { memo } from "react";
import Link from "next/link";
import { isNonWatchableKind } from "@showbook/shared";
import { KIND_LABELS } from "@/lib/kind-icons";
import { DateTile } from "@/components/design-system/DateTile";
import { RowMenu, type RowMenuItem } from "@/components/design-system/RowMenu";
import { Tag } from "@/components/design-system/Tag";
import {
  type Announcement,
  ON_SALE_STATUS_LABELS,
  isRun,
} from "./types";
import { formatRunRange } from "@/lib/catalog-format";
import { FEED_REASON_LABELS, effectiveShowDate, isTicketmasterUrl, performanceCount, type FeedReason } from "@showbook/shared";
import { WatchButton, type SavedShow } from "./WatchButton";

/** "2027-01-20" or an ISO timestamp → "Jan 20", or "Jan 20, 2027" outside
 *  `today`'s year. Formatted in UTC, the same calendar day `dayKey` uses, so
 *  the server render and the browser agree whatever their timezones. */
function shortDate(raw: string | Date, today: string): string {
  const value = isoString(raw);
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = String(d.getUTCFullYear()) === today.slice(0, 4);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Calendar-day key of an on-sale timestamp, for "before / after today". */
function dayKey(value: string | Date): string {
  return isoString(value).slice(0, 10);
}

/** tRPC's transformer can hand timestamps over as Date objects (the server
 *  render does), although the type says string. */
function isoString(value: string | Date): string {
  return typeof value === "string" ? value : value.toISOString();
}

/**
 * The on-sale story in two parts: a status word and its date detail.
 *   on sale, sale date passed   → "On sale" / "since Aug 7"
 *   announced, sale date ahead  → "Announced" / "on sale Dec 12"
 *   no sale date                → "Announced" / "sale date not announced"
 */
export function onSaleParts(
  a: Pick<Announcement, "onSaleStatus" | "onSaleDate">,
  today: string,
): { status: string; detail: string | null } {
  const status = ON_SALE_STATUS_LABELS[a.onSaleStatus] ?? a.onSaleStatus;
  if (a.onSaleStatus === "sold_out" || a.onSaleStatus === "cancelled") {
    return { status, detail: null };
  }
  if (!a.onSaleDate) {
    return {
      status,
      detail: a.onSaleStatus === "announced" ? "sale date not announced" : null,
    };
  }
  const when = shortDate(a.onSaleDate, today);
  if (!when) return { status, detail: null };
  const past = dayKey(a.onSaleDate) <= today;
  return { status, detail: past ? `since ${when}` : `on sale ${when}` };
}

/** "Concert", "Concert, with A, B", "Theatre, 90 dates, Jan 1 – Mar 31". */
function describe(a: Announcement): string {
  const parts: string[] = [KIND_LABELS[a.kind]];
  if (isRun(a) && a.runStartDate && a.runEndDate) {
    const count = a.performanceDates?.length ?? 0;
    if (a.listing) parts.push(performanceCount(a.listing.performances));
    else if (count > 0) parts.push(`${count} dates`);
    parts.push(formatRunRange(a.runStartDate, a.runEndDate));
  }
  if (a.support && a.support.length > 0) parts.push(`with ${a.support.join(", ")}`);
  return parts.join(", ");
}

function downloadCalendar(announcementId: string) {
  const link = document.createElement("a");
  link.href = `/api/announcements/${announcementId}/ical`;
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/**
 * One row of the Discover feed. Watch is the only inline button; Add to
 * calendar, Get tickets and the artist / venue pages sit in the row menu
 * (hover popover with a mouse, a More button and sheet on touch).
 *
 * Layout comes from container queries on `.discover-list`: five columns
 * (date, show, venue, on sale, Watch) at 900 and up, two text lines beside
 * the date tile below that. `stretchTitle` (compact and medium windows)
 * turns the headliner's artist link into a whole-row target and drops the
 * inline venue link, so every touch target is 44px; the venue stays in the
 * menu. A row with no artist page keeps its venue link, so the row still
 * has something to focus (focus is what opens its menu from the keyboard).
 *
 * `reasons` arrive in display order (venue, artist, region). The row shows
 * the first; the full list is in its tooltip when there is more than one.
 * `isNew` marks rows that are in today's digest snapshot.
 */
export const AnnouncementRow = memo(function AnnouncementRow({
  announcement,
  reasons,
  isNew,
  isWatching,
  savedShow,
  onToggleWatch,
  today,
  stretchTitle = false,
}: {
  announcement: Announcement;
  reasons: readonly FeedReason[];
  isNew: boolean;
  isWatching: boolean;
  savedShow?: SavedShow;
  onToggleWatch: (id: string, watching: boolean) => void;
  today: string;
  stretchTitle?: boolean;
}) {
  const a = announcement;
  const isSoldOut = a.onSaleStatus === "sold_out";
  const isCancelled = a.onSaleStatus === "cancelled";
  const isOnSale = a.onSaleStatus === "on_sale" || a.onSaleStatus === "presale";
  const runMode = isRun(a);
  const primaryReason = reasons[0];
  const reasonTitle =
    reasons.length > 1
      ? reasons.map((r) => FEED_REASON_LABELS[r]).join(" · ")
      : undefined;
  const title = a.productionName ?? a.headliner;
  const sale = onSaleParts(a, today);
  const statusTone = isOnSale ? "positive" : isSoldOut || isCancelled ? "danger" : "neutral";
  // The company's row names the room it plays in, when that has its own name.
  const room = a.listing?.room === a.venue.name ? null : a.listing?.room;
  const place = room ?? a.venue.city;
  const watchable = !isNonWatchableKind(a.kind);

  const menuItems: RowMenuItem[] = [];
  // Opening night is not the night they chose.
  if (!(a.listing && runMode)) {
    menuItems.push({ label: "Add to calendar", onSelect: () => downloadCalendar(a.id) });
  }
  if (a.ticketUrl) {
    const url = a.ticketUrl;
    menuItems.push({
      label: "Get tickets",
      hint: isTicketmasterUrl(url) ? "Ticketmaster" : a.venue.name,
      onSelect: () => window.open(url, "_blank", "noopener,noreferrer"),
    });
  }
  if (a.headlinerPerformerId) {
    menuItems.push({ label: "Go to artist", href: `/artists/${a.headlinerPerformerId}` });
  }
  menuItems.push({ label: "Go to venue", hint: a.venue.name, href: `/venues/${a.venue.id}` });

  const classes = [
    "discover-row",
    `discover-row--${a.kind}`,
    isWatching && "discover-row--watched",
    runMode && "discover-row--run",
    a.listing && "discover-row--listed",
    isSoldOut && "discover-row--sold-out",
    isCancelled && "discover-row--cancelled",
    stretchTitle && a.headlinerPerformerId && "discover-row--stretch",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <RowMenu label={title} items={menuItems}>
      <div className={classes} data-testid="discover-row">
        <div className="discover-row__date">
          <DateTile date={effectiveShowDate(a.showDate, today)} kind={a.kind} />
        </div>

        <div className="discover-row__headliner-cell">
          <div className="discover-row__headliner">
            {a.headlinerPerformerId ? (
              <Link
                href={`/artists/${a.headlinerPerformerId}`}
                className="discover-row__headliner-link"
              >
                {title}
              </Link>
            ) : (
              <span className="discover-row__headliner-text">{title}</span>
            )}
            {isNew && (
              <span
                className="discover-row__new"
                title="In today's daily digest"
                data-testid="discover-row-new"
              >
                <Tag tone="positive">New</Tag>
              </span>
            )}
          </div>
          <div className="discover-row__meta">
            <span className={`discover-row__meta-status discover-row__tone--${statusTone}`}>
              {a.onSaleSoon ? "On sale soon" : sale.status}
              {" · "}
            </span>
            {/* The on-sale column only shows from 900 of list width, so the
                date rides in this line below that. */}
            {sale.detail && (
              <span className="discover-row__meta-sale">
                {sale.detail}
                {" · "}
              </span>
            )}
            {describe(a)}
          </div>
        </div>

        <div className="discover-row__venue-cell">
          <div className="discover-row__venue-name">
            {stretchTitle && a.headlinerPerformerId ? (
              <span>{a.venue.name}</span>
            ) : (
              <Link href={`/venues/${a.venue.id}`} className="discover-row__venue-link">
                {a.venue.name}
              </Link>
            )}
          </div>
          <div className="discover-row__venue-sub">
            {place && <span>{place}</span>}
            {place && primaryReason && <span aria-hidden="true"> · </span>}
            {primaryReason && (
              <span
                className={`discover-row__reason discover-row__reason--${primaryReason}`}
                title={reasonTitle}
                data-testid="discover-row-reason"
              >
                {FEED_REASON_LABELS[primaryReason]}
                {reasons.length > 1 && (
                  <span className="discover-row__reason-more"> +{reasons.length - 1}</span>
                )}
              </span>
            )}
          </div>
        </div>

        <div className="discover-row__onsale-cell">
          <div className={`discover-row__status discover-row__tone--${statusTone}`}>
            {sale.status}
          </div>
          {sale.detail && <div className="discover-row__onsale-detail">{sale.detail}</div>}
          {a.onSaleSoon && (
            <span
              className="discover-row__onsale-soon"
              title="Tickets go on sale within the next week"
            >
              <Tag tone="positive">On sale soon</Tag>
            </span>
          )}
        </div>

        <div className="discover-row__actions">
          {watchable && (
            <WatchButton
              announcementId={a.id}
              title={title}
              hasPerformances={a.listing !== undefined}
              isWatching={isWatching}
              savedShow={savedShow}
              onToggle={onToggleWatch}
            />
          )}
        </div>
      </div>
    </RowMenu>
  );
});
