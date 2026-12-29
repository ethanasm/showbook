"use client";

import { useCallback, useState } from "react";
import {
  enabledMusicServices,
  MUSIC_SERVICES,
  musicServiceList,
  type MusicService,
} from "@/lib/account-access";
import { useAccountAccess } from "@/lib/useAccountAccess";
import {
  AppleMusicPlaylistButton,
  AppleMusicPublicNote,
  SpotifyPlaylistButton,
  type PlaylistStatus,
} from "./PlaylistButton";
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

const BUTTONS = {
  spotify: SpotifyPlaylistButton,
  appleMusic: AppleMusicPlaylistButton,
};

/**
 * The hype / heard playlist card, with one button per music service the
 * account uses. Each service keeps its own playlist: one can exist without
 * the other. The first tap on a fresh account connects, then makes the
 * playlist; once it exists the button opens it in a new tab.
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
  const services = enabledMusicServices(useAccountAccess());
  const [statuses, setStatuses] = useState<
    Partial<Record<MusicService, PlaylistStatus | null>>
  >({});
  const onStatus = useCallback(
    (service: MusicService, status: PlaylistStatus | null) =>
      setStatuses((prev) => ({ ...prev, [service]: status })),
    [],
  );

  const names = musicServiceList(services);
  const songs = `${trackCount} song${trackCount === 1 ? "" : "s"}`;
  const headline =
    kind === "hype" ? `Spin up ${songs} you'll hear` : `Save ${songs} to ${names}`;

  const order = kind === "hype" ? "ordered like the show" : "in show order";
  const length = approxMinutes != null ? `~${approxMinutes} min · ` : "";
  const text = `${length}${order} · drops onto your ${names}`;
  const sub = text.charAt(0).toUpperCase() + text.slice(1);

  const coverWord = artist.toLowerCase().split(" ")[0] ?? "hype";
  const shown = MUSIC_SERVICES.flatMap((service) => {
    const status = statuses[service];
    return status ? [{ service, ...status }] : [];
  });

  return (
    <div
      className="hype-card"
      data-testid={`hype-playlist-card-${kind}`}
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
          {services.map((service) => {
            const ServiceButton = BUTTONS[service];
            return (
              <ServiceButton
                key={service}
                showId={showId}
                performerId={performerId}
                kind={kind}
                artist={artist}
                onStatus={onStatus}
              />
            );
          })}
        </div>
        {services.includes("appleMusic") ? (
          <AppleMusicPublicNote showId={showId} kind={kind} performerId={performerId} />
        ) : null}
        {/* The live region stays mounted so screen readers announce text
            that appears in it; the messages themselves mount on demand. */}
        <div role="status" data-testid={`hype-card-${kind}-status`}>
          {shown.map(({ service, text, isError }) => (
            <div
              key={service}
              className={`hype-card__status${isError ? " hype-card__status--error" : ""}`}
            >
              {text}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
