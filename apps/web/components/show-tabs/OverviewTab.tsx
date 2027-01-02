"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ExternalLink, MoreHorizontal } from "lucide-react";
import { SHOW_STATE_ACTIONS } from "@showbook/shared";
import { Button, Modal } from "@/components/design-system";
import { DeliveryReminder, PrivateCalendarRow, ScheduleChange } from "@/components/schedule";
import { useWidthClass } from "@/lib/useWidthClass";
import { SaleCard } from "@/components/alerts/SaleCard";
import { SectionFrame } from "./SectionFrame";
import { StatRow, type StatCell } from "./StatRow";
import "./show-tabs.css";

export interface OverviewLineupEntry {
  performerId: string;
  name: string;
  role: string;
  characterName?: string | null;
  sortOrder: number;
}

type ToneKind = "concert" | "theatre" | "comedy" | "festival" | "film" | "unknown";

interface OverviewTabProps {
  showId: string;
  isPast: boolean;
  state: "past" | "ticketed" | "watching";
  /** Show kind; tints the lineup avatars. */
  kind?: ToneKind;
  cells: StatCell[];
  lineup: OverviewLineupEntry[];
  /** "I went"; pass it only from the day of the show. */
  onMarkWent?: () => void;
  /** The ticket listing; the main action until the day of the show. */
  ticketUrl?: string | null;
  onEdit: () => void;
  onAddToCalendarHref: string;
  onDelete: () => void;
  /** Current manual ticket-status override, or null when unset. */
  ticketStatus?: "sold_out" | "cancelled" | null;
  /** Toggle a ticket-status override on/off (clears when already active). */
  onToggleTicketStatus?: (status: "sold_out" | "cancelled") => void;
  /**
   * Header for the performers section. Theatre shows label it "Cast";
   * everything else uses the default "Lineup".
   */
  lineupLabel?: string;
  /**
   * Content for the music-layer card (the fan-loyalty ring on past
   * shows). Pass nothing to hide the card.
   */
  musicLayerPlaceholder?: ReactNode;
  /** The free pass on this show (`ShowPassCard`), which shows itself or nothing. */
  passCard?: ReactNode;
}

function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const second = words.length > 1 ? (words[1]?.[0] ?? "") : (words[0]?.[1] ?? "");
  return `${first}${second}`.toUpperCase() || "?";
}

function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/**
 * Overview tab: stat cards, the music-layer card (when supplied), the
 * lineup and the show actions. Actions sit in a side card from 900 up and
 * in a full-width card from 600 to 899; under 600 they move to a bottom
 * bar, with the secondary ones behind a "Show actions" sheet.
 */
export function OverviewTab({
  showId,
  isPast,
  state,
  kind = "unknown",
  cells,
  lineup,
  onMarkWent,
  ticketUrl,
  onEdit,
  onAddToCalendarHref,
  onDelete,
  ticketStatus = null,
  onToggleTicketStatus,
  lineupLabel = "Lineup",
  musicLayerPlaceholder,
  passCard,
}: OverviewTabProps) {
  const compact = useWidthClass() === "compact";
  const [sheetOpen, setSheetOpen] = useState(false);
  const canMarkWent = state === "ticketed" && Boolean(onMarkWent);
  const tickets = !isPast && ticketUrl && (
    <Button
      href={ticketUrl}
      target="_blank"
      rel="noopener noreferrer"
      variant={canMarkWent ? "soft" : "ink"}
      icon={<ExternalLink aria-hidden="true" />}
      data-testid="action-open-tickets"
    >
      Tickets
    </Button>
  );
  const soldOut = ticketStatus === "sold_out";
  const cancelled = ticketStatus === "cancelled";

  /** Sold out, cancelled and Delete: the text actions under the buttons. */
  function secondaryActions(after?: () => void) {
    const run = (fn: () => void) => () => {
      after?.();
      fn();
    };
    return (
      <>
        {onToggleTicketStatus && (
          <>
            <button
              type="button"
              className="sd-textaction"
              onClick={run(() => onToggleTicketStatus("sold_out"))}
              data-testid="action-mark-sold-out"
            >
              {soldOut ? "Clear sold out" : "Mark sold out"}
            </button>
            <button
              type="button"
              className="sd-textaction"
              onClick={run(() => onToggleTicketStatus("cancelled"))}
              data-testid="action-mark-cancelled"
            >
              {cancelled ? "Clear cancelled" : "Mark cancelled"}
            </button>
          </>
        )}
        <button
          type="button"
          className="sd-textaction sd-textaction--danger"
          onClick={run(onDelete)}
          data-testid="action-delete-show"
        >
          Delete
        </button>
      </>
    );
  }

  return (
    <div className="sd-stack">
      <StatRow cells={cells} />

      {compact && (
        <div
          className="sd-actionbar"
          role="group"
          aria-label="Show actions"
          data-testid="show-action-bar"
        >
          {canMarkWent && (
            <Button variant="ink" onClick={onMarkWent} data-testid="action-mark-went">
              {SHOW_STATE_ACTIONS.past}
            </Button>
          )}
          {tickets}
          <Button
            variant="soft"
            onClick={onEdit}
            data-testid="action-edit-show"
          >
            Edit show
          </Button>
          <Button
            variant="soft"
            onClick={() => setSheetOpen(true)}
            aria-haspopup="dialog"
            icon={<MoreHorizontal aria-hidden="true" />}
            data-testid="show-actions-more"
          >
            More
          </Button>
        </div>
      )}

      <div className="sd-cols">
        <div className="sd-stack">
          <ScheduleChange showId={showId} />
          {state === "watching" && !isPast && <SaleCard showId={showId} />}
          {musicLayerPlaceholder && (
            <SectionFrame title={isPast ? "Show shape" : "Music layer"}>
              {musicLayerPlaceholder}
            </SectionFrame>
          )}

          <SectionFrame title={lineupLabel} count={lineup.length}>
            {lineup.length === 0 ? (
              <p className="sd-empty-line">No performers listed yet.</p>
            ) : (
              <div className="sd-lineup">
                {lineup.map((entry) => (
                  <Link
                    key={entry.performerId}
                    href={`/artists/${entry.performerId}`}
                    className="sd-lineup__row"
                  >
                    <span
                      className={`sd-avatar dbk-tone--${kind}`}
                      aria-hidden="true"
                    >
                      {initials(entry.name)}
                    </span>
                    <span className="sd-lineup__text">
                      <span className="sd-lineup__name">{entry.name}</span>
                      <span className="sd-lineup__role">
                        {roleLabel(entry.role)}
                        {entry.characterName
                          ? `, as ${entry.characterName}`
                          : ""}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </SectionFrame>
          <DeliveryReminder showId={showId} />
          <PrivateCalendarRow showId={showId} />
          {passCard}
        </div>

        {!compact && (
          <SectionFrame title="Actions">
            <div className="sd-actions">
              {canMarkWent && (
                <Button variant="ink" onClick={onMarkWent} data-testid="action-mark-went">
                  {SHOW_STATE_ACTIONS.past}
                </Button>
              )}
              {tickets}
              <Button
                variant="soft"
                onClick={onEdit}
                // Legacy test contract (show-detail.spec.ts).
                data-testid="action-edit-show"
              >
                Edit show
              </Button>
              <a
                href={onAddToCalendarHref}
                className="dbk-btn dbk-btn--soft dbk-btn--md"
                data-testid="add-to-calendar"
              >
                Add to calendar
              </a>
              <div className="sd-actions__more">{secondaryActions()}</div>
            </div>
          </SectionFrame>
        )}
      </div>

      {sheetOpen && (
        <Modal title="Show actions" onClose={() => setSheetOpen(false)}>
          <div className="sd-actions-sheet">
            <a
              href={onAddToCalendarHref}
              className="sd-textaction"
              onClick={() => setSheetOpen(false)}
              data-testid="add-to-calendar"
            >
              Add to calendar
            </a>
            {secondaryActions(() => setSheetOpen(false))}
          </div>
        </Modal>
      )}
    </div>
  );
}
