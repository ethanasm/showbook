"use client";

import { useCallback, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import {
  SpotifyConnectModal,
  useSpotifyConnection,
} from "@/components/spotify";
import { SpotifyMark } from "@/components/BrandIcons";
import { FEATURE_OFF_COPY, isFeatureOffError } from "@/lib/account-access";
import "./show-tabs.css";

interface HypePlaylistCardProps {
  showId: string;
  /** Performer whose songs the playlist is built from. The festival
   *  Setlist tab passes the chip-rail selection so each lineup
   *  artist gets its own playlist row; single-artist concerts pass
   *  the headliner. */
  performerId: string;
  artist: string;
  /** 'hype' (pre-show, predicted) or 'heard' (post-show, actual). */
  kind: "hype" | "heard";
  /** Track count we expect to surface; drives the headline copy. */
  trackCount: number;
  /** Approximate runtime in minutes; null when we can't estimate. */
  approxMinutes: number | null;
  /** When true, renders a tighter padding for the right-rail variant. */
  compact?: boolean;
}

interface PlaylistRow {
  playlistId: string;
  spotifyUrl: string;
  trackCount: number;
  durationMs: number;
}

/**
 * Phase 3 hype/heard playlist hero. Replaces the P1 placeholder. The
 * shape is identical for both `kind`s — only the headline text and
 * the mutation called on click differ.
 *
 * UX:
 *   - First tap on a fresh account → connect modal → OAuth (popup) →
 *     mutation auto-fires once the connection lands → toast.
 *   - Subsequent taps after the row exists → "Open in Spotify" link,
 *     opens existing playlist in a new tab.
 *   - Errors are surfaced as inline status text under the buttons.
 */
export function HypePlaylistCard({
  showId,
  performerId,
  artist,
  kind,
  trackCount,
  approxMinutes,
  compact = false,
}: HypePlaylistCardProps) {
  const existingQuery = trpc.spotify.existingPlaylist.useQuery({
    showId,
    kind,
    performerId,
  });
  const utils = trpc.useUtils();

  const createHype = trpc.spotify.createHypePlaylist.useMutation({
    onSuccess: () => {
      void utils.spotify.existingPlaylist.invalidate({ showId, kind, performerId });
    },
  });
  const createHeard = trpc.spotify.createHeardPlaylist.useMutation({
    onSuccess: () => {
      void utils.spotify.existingPlaylist.invalidate({ showId, kind, performerId });
    },
  });

  const { requireConnection, modalOpen, closeModal, startConnect, error: connectError } =
    useSpotifyConnection();

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [scopeMissing, setScopeMissing] = useState<string[]>([]);

  const existing: PlaylistRow | null = existingQuery.data ?? null;
  const isCreating = createHype.isPending || createHeard.isPending;
  const createKindLabel = kind === "hype" ? "Hype playlist" : "I Heard";

  const headline =
    kind === "hype"
      ? `Spin up ${trackCount} song${trackCount === 1 ? "" : "s"} you'll hear`
      : `Save ${trackCount} song${trackCount === 1 ? "" : "s"} to Spotify`;

  const sub = useMemo(() => {
    if (approxMinutes != null) {
      return kind === "hype"
        ? `~${approxMinutes} min · ordered like the show · drops onto your Spotify`
        : `~${approxMinutes} min · in show order · drops onto your Spotify`;
    }
    return kind === "hype"
      ? "Ordered like the show · drops onto your Spotify"
      : "In show order · drops onto your Spotify";
  }, [approxMinutes, kind]);

  const coverWord = artist.toLowerCase().split(" ")[0] ?? "hype";

  const handleCreate = useCallback(async () => {
    setStatusMsg(null);
    setScopeMissing([]);
    try {
      if (kind === "hype") {
        const result = await createHype.mutateAsync({ showId, performerId });
        if (result.missing.length > 0) {
          setStatusMsg(
            `Created — ${result.trackCount} of ${result.requested} resolved`,
          );
        } else {
          setStatusMsg(
            `Created — ${result.trackCount} song${result.trackCount === 1 ? "" : "s"} on Spotify`,
          );
        }
      } else {
        const result = await createHeard.mutateAsync({ showId, performerId });
        setStatusMsg(
          result.missing.length > 0
            ? `Created — ${result.trackCount} of ${result.requested} resolved`
            : `Created — ${result.trackCount} song${result.trackCount === 1 ? "" : "s"} on Spotify`,
        );
      }
    } catch (err) {
      // The per-account Spotify switch was turned off after this card
      // rendered. Retrying cannot fix that.
      if (isFeatureOffError(err, "spotify")) {
        setStatusMsg(FEATURE_OFF_COPY.spotify);
        return;
      }
      const msg = err instanceof Error ? err.message : "Failed";
      const scopePrefix = "spotify_scopes_missing:";
      if (msg.includes(scopePrefix)) {
        const missing = msg
          .slice(msg.indexOf(scopePrefix) + scopePrefix.length)
          .split(",")
          .filter(Boolean);
        setScopeMissing(missing);
        setStatusMsg(
          "Spotify needs an updated permission. Reconnect to continue.",
        );
        return;
      }
      if (msg.includes("spotify_not_connected")) {
        setStatusMsg("Connect Spotify to create this playlist.");
        return;
      }
      if (msg.includes("prediction_cold") || msg.includes("prediction_empty")) {
        setStatusMsg("Not enough setlist data yet — try again closer to the show.");
        return;
      }
      if (msg.includes("setlist_empty")) {
        setStatusMsg("No setlist on file yet — add songs from the Edit panel.");
        return;
      }
      // Mirrors the mobile card's session-expired classification
      // (`describePlaylistExportFailure`) — a dead session used to show
      // the generic retry copy, which retrying can't fix.
      const code = (err as { data?: { code?: string; httpStatus?: number } })
        ?.data;
      if (code?.code === "UNAUTHORIZED" || code?.httpStatus === 401) {
        setStatusMsg("Session expired — sign in again to export.");
        return;
      }
      setStatusMsg("Spotify export failed. Try again in a moment.");
    }
  }, [kind, createHype, createHeard, showId, performerId]);

  const handleOpenClick = useCallback(async () => {
    if (existing) {
      window.open(existing.spotifyUrl, "_blank", "noopener,noreferrer");
      return;
    }
    await requireConnection(handleCreate);
  }, [existing, handleCreate, requireConnection]);

  const ctaLabel = existing ? "Open in Spotify" : isCreating ? "Working…" : "Open in Spotify";

  // The "Preview here" button is a secondary affordance — inline 30s
  // previews ship on each setlist row via `<TrackPreview>` (Phase 9),
  // so this card-level button is a no-op placeholder kept for layout
  // parity with the design handoff.
  return (
    <>
      <div
        className="hype-card"
        data-testid={`hype-playlist-card-${kind}`}
        data-existing={existing ? "true" : "false"}
        style={compact ? { padding: 16 } : undefined}
      >
        <div className="hype-card__cover" aria-hidden="true">
          <div className="hype-card__brand">SHOWBOOK</div>
          <div className="hype-card__cover-title">
            {kind === "hype" ? "hype" : "heard"}
            <br />
            {coverWord}
          </div>
          <div className="hype-card__bar" />
        </div>
        <div className="hype-card__body">
          <div>
            <div className="hype-card__headline">{headline}</div>
            <div className="hype-card__sub">{sub}</div>
          </div>
          <div className="hype-card__buttons">
            <button
              type="button"
              className="hype-card__cta hype-card__cta--active"
              onClick={() => void handleOpenClick()}
              disabled={isCreating}
              data-testid={`hype-card-${kind}-primary`}
              aria-label={
                existing
                  ? `Open ${createKindLabel} on Spotify`
                  : `Create ${createKindLabel} on Spotify`
              }
            >
              <SpotifyMark size={13} /> {ctaLabel}
            </button>
            <button
              type="button"
              className="hype-card__cta-secondary"
              disabled
              title="Preview each track inline via the ▶ button on the setlist rows below."
            >
              Preview here
            </button>
          </div>
          {/* The live region stays mounted so screen readers announce text
              that appears in it; the message itself mounts on demand. */}
          <div role="status">
            {(statusMsg || isCreating || scopeMissing.length > 0) && (
              <div
                data-testid={`hype-card-${kind}-status`}
                className={`hype-card__status${scopeMissing.length > 0 ? " hype-card__status--error" : ""}`}
              >
                {isCreating ? "Building playlist on Spotify…" : statusMsg}
              </div>
            )}
          </div>
        </div>
      </div>
      <SpotifyConnectModal
        open={modalOpen}
        ctaLabel={
          kind === "hype"
            ? "Connect to make a hype playlist for tonight's show."
            : `Connect to save tonight's setlist to Spotify.`
        }
        error={connectError}
        onConnect={startConnect}
        onClose={closeModal}
      />
    </>
  );
}

