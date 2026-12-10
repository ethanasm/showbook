"use client";

import Link from "next/link";
import { CalendarPlus } from "lucide-react";
import { TicketmasterMark } from "@/components/BrandIcons";
import { KIND_LABELS } from "@/lib/kind-icons";
import { isNonWatchableKind } from "@showbook/shared";
import {
  type Announcement,
  ON_SALE_STATUS_LABELS,
  formatOnSaleDate,
  formatRunRange,
  formatShowDateShort,
  isRun,
} from "./types";
import { FEED_REASON_LABELS, type FeedReason } from "./feed";
import { WatchButton } from "./WatchButton";

/**
 * One row of the Discover feed: date, kind, headliner (+ support), venue,
 * why it's in the feed, on-sale date, status, and the Watch / Calendar /
 * Tickets actions. Multi-night runs collapse the date column into a range
 * with a `<count> dates` sub-label.
 *
 * `reasons` arrive in display order (venue, artist, region). The chip shows
 * the first; the full list is in its tooltip when there is more than one.
 * `isNew` marks rows that are in today's digest snapshot.
 */
export function AnnouncementRow({
  announcement,
  reasons,
  isNew,
  isWatching,
  onToggleWatch,
}: {
  announcement: Announcement;
  reasons: FeedReason[];
  isNew: boolean;
  isWatching: boolean;
  onToggleWatch: (id: string, watching: boolean) => void;
}) {
  const date = formatShowDateShort(announcement.showDate);
  const isOnSale =
    announcement.onSaleStatus === "on_sale" ||
    announcement.onSaleStatus === "presale";
  const isSoldOut = announcement.onSaleStatus === "sold_out";
  const isCancelled = announcement.onSaleStatus === "cancelled";
  const runMode = isRun(announcement);
  const runDateLabel =
    runMode && announcement.runStartDate && announcement.runEndDate
      ? formatRunRange(announcement.runStartDate, announcement.runEndDate)
      : null;
  const performanceCount = announcement.performanceDates?.length ?? 0;
  const primaryReason = reasons[0];
  const reasonTitle =
    reasons.length > 1
      ? reasons.map((r) => FEED_REASON_LABELS[r]).join(" · ")
      : undefined;
  const title = announcement.productionName ?? announcement.headliner;

  return (
    <div
      className={`discover-row discover-row--${announcement.kind} ${isWatching ? "discover-row--watched" : ""} ${runMode ? "discover-row--run" : ""} ${isSoldOut ? "discover-row--sold-out" : ""} ${isCancelled ? "discover-row--cancelled" : ""}`}
    >
      {/* Date */}
      <div className="discover-row__date">
        {runMode && runDateLabel ? (
          <>
            <div className="discover-row__date-main" title={`${performanceCount} dates`}>
              {runDateLabel}
            </div>
            <div className="discover-row__date-sub">
              {performanceCount} dates
            </div>
          </>
        ) : (
          <>
            <div className="discover-row__date-main">
              {date.month} {date.day}
            </div>
            <div className="discover-row__date-sub">
              {date.dow.toLowerCase()}
            </div>
          </>
        )}
      </div>

      {/* Kind */}
      <div
        className={`discover-row__kind discover-row__kind--${announcement.kind}`}
      >
        <span aria-hidden="true" className="discover-row__kind-swatch" />
        {KIND_LABELS[announcement.kind]}
      </div>

      {/* Headliner */}
      <div className="discover-row__headliner-cell">
        <div className="discover-row__headliner">
          {announcement.headlinerPerformerId ? (
            <Link
              href={`/artists/${announcement.headlinerPerformerId}`}
              className="discover-row__headliner-link"
              onClick={(e) => e.stopPropagation()}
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
              New
            </span>
          )}
        </div>
        {announcement.support && announcement.support.length > 0 && (
          <div className="discover-row__support">
            {"+"} {announcement.support.join(", ")}
          </div>
        )}
      </div>

      {/* Venue */}
      <div className="discover-row__venue-cell">
        <div className="discover-row__venue-name">
          <Link
            href={`/venues/${announcement.venue.id}`}
            className="discover-row__headliner-link"
            onClick={(e) => e.stopPropagation()}
          >
            {announcement.venue.name}
          </Link>
        </div>
        {announcement.venue.city && (
          <div className="discover-row__support">{announcement.venue.city}</div>
        )}
      </div>

      {/* Why it's in the feed */}
      <div className="discover-row__reason-cell">
        {primaryReason && (
          <span
            className={`discover-row__reason discover-row__reason--${primaryReason}`}
            title={reasonTitle}
            data-testid="discover-row-reason"
          >
            {FEED_REASON_LABELS[primaryReason]}
            {reasons.length > 1 && (
              <span className="discover-row__reason-more">
                {" "}+{reasons.length - 1}
              </span>
            )}
          </span>
        )}
      </div>

      {/* On Sale */}
      <div
        className={`discover-row__onsale-cell ${!announcement.onSaleDate && !announcement.onSaleSoon ? "discover-row__onsale-cell--empty" : ""}`}
      >
        <div
          className={`discover-row__onsale ${isOnSale ? "discover-row__onsale--active" : ""} ${announcement.onSaleDate ? "" : "discover-row__onsale--none"}`}
        >
          {formatOnSaleDate(announcement.onSaleDate)}
        </div>
        {announcement.onSaleSoon && (
          <span
            className="discover-row__onsale-soon"
            title="Tickets go on sale within the next week"
          >
            On sale soon
          </span>
        )}
      </div>

      {/* Status */}
      <div className="discover-row__status-cell">
        <span
          className={`discover-row__status-badge discover-row__status-badge--${announcement.onSaleStatus} discover-row__status-badge--${announcement.kind}`}
        >
          {ON_SALE_STATUS_LABELS[announcement.onSaleStatus]}
        </span>
      </div>

      {/* Actions */}
      <div className="discover-row__actions">
        {!isNonWatchableKind(announcement.kind) && (
          <WatchButton
            announcementId={announcement.id}
            isWatching={isWatching}
            onToggle={onToggleWatch}
          />
        )}
        <a
          href={`/api/announcements/${announcement.id}/ical`}
          download
          data-testid="add-to-calendar"
          className="discover-tix-btn"
          onClick={(e) => e.stopPropagation()}
        >
          <CalendarPlus size={11} />
          Calendar
        </a>
        {announcement.ticketUrl ? (
          <a
            href={announcement.ticketUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open tickets on Ticketmaster"
            title="Open in Ticketmaster"
            className="discover-tix-btn discover-tix-btn--icon-only"
            onClick={(e) => e.stopPropagation()}
          >
            <TicketmasterMark size={12} />
          </a>
        ) : (
          <span
            aria-hidden="true"
            className="discover-tix-btn discover-tix-btn--icon-only discover-tix-btn--placeholder"
          >
            <TicketmasterMark size={12} />
          </span>
        )}
      </div>
    </div>
  );
}
