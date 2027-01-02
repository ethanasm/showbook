"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, Plus, X } from "lucide-react";
import type { FollowSeedEntity } from "@showbook/shared";

export interface ShowAddedToastHandlers {
  onUndo: () => Promise<void> | void;
  onFollowPerformer: (id: string) => Promise<unknown>;
  onFollowVenue: (id: string) => Promise<unknown>;
}

interface ShowAddedToastProps extends ShowAddedToastHandlers {
  toastId: string | number;
  performer: FollowSeedEntity | null;
  venue: FollowSeedEntity | null;
}

type ChipState = "idle" | "pending" | "done";

/**
 * Save confirmation for `shows.create` on the Add page. Keeps the
 * existing Undo affordance and — the follow-seeding hook — offers
 * one-tap follows for the headliner / venue the user just told us
 * about, so Discover stops being a cold start without a separate
 * setup chore.
 *
 * Rendered via `toast.custom`, which mounts outside the app's provider
 * tree — so all data comes in through props/closures and mutations run
 * through the vanilla tRPC client captured by the caller. Local
 * `useState` is fine; tRPC hooks are not.
 */
export function ShowAddedToast({
  toastId,
  performer,
  venue,
  onUndo,
  onFollowPerformer,
  onFollowVenue,
}: ShowAddedToastProps) {
  const [undoing, setUndoing] = useState(false);
  const [performerState, setPerformerState] = useState<ChipState>("idle");
  const [venueState, setVenueState] = useState<ChipState>("idle");

  const hasFollowChips = Boolean(performer || venue);

  const follow = async (
    entity: FollowSeedEntity,
    run: (id: string) => Promise<unknown>,
    setState: (s: ChipState) => void,
  ) => {
    setState("pending");
    try {
      // False when they kept what they followed already.
      setState((await run(entity.id)) === false ? "idle" : "done");
    } catch {
      setState("idle");
      toast.error(`Couldn't follow ${entity.name} — try again`);
    }
  };

  const chip = (
    entity: FollowSeedEntity,
    state: ChipState,
    onClick: () => void,
  ) => (
    <button
      type="button"
      onClick={onClick}
      disabled={state !== "idle"}
      data-testid="show-added-follow-chip"
      data-state={state}
      style={{
        ...CHIP_STYLE,
        background: state === "done" ? "var(--ink)" : "var(--surface2)",
        color: state === "done" ? "var(--bg)" : "var(--ink)",
        cursor: state === "idle" ? "pointer" : "default",
        opacity: state === "pending" ? 0.6 : 1,
      }}
    >
      {state === "done" ? (
        <Check size={14} strokeWidth={2.4} aria-hidden="true" />
      ) : (
        <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
      )}
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {state === "done" ? `Following ${entity.name}` : `Follow ${entity.name}`}
      </span>
    </button>
  );

  // Inline styles (tokens only): the toast outlives the Add page, so it
  // can't lean on a stylesheet that page loaded.
  return (
    <div data-testid="show-added-toast" style={TOAST_STYLE}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ flex: 1, fontSize: "var(--fs-row)", fontWeight: 700 }}>Show added</span>
        <button
          type="button"
          onClick={async () => {
            if (undoing) return;
            setUndoing(true);
            try {
              await onUndo();
              toast.dismiss(toastId);
            } finally {
              setUndoing(false);
            }
          }}
          style={{ ...PILL_STYLE, opacity: undoing ? 0.5 : 1 }}
        >
          {undoing ? "Undoing…" : "Undo"}
        </button>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => toast.dismiss(toastId)}
          style={ROUND_STYLE}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {hasFollowChips && (
        <>
          <p style={{ margin: 0, color: "var(--muted)", lineHeight: 1.5 }}>
            Catch the next one — announcements land in Discover.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {performer &&
              chip(performer, performerState, () =>
                void follow(performer, onFollowPerformer, setPerformerState),
              )}
            {venue &&
              chip(venue, venueState, () =>
                void follow(venue, onFollowVenue, setVenueState),
              )}
          </div>
        </>
      )}
    </div>
  );
}

const TOAST_STYLE: React.CSSProperties = {
  boxSizing: "border-box",
  width: 356,
  maxWidth: "calc(100vw - 32px)",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: "12px 12px 14px 18px",
  borderRadius: "var(--r-lg)",
  background: "var(--float)",
  color: "var(--ink)",
  boxShadow: "var(--shadow-float), 0 0 0 1px var(--rule)",
  fontFamily: "var(--font-sans), sans-serif",
  fontSize: "var(--fs-body)",
};
const PILL_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: 36,
  padding: "0 14px",
  border: 0,
  borderRadius: "var(--r-pill)",
  background: "var(--surface2)",
  color: "var(--ink)",
  font: "inherit",
  fontWeight: 700,
  cursor: "pointer",
};
const ROUND_STYLE: React.CSSProperties = {
  display: "grid",
  placeItems: "center",
  flex: "none",
  width: 36,
  height: 36,
  border: 0,
  borderRadius: "50%",
  background: "var(--surface2)",
  color: "var(--ink)",
  cursor: "pointer",
};
const CHIP_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 36,
  maxWidth: "100%",
  padding: "0 14px",
  border: 0,
  borderRadius: "var(--r-pill)",
  font: "inherit",
  fontWeight: 600,
  overflow: "hidden",
};

/**
 * Fire the save-confirmation toast. Lives next to the component so the
 * `useAddShowForm` call site stays a one-liner.
 */
export function showShowAddedToast(args: {
  performer: FollowSeedEntity | null;
  venue: FollowSeedEntity | null;
  handlers: ShowAddedToastHandlers;
}) {
  toast.custom(
    (t) => (
      <ShowAddedToast
        toastId={t}
        performer={args.performer}
        venue={args.venue}
        {...args.handlers}
      />
    ),
    // Longer than the default 5s — the follow chips are an invitation,
    // not a status line, and need time to be seen after navigation.
    { duration: 10_000 },
  );
}
