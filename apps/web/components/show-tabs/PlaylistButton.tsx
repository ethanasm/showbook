"use client";

import { useCallback } from "react";
import { PLAN_WORDS } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { AppleMusicMark, SpotifyMark } from "@/components/BrandIcons";
import { MusicConnectModal } from "@/components/music/MusicConnectModal";
import { useAppleMusicConnection } from "@/components/music/useAppleMusicConnection";
import { useSpotifyConnection } from "@/components/spotify";
import {
  FEATURE_OFF_COPY,
  isFeatureOffError,
  MUSIC_SERVICE_NAME,
  type MusicService,
} from "@/lib/account-access";

export interface PlaylistStatus {
  text: string;
  isError?: boolean;
}

export interface PlaylistTarget {
  showId: string;
  performerId: string;
  /** 'hype' (pre-show, predicted) or 'heard' (post-show, actual). */
  kind: "hype" | "heard";
}

interface PlaylistButtonProps extends PlaylistTarget {
  /** Named in the playlist's title. */
  artist: string;
  onStatus: (service: MusicService, status: PlaylistStatus | null) => void;
}

interface Connection {
  requireConnection: (action: () => void | Promise<void>) => Promise<void>;
  modalOpen: boolean;
  closeModal: () => void;
  startConnect: () => void;
  error: string | null;
}

interface CreateResult {
  trackCount: number;
  requested: number;
  missing: unknown[];
}

/**
 * On an iPhone or iPad the Music app takes over music.apple.com links, and it
 * can't open one private playlist in the user's library, only the library
 * (https://developer.apple.com/forums/thread/692903). A public playlist's link
 * does open. An iPad says it is a Mac.
 */
function opensLibraryOnly(service: MusicService, url: string): boolean {
  return (
    service === "appleMusic" &&
    url.includes("/library/") &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
  );
}

/** What to tell the user when making the playlist failed. */
export function playlistErrorStatus(err: unknown, service: MusicService): PlaylistStatus {
  const name = MUSIC_SERVICE_NAME[service];
  // The switch was turned off after this card rendered. Retrying can't fix it.
  if (isFeatureOffError(err, service)) return { text: FEATURE_OFF_COPY[service] };
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("spotify_scopes_missing:")) {
    return {
      text: "Spotify needs an updated permission. Reconnect to continue.",
      isError: true,
    };
  }
  if (msg.includes("_not_connected")) {
    return { text: `Connect ${name} to create this playlist.` };
  }
  if (msg.includes("subscription_required")) {
    return { text: "Apple Music needs an active subscription to make playlists." };
  }
  if (msg.includes("unconfirmed")) {
    return {
      text: "Apple Music didn't confirm the playlist. Check your library before trying again.",
      isError: true,
    };
  }
  if (msg.includes("no_tracks_resolved")) {
    return { text: `We couldn't find any of these songs on ${name}.` };
  }
  if (msg.includes("needs_pro")) {
    return { text: `${PLAN_WORDS.predictionTitle}.` };
  }
  if (msg.includes("prediction_cold") || msg.includes("prediction_empty")) {
    return { text: "Not enough setlist data yet — try again closer to the show." };
  }
  if (msg.includes("setlist_empty")) {
    return { text: "No setlist on file yet — add songs from the Edit panel." };
  }
  // Mirrors the mobile card (`describePlaylistExportFailure`): a dead session
  // can't be fixed by retrying.
  const data = (err as { data?: { code?: string; httpStatus?: number } } | null)?.data;
  if (data?.code === "UNAUTHORIZED" || data?.httpStatus === 401) {
    return { text: "Session expired — sign in again to export." };
  }
  return { text: `${name} export failed. Try again in a moment.` };
}

/** One service's button: opens its playlist for this show, making it first if needed. */
function PlaylistButton({
  service,
  kind,
  artist,
  existingUrl,
  isCreating,
  create,
  connection,
  onStatus,
}: {
  service: MusicService;
  kind: PlaylistTarget["kind"];
  artist: string;
  existingUrl: string | null;
  isCreating: boolean;
  create: () => Promise<CreateResult>;
  connection: Connection;
  onStatus: PlaylistButtonProps["onStatus"];
}) {
  const name = MUSIC_SERVICE_NAME[service];
  const label = kind === "hype" ? "Hype playlist" : "I Heard";
  const Mark = service === "spotify" ? SpotifyMark : AppleMusicMark;
  // Spotify's button keeps the id it had when it was the only one.
  const testId = `hype-card-${kind}-${service === "spotify" ? "primary" : "apple-music"}`;

  const handleCreate = useCallback(async () => {
    onStatus(service, { text: `Building playlist on ${name}…` });
    try {
      const result = await create();
      onStatus(service, {
        text:
          result.missing.length > 0
            ? `Created — ${result.trackCount} of ${result.requested} found on ${name}`
            : `Created — ${result.trackCount} song${result.trackCount === 1 ? "" : "s"} on ${name}`,
      });
    } catch (err) {
      onStatus(service, playlistErrorStatus(err, service));
    }
  }, [create, name, onStatus, service]);

  const handleClick = useCallback(() => {
    if (existingUrl) {
      const library = opensLibraryOnly(service, existingUrl);
      if (library) {
        onStatus(service, {
          text: `It's in your Apple Music library, under Playlists. Look for "${kind === "hype" ? "Hype" : "I Heard"}: ${artist}".`,
        });
      }
      window.open(
        library ? "https://music.apple.com/library" : existingUrl,
        "_blank",
        "noopener,noreferrer",
      );
      return;
    }
    void connection.requireConnection(handleCreate);
  }, [artist, connection, existingUrl, handleCreate, kind, onStatus, service]);

  return (
    <>
      <button
        type="button"
        className="hype-card__cta hype-card__cta--active"
        onClick={handleClick}
        disabled={isCreating}
        data-testid={testId}
        data-existing={existingUrl ? "true" : "false"}
        aria-label={`${existingUrl ? "Open" : "Create"} ${label} on ${name}`}
      >
        <Mark size={13} /> {isCreating ? "Working…" : `Open in ${name}`}
      </button>
      <MusicConnectModal
        service={service}
        open={connection.modalOpen}
        ctaLabel={
          kind === "hype"
            ? "Connect to make a hype playlist for tonight's show."
            : `Connect to save tonight's setlist to ${name}.`
        }
        error={connection.error}
        onConnect={connection.startConnect}
        onClose={connection.closeModal}
      />
    </>
  );
}

export function SpotifyPlaylistButton({
  showId,
  performerId,
  kind,
  artist,
  onStatus,
}: PlaylistButtonProps) {
  const utils = trpc.useUtils();
  const connection = useSpotifyConnection();
  const existing = trpc.spotify.existingPlaylist.useQuery({ showId, kind, performerId });
  const refresh = {
    onSuccess: () =>
      void utils.spotify.existingPlaylist.invalidate({ showId, kind, performerId }),
  };
  const hype = trpc.spotify.createHypePlaylist.useMutation(refresh);
  const heard = trpc.spotify.createHeardPlaylist.useMutation(refresh);
  return (
    <PlaylistButton
      service="spotify"
      kind={kind}
      artist={artist}
      existingUrl={existing.data?.spotifyUrl ?? null}
      isCreating={hype.isPending || heard.isPending}
      create={() =>
        (kind === "hype" ? hype : heard).mutateAsync({ showId, performerId })
      }
      connection={connection}
      onStatus={onStatus}
    />
  );
}

/** Shown until the playlist exists: Apple puts the user's name on a public one. */
export function AppleMusicPublicNote(input: PlaylistTarget) {
  const existing = trpc.appleMusic.existingPlaylist.useQuery(input);
  if (existing.isLoading || existing.data) return null;
  return (
    <div className="hype-card__sub" data-testid={`hype-card-${input.kind}-public-note`}>
      Will be public on Apple Music, with your name
    </div>
  );
}

export function AppleMusicPlaylistButton({
  showId,
  performerId,
  kind,
  artist,
  onStatus,
}: PlaylistButtonProps) {
  const utils = trpc.useUtils();
  const connection = useAppleMusicConnection();
  const input = { showId, kind, performerId };
  const existing = trpc.appleMusic.existingPlaylist.useQuery(input);
  const create = trpc.appleMusic.createPlaylist.useMutation({
    meta: { errorToast: false },
    onSuccess: () => void utils.appleMusic.existingPlaylist.invalidate(input),
    onError: (err) => {
      // The server drops a connection Apple no longer accepts.
      if (err.message.includes("_not_connected")) {
        void utils.appleMusic.connectionStatus.invalidate();
      }
    },
  });
  return (
    <PlaylistButton
      service="appleMusic"
      kind={kind}
      artist={artist}
      existingUrl={existing.data?.url ?? null}
      isCreating={create.isPending}
      create={() => create.mutateAsync(input)}
      connection={connection}
      onStatus={onStatus}
    />
  );
}
