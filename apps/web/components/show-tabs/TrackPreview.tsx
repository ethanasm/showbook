"use client";

import { useCallback, useMemo, useState } from "react";
import { SpotifyMark } from "@/components/BrandIcons";
import { trpc } from "@/lib/trpc";
import { useAccountAccess } from "@/lib/useAccountAccess";
import {
  useMaybePreviewPlayer,
  usePreviewPlayer,
  type PreviewHandle,
} from "@/lib/preview-player";
import "./show-tabs.css";

/**
 * Phase 9 ▶ button — the 24px round play affordance that lives in the
 * third column of every setlist track row. Phase 1 shipped an empty
 * 24px slot at this exact position; this component slots straight
 * into it so the row's grid layout doesn't shift.
 *
 * States:
 *   - idle: ▶ glyph, ink color
 *   - active: animated waveform (mirrors the design handoff's
 *     `mlbar` keyframe at `music-layer.jsx:293`)
 *   - unavailable: muted ▶ with `cursor: not-allowed` + tooltip,
 *     fired whenever the resolver returns null preview AND we don't
 *     have a Premium driver wired
 *   - loading: muted ▶ with cursor: progress while
 *     `resolveTrackPreview` is in flight
 */

export interface TrackPreviewProps {
  /** Show id — used as the row's stable PreviewPlayer key. */
  showId: string;
  /** Row title — the search key for lazy resolution. */
  title: string;
  /** Cached preview URL when known, else null. */
  previewUrl: string | null;
  /** The song on Apple Music, cached with the clip. */
  storeUrl: string | null;
  /** Cached Spotify track id when known, else null. */
  spotifyTrackId: string | null;
}

/** The row's stable PreviewPlayer key. */
function previewKey(showId: string, title: string): string {
  return `${showId}:${title.toLowerCase()}`;
}

/**
 * Links to the song, only in the row that is playing: the Apple Music badge,
 * and Spotify for accounts that have it. Apple allows a
 * clip only next to a badge that opens the song. The artwork is
 * Apple's: at least 30px high, never restyled, one on the page at a time.
 */
export function PreviewSongLinks({
  showId,
  title,
  artist,
}: {
  showId: string;
  title: string;
  artist: string;
}) {
  const link = useMaybePreviewPlayer()?.storeLink;
  if (link?.key !== previewKey(showId, title)) return null;
  return (
    <div className="preview-links">
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        className="preview-links__apple"
        data-testid="preview-store-badge"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/apple-music-badge.svg"
          width={103}
          height={30}
          alt={`Listen to ${title} on Apple Music`}
        />
      </a>
      <SpotifySongLink title={title} artist={artist} />
    </div>
  );
}

/**
 * A search for the song, not a track link: finding the track would mean
 * putting Spotify's data beside Apple's clip, which its terms bar.
 */
function SpotifySongLink({ title, artist }: { title: string; artist: string }) {
  if (!useAccountAccess().spotify) return null;
  return (
    <a
      href={`https://open.spotify.com/search/${encodeURIComponent(`${title} ${artist}`)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="preview-links__spotify"
      aria-label={`Open in Spotify: ${title}`}
      data-testid="preview-spotify-link"
    >
      <SpotifyMark size={18} />
      <span>
        <small>Open in</small> Spotify
      </span>
    </a>
  );
}

export function TrackPreview(props: TrackPreviewProps) {
  const player = usePreviewPlayer();
  const [resolving, setResolving] = useState(false);
  const [resolved, setResolved] = useState<{
    previewUrl: string | null;
    storeUrl: string | null;
    spotifyTrackId: string | null;
  } | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const resolveMutation = trpc.setlistIntel.resolveTrackPreview.useMutation();

  const key = previewKey(props.showId, props.title);
  const isActive = player.currentTrackKey === key;

  const handle = useMemo<PreviewHandle>(
    () => ({
      key,
      previewUrl: resolved?.previewUrl ?? props.previewUrl,
      storeUrl: resolved?.storeUrl ?? props.storeUrl,
      spotifyTrackId: resolved?.spotifyTrackId ?? props.spotifyTrackId,
      label: props.title,
    }),
    [
      key,
      props.previewUrl,
      props.storeUrl,
      props.spotifyTrackId,
      props.title,
      resolved?.previewUrl,
      resolved?.storeUrl,
      resolved?.spotifyTrackId,
    ],
  );

  // Tap. Either toggle the currently-playing row, or resolve + play
  // a new row. Lazy resolve only kicks in when both fields are null
  // (the catalog cache didn't pre-populate this title).
  const onClick = useCallback(async () => {
    if (unavailable) return;
    if (isActive) {
      player.stop();
      return;
    }
    if (handle.previewUrl || handle.spotifyTrackId) {
      await player.play(handle, () => setUnavailable(true));
      return;
    }
    // Lazy-resolve via tRPC, then attempt to play. iOS Safari needs
    // `audio.play()` to be called synchronously within a user gesture;
    // the tRPC `await` below consumes that gesture, which is why the
    // post-resolve `player.play()` was being rejected as "unavailable"
    // on mobile web. Prime the audio element with a silent source now
    // so the real play() afterwards can ride the same activation.
    player.prime();
    setResolving(true);
    try {
      const next = await resolveMutation.mutateAsync({
        showId: props.showId,
        title: props.title,
      });
      setResolved(next);
      if (!next.previewUrl && !next.spotifyTrackId) {
        setUnavailable(true);
        return;
      }
      const resolvedHandle: PreviewHandle = {
        key,
        previewUrl: next.previewUrl,
        storeUrl: next.storeUrl,
        spotifyTrackId: next.spotifyTrackId,
        label: props.title,
      };
      await player.play(resolvedHandle, () => setUnavailable(true));
    } catch {
      // Resolver-side failure (no Spotify, rate-limit, fetch error) —
      // fall back to unavailable rather than throwing the row.
      setUnavailable(true);
    } finally {
      setResolving(false);
    }
  }, [
    handle,
    isActive,
    key,
    player,
    props.showId,
    props.title,
    resolveMutation,
    unavailable,
  ]);

  const disabled = unavailable || resolving;
  const title = unavailable
    ? "No preview available"
    : isActive
      ? "Stop"
      : resolving
        ? "Loading…"
        : "Play preview";

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={disabled && !isActive}
      aria-label={title}
      title={title}
      data-testid="track-preview-button"
      data-active={isActive ? "true" : "false"}
      data-unavailable={unavailable ? "true" : "false"}
      className={`track-preview${isActive ? " track-preview--active" : ""}${
        unavailable ? " track-preview--unavailable" : ""
      }`}
    >
      {isActive ? (
        <span className="track-preview__waveform" aria-hidden="true">
          <span className="track-preview__bar track-preview__bar--1" />
          <span className="track-preview__bar track-preview__bar--2" />
          <span className="track-preview__bar track-preview__bar--3" />
        </span>
      ) : (
        <svg
          width={9}
          height={9}
          viewBox="0 0 9 9"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M1 0.5 L8 4.5 L1 8.5 Z" fill="currentColor" />
        </svg>
      )}
    </button>
  );
}
