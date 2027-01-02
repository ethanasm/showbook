"use client";

import { memo, useState } from "react";
import Link from "next/link";
import { isNonWatchableKind } from "@showbook/shared";
import { KIND_LABELS } from "@/lib/kind-icons";
import { Modal } from "@/components/design-system/Modal";
import { RowMenu, type RowMenuItem } from "@/components/design-system/RowMenu";
import { Tag } from "@/components/design-system/Tag";
import {
  type Announcement,
  ON_SALE_STATUS_LABELS,
  isRun,
} from "./types";
import { formatRunRange } from "@/lib/catalog-format";
import { FEED_REASON_LABELS, isTicketmasterUrl, performanceCount, type FeedReason } from "@showbook/shared";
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

/** "2027-01-01" → "Friday, January 1, 2027". */
function longDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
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
  if (dayKey(a.onSaleDate) === today && a.onSaleStatus !== "on_sale") return { status, detail: "on sale today" };
  const past = dayKey(a.onSaleDate) <= today;
  return { status, detail: past ? `since ${when}` : `on sale ${when}` };
}

/** "18 dates", or null for a single night. */
function dateCount(a: Announcement): string | null {
  if (!isRun(a)) return null;
  if (a.listing) return performanceCount(a.listing.performances);
  const count = a.performanceDates?.length ?? 0;
  return count > 0 ? `${count} dates` : null;
}

/** "Dec 11 – Feb 5" for a run, never one of its nights. */
function runRange(a: Announcement): string | null {
  return isRun(a) && a.runStartDate && a.runEndDate
    ? formatRunRange(a.runStartDate, a.runEndDate)
    : null;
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
 * One row of the Discover feed: the act, the venue, then how it is selling.
 * The date is the heading above it. Watch is the only inline button.
 *
 * From 900 of window, a row menu (hover popover with a mouse, a More button
 * on touch) has the rest: calendar, tickets, the artist and venue pages.
 * Below that (`tapForDetails`) the whole row opens a sheet with the full
 * details and those same actions, so no row needs a second button.
 *
 * `reasons` arrive in display order (venue, artist, region). A wide row shows
 * the first. `isNew` marks rows that are in today's digest snapshot.
 */
export const AnnouncementRow = memo(function AnnouncementRow({
  announcement,
  reasons,
  isNew,
  isWatching,
  savedShow,
  onToggleWatch,
  today,
  showDate = false,
  tapForDetails = false,
}: {
  announcement: Announcement;
  reasons: readonly FeedReason[];
  isNew: boolean;
  isWatching: boolean;
  savedShow?: SavedShow;
  onToggleWatch: (id: string, watching: boolean) => void;
  today: string;
  /** No day heading above this row, so its last line starts with the date. */
  showDate?: boolean;
  tapForDetails?: boolean;
}) {
  const a = announcement;
  const [detailsOpen, setDetailsOpen] = useState(false);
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
  const named = a.listing?.room ?? a.room;
  const room = named === a.venue.name ? null : named;
  const place = [room, a.venue.city].filter(Boolean).join(", ");
  const count = dateCount(a);
  const range = runRange(a);
  const support = a.support && a.support.length > 0 ? `with ${a.support.join(", ")}` : null;
  // "since Aug 7" is history, so it waits in the details. A sale still to
  // come is something to act on.
  const saleAhead = sale.detail?.startsWith("on sale") ? sale.detail : null;
  const watchable = !isNonWatchableKind(a.kind);

  const menuItems: RowMenuItem[] = [];
  // Opening night is not the night they chose.
  if (!(runMode && (a.listing || !a.performanceDates))) {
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
  const moreItems: RowMenuItem[] = [
    { label: "Details", onSelect: () => setDetailsOpen(true) },
    ...menuItems,
  ];

  const classes = [
    "discover-row",
    `discover-row--${a.kind}`,
    isWatching && "discover-row--watched",
    runMode && "discover-row--run",
    a.listing && "discover-row--listed",
    isSoldOut && "discover-row--sold-out",
    isCancelled && "discover-row--cancelled",
    tapForDetails && "discover-row--tap",
  ]
    .filter(Boolean)
    .join(" ");

  const row = (
    <div className={classes} data-testid="discover-row">
      <div className="discover-row__headliner-cell">
        <div className="discover-row__headliner">
          {tapForDetails ? (
            <button
              type="button"
              className="discover-row__headliner-link discover-row__open"
              aria-haspopup="dialog"
              onClick={() => setDetailsOpen(true)}
            >
              {title}
            </button>
          ) : a.headlinerPerformerId ? (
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
          {showDate && (
            <span data-testid="discover-row-date">{`${range ?? shortDate(a.showDate, today)} · `}</span>
          )}
          {/* The on-sale column only shows from 900 of list width, so the
              status leads this line below that. */}
          <span className={`discover-row__meta-status discover-row__tone--${statusTone}`}>
            {saleAhead
              ? a.onSaleStatus === "announced"
                ? saleAhead.replace("on", "On")
                : `${sale.status}, ${saleAhead}`
              : sale.status}
          </span>
          <span className="discover-row__meta-dot">{" · "}</span>
          {/* A run that doesn't say how many dates it has would look like one night. */}
          {[KIND_LABELS[a.kind], count ?? (showDate ? null : range)].filter(Boolean).join(" · ")}
          {((range && count && !showDate) || support) && (
            <span className="discover-row__meta-more">
              {[showDate || !count ? null : range, support].filter(Boolean).map((part) => ` · ${part}`)}
            </span>
          )}
        </div>
      </div>

      <div className="discover-row__venue-cell">
        <div className="discover-row__venue-name">
          {tapForDetails ? (
            <span>{a.venue.name}</span>
          ) : (
            <Link href={`/venues/${a.venue.id}`} className="discover-row__venue-link">
              {a.venue.name}
            </Link>
          )}
          {/* An artist on tour can play a room of the same name elsewhere. */}
          {a.venue.city && !reasons.includes("region") && (
            <span className="discover-row__venue-city">, {a.venue.city}</span>
          )}
        </div>
        <div className="discover-row__venue-sub">
          {place}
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
        {saleAhead && <div className="discover-row__onsale-detail">{saleAhead}</div>}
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
  );

  const details = detailsOpen && (
    <Modal title={title} size="sm" onClose={() => setDetailsOpen(false)}>
      <dl className="discover-details" data-testid="discover-details">
        <div>
          <dt>When</dt>
          <dd>{[range ?? longDay(a.showDate), count].filter(Boolean).join(", ")}</dd>
        </div>
        <div>
          <dt>Where</dt>
          <dd>{[a.venue.name, place].filter(Boolean).join(", ")}</dd>
        </div>
        <div>
          <dt>What</dt>
          <dd>{[KIND_LABELS[a.kind], support].filter(Boolean).join(" ")}</dd>
        </div>
        <div>
          <dt>Tickets</dt>
          <dd>{[sale.status, sale.detail].filter(Boolean).join(", ")}</dd>
        </div>
        {primaryReason && (
          <div>
            <dt>Why it’s here</dt>
            <dd>{reasons.map((reason) => FEED_REASON_LABELS[reason]).join(", ")}</dd>
          </div>
        )}
      </dl>
      <div className="dbk-sheet-list">
        {menuItems.map((item) =>
          item.href ? (
            <Link key={item.label} href={item.href} className="dbk-pop__item">
              {item.label}
              {item.hint && <span className="dbk-pop__hint">{item.hint}</span>}
            </Link>
          ) : (
            <button
              key={item.label}
              type="button"
              className="dbk-pop__item"
              onClick={() => {
                setDetailsOpen(false);
                item.onSelect?.();
              }}
            >
              {item.label}
              {item.hint && <span className="dbk-pop__hint">{item.hint}</span>}
            </button>
          ),
        )}
      </div>
    </Modal>
  );

  return tapForDetails ? (
    <div className="discover-row-wrap">
      {row}
      {details}
    </div>
  ) : (
    <>
      <RowMenu label={title} items={moreItems}>
        {row}
      </RowMenu>
      {details}
    </>
  );
});
