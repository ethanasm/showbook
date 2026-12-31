"use client";

import { useCallback, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Ticket, Trash2 } from "lucide-react";
import { ContextMenu, type ContextMenuItem } from "@/components/ContextMenu";
import { TicketmasterMark } from "@/components/BrandIcons";
import {
  parseValidTicketCount,
  TICKET_COUNT_MAX,
  TICKET_COUNT_MIN,
  validatePricePaid,
  validateTicketCount,
} from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { stateTransition } from "@/lib/show-state";
import { useMarkWent } from "@/lib/useMarkWent";
import { getHeadliner, type ShowLike } from "@/lib/show-accessors";
import type { ShowState, RowMenuItem } from "@/components/design-system";

/**
 * Right-click items in the RowMenu shape. RowMenu has no separators, so
 * they are dropped; `disabled` carries over.
 */
export function toRowMenuItems(items: ContextMenuItem[]): RowMenuItem[] {
  return items
    .filter((item) => !item.separator)
    .map((item) => ({
      label: item.label,
      danger: item.danger,
      disabled: item.disabled,
      onSelect: item.onClick,
    }));
}

export interface ShowForContextMenu extends ShowLike {
  id: string;
  state: ShowState;
  date: string | null;
  ticketUrl: string | null;
}

interface ContextMenuState<T> {
  show: T;
  position: { x: number; y: number };
}

/**
 * Centralises the right-click menu shown on rows that represent a single show.
 * Used by both the Shows list page and the Home recents rail so menu options,
 * delete confirmation, and the watching → ticketed transition modal stay in
 * lockstep across pages.
 */
export function useShowContextMenu<T extends ShowForContextMenu>() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  // Refreshing happens in the mutation's own options: callbacks passed to
  // mutate() are skipped when the page is left first, or a second call starts.
  const updateState = trpc.shows.updateState.useMutation({
    onSuccess: () => {
      utils.shows.invalidate();
      invalidateSidebarCounts();
    },
  });
  const { markWent } = useMarkWent();
  const deleteShow = trpc.shows.delete.useMutation({
    meta: { successToast: "Show deleted" },
    onSuccess: () => {
      utils.shows.invalidate();
      utils.performers.invalidate();
      invalidateSidebarCounts();
    },
  });

  const [menu, setMenu] = useState<ContextMenuState<T> | null>(null);
  const [transitionShow, setTransitionShow] = useState<T | null>(null);
  const [transitionSeat, setTransitionSeat] = useState("");
  const [transitionPrice, setTransitionPrice] = useState("");
  const [transitionTicketCount, setTransitionTicketCount] = useState("1");

  const openContextMenu = useCallback((e: React.MouseEvent, show: T) => {
    e.preventDefault();
    setMenu({ show, position: { x: e.clientX, y: e.clientY } });
  }, []);

  const closeContextMenu = useCallback(() => setMenu(null), []);

  const handleDelete = useCallback(
    (showId: string) => {
      if (!confirm("Delete this show? This cannot be undone.")) return;
      deleteShow.mutate({ showId });
    },
    [deleteShow],
  );

  const handleStateTransition = useCallback(
    (show: T) => {
      const transition = stateTransition(show);
      if (transition?.target === "ticketed") setTransitionShow(show);
      else if (transition) markWent(show.id);
    },
    [markWent],
  );

  const priceError = validatePricePaid(transitionPrice);
  const ticketCountError = validateTicketCount(transitionTicketCount);
  const priceErrorId = useId();
  const ticketCountErrorId = useId();

  const handleTransitionSubmit = useCallback(() => {
    if (!transitionShow || priceError || ticketCountError) return;
    const input = {
      showId: transitionShow.id,
      newState: "ticketed" as const,
      seat: transitionSeat || undefined,
      pricePaid: transitionPrice.trim() || undefined,
      ticketCount: parseValidTicketCount(transitionTicketCount),
    };
    updateState.mutate(input, {
      onSuccess: () => {
        setTransitionShow(null);
        setTransitionSeat("");
        setTransitionPrice("");
        setTransitionTicketCount("1");
      },
    });
  }, [
    transitionShow,
    transitionSeat,
    transitionPrice,
    transitionTicketCount,
    priceError,
    ticketCountError,
    updateState,
  ]);

  const buildItems = useCallback(
    (show: T): ContextMenuItem[] => {
      const items: ContextMenuItem[] = [
        {
          label: "Edit",
          icon: <Pencil size={13} />,
          onClick: () => router.push(`/add?editId=${show.id}`),
        },
        {
          label: "Delete",
          icon: <Trash2 size={13} />,
          onClick: () => handleDelete(show.id),
          danger: true,
        },
      ];

      const transition = stateTransition(show);
      if (transition) {
        items.splice(1, 0, {
          label: transition.label,
          icon: transition.target === "past" ? <Check size={13} /> : <Ticket size={13} />,
          onClick: () => handleStateTransition(show),
        });
      }

      if (show.ticketUrl) {
        items.push({
          label: "Open in Ticketmaster",
          icon: <TicketmasterMark size={13} />,
          onClick: () =>
            window.open(show.ticketUrl!, "_blank", "noopener,noreferrer"),
        });
      }

      return items;
    },
    [router, handleDelete, handleStateTransition],
  );

  /** The same items as the right-click menu, in the RowMenu shape. */
  const buildMenuItems = useCallback(
    (show: T): RowMenuItem[] => toRowMenuItems(buildItems(show)),
    [buildItems],
  );

  const portal = (
    <>
      {menu && (
        <ContextMenu
          items={buildItems(menu.show)}
          position={menu.position}
          onClose={closeContextMenu}
        />
      )}
      {transitionShow && (
        <div
          data-testid="state-transition-modal"
          onClick={() => setTransitionShow(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 200,
            backdropFilter: "blur(4px)",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--surface)",
              border: "1px solid var(--rule)",
              borderRadius: 12,
              padding: 24,
              width: "100%",
              maxWidth: 400,
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            <div
              style={{
                fontFamily: "var(--font-sans), sans-serif",
                fontWeight: 600,
                fontSize: "1.1rem",
                color: "var(--ink)",
              }}
            >
              I have tickets for {getHeadliner(transitionShow)}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label
                style={{
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.7rem",
                  fontWeight: 600,
                  color: "var(--muted)",
                }}
              >
                Seat
              </label>
              <input
                value={transitionSeat}
                onChange={(e) => setTransitionSeat(e.target.value)}
                placeholder="e.g., Orchestra Row G Seat 12"
                style={{
                  padding: "10px 12px",
                  borderRadius: 6,
                  border: "1px solid var(--rule)",
                  background: "var(--bg)",
                  color: "var(--ink)",
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.9rem",
                  outline: "none",
                }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label
                style={{
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.7rem",
                  fontWeight: 600,
                  color: "var(--muted)",
                }}
              >
                Total cost
              </label>
              <input
                value={transitionPrice}
                onChange={(e) => setTransitionPrice(e.target.value)}
                placeholder="e.g., 85.00"
                type="number"
                min="0"
                step="0.01"
                aria-label="Total cost"
                aria-invalid={priceError ? true : undefined}
                aria-describedby={priceError ? priceErrorId : undefined}
                style={{
                  padding: "10px 12px",
                  borderRadius: 6,
                  border: "1px solid var(--rule)",
                  background: "var(--bg)",
                  color: "var(--ink)",
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.9rem",
                  outline: "none",
                }}
              />
              {priceError && (
                <p
                  id={priceErrorId}
                  role="alert"
                  style={{ margin: 0, color: "var(--danger)", fontSize: "0.8rem" }}
                >
                  {priceError}
                </p>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label
                style={{
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.7rem",
                  fontWeight: 600,
                  color: "var(--muted)",
                }}
              >
                Tickets
              </label>
              <input
                value={transitionTicketCount}
                onChange={(e) => setTransitionTicketCount(e.target.value)}
                placeholder="1"
                type="number"
                min={TICKET_COUNT_MIN}
                max={TICKET_COUNT_MAX}
                step="1"
                aria-label="Tickets"
                aria-invalid={ticketCountError ? true : undefined}
                aria-describedby={ticketCountError ? ticketCountErrorId : undefined}
                style={{
                  padding: "10px 12px",
                  borderRadius: 6,
                  border: "1px solid var(--rule)",
                  background: "var(--bg)",
                  color: "var(--ink)",
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.9rem",
                  outline: "none",
                }}
              />
              {ticketCountError && (
                <p
                  id={ticketCountErrorId}
                  role="alert"
                  style={{ margin: 0, color: "var(--danger)", fontSize: "0.8rem" }}
                >
                  {ticketCountError}
                </p>
              )}
            </div>
            <div
              style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}
            >
              <button
                onClick={handleTransitionSubmit}
                disabled={updateState.isPending || Boolean(priceError || ticketCountError)}
                style={{
                  padding: "8px 16px",
                  borderRadius: 6,
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  border: "none",
                  background: "var(--ink)",
                  color: "var(--bg)",
                  opacity: updateState.isPending || priceError || ticketCountError ? 0.5 : 1,
                }}
              >
                {updateState.isPending ? "Saving..." : "Confirm"}
              </button>
              <button
                onClick={() => setTransitionShow(null)}
                style={{
                  padding: "8px 16px",
                  borderRadius: 6,
                  fontFamily: "var(--font-sans), sans-serif",
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  border: "1px solid var(--rule)",
                  background: "transparent",
                  color: "var(--muted)",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return {
    /** Bind to a row's `onContextMenu`. Calls `preventDefault` internally. */
    openContextMenu,
    /** Render once near the page root — includes the menu and transition modal. */
    portal,
    /** Exposed so callers can build their own menu items if they need to extend. */
    buildItems,
    /** `buildItems` mapped to RowMenu items (labels, danger, onSelect). */
    buildMenuItems,
    /** Re-exposed so out-of-menu UI (detail panels, etc.) can share the same behaviour. */
    handleDelete,
    handleStateTransition,
  };
}
