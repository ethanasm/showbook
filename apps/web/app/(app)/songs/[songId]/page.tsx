"use client";

import { useEffect, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  Button,
  CenteredMessage,
  QueryBoundary,
} from "@/components/design-system";
import { appleMusicSearchUrl } from "@/lib/account-access";
import { useAccountAccess } from "@/lib/useAccountAccess";
import { AppleMusicMark, SpotifyMark } from "@/components/BrandIcons";
import { formatDateLong, formatDateMedium } from "@showbook/shared";
import "@/components/show-tabs/show-tabs.css";
import "./song-detail.css";

export default function SongDetailPage() {
  const params = useParams<{ songId: string }>();
  const router = useRouter();
  const songId = params?.songId ?? "";
  const access = useAccountAccess();

  const detailQuery = trpc.songs.byId.useQuery(
    { songId },
    { enabled: Boolean(songId) },
  );

  // Fire one telemetry ping per (mount, songId) pair.
  const telemetryFired = useRef<string | null>(null);
  useEffect(() => {
    if (!songId) return;
    if (telemetryFired.current === songId) return;
    telemetryFired.current = songId;
    void fetch("/api/telemetry/songs-view", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ surface: "detail", songId }),
    }).catch(() => {
      // best-effort.
    });
  }, [songId]);

  return (
    <QueryBoundary
      query={detailQuery}
      loadingLabel="Loading song…"
      errorFallback={() => (
        <CenteredMessage tone="error">
          Couldn&apos;t load this song.{" "}
          <Button variant="soft" onClick={() => router.back()}>
            Go back
          </Button>
        </CenteredMessage>
      )}
    >
      {(data) => {
        const { song, timesHeard, firstHeard, lastHeard, timeline, rarity } = data;
        const sparklinePoints = computeSparklinePoints(timeline);
        return (
          <div className="sd-page song-page">
            <Link href={`/artists/${song.performerId}`} className="sd-back">
              <ChevronLeft size={18} aria-hidden="true" />
              {song.performerName}
            </Link>

            <header className="song-hero">
              <div className="song-hero__kicker">Song you&apos;ve heard live</div>
              <h1 className="display-title song-hero__title">
                &ldquo;{song.title}&rdquo;
              </h1>
              <div className="song-hero__meta">
                <Link
                  href={`/artists/${song.performerId}`}
                  className="song-hero__artist"
                >
                  {song.performerName}
                </Link>
                {access.spotify && (
                  <Button
                    variant="soft"
                    size="sm"
                    href={`https://open.spotify.com/search/${encodeURIComponent(
                      `${song.performerName} ${song.title}`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="song-spotify-link"
                    icon={<SpotifyMark size={16} />}
                  >
                    Find on Spotify
                  </Button>
                )}
                {access.appleMusic && (
                  <Button
                    variant="soft"
                    size="sm"
                    href={appleMusicSearchUrl(`${song.performerName} ${song.title}`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="song-apple-music-link"
                    icon={<AppleMusicMark size={16} />}
                  >
                    Find on Apple Music
                  </Button>
                )}
              </div>
            </header>

            <div className="show-stat-row" data-testid="song-stat-row">
              <Stat
                label="Heard live"
                value={`${timesHeard} time${timesHeard === 1 ? "" : "s"}`}
              />
              {firstHeard && (
                <Stat
                  label="First"
                  value={formatDateLong(firstHeard.date)}
                  sub={firstHeard.venueName}
                  href={firstHeard.showId ? `/shows/${firstHeard.showId}` : undefined}
                />
              )}
              {lastHeard && lastHeard.date !== firstHeard?.date && (
                <Stat
                  label="Most recent"
                  value={formatDateLong(lastHeard.date)}
                  sub={lastHeard.venueName}
                  href={lastHeard.showId ? `/shows/${lastHeard.showId}` : undefined}
                />
              )}
              {rarity && (
                <Stat
                  label="In recent setlists"
                  value={`${rarity.fractionPct}%`}
                  sub={`${rarity.corpusHits} of ${rarity.corpusTotal} on this tour`}
                />
              )}
            </div>

            <div className={sparklinePoints ? "sd-cols song-cols" : "sd-stack"}>
              <section className="show-section">
                <header className="show-section__header">
                  <h2 className="show-section__title">
                    Your shows where it played
                    <span className="sr-only">, </span>
                    <span className="show-section__count">{timeline.length}</span>
                  </h2>
                </header>
                <div className="song-list" data-testid="song-show-list">
                  {timeline.map((row, idx) => (
                    <Link
                      key={`${row.showId ?? idx}-${row.date}`}
                      href={row.showId ? `/shows/${row.showId}` : "#"}
                      className="song-list__row"
                    >
                      <span className="song-list__date">
                        {formatDateMedium(row.date)}
                      </span>
                      <span className="song-list__venue">
                        {row.venueName}
                        {row.venueCity && (
                          <span className="song-list__city">{row.venueCity}</span>
                        )}
                      </span>
                      <span
                        className={`song-list__pos${row.isEncore ? " song-list__pos--encore" : ""}`}
                      >
                        {row.isEncore ? "Encore" : `Pos ${row.songIndex + 1}`}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>

              {timeline.length >= 2 && sparklinePoints && (
                <section className="show-section">
                  <header className="show-section__header">
                    <h2 className="show-section__title">
                      Where it tends to land in the set
                    </h2>
                  </header>
                  <Sparkline points={sparklinePoints} />
                </section>
              )}
            </div>
          </div>
        );
      }}
    </QueryBoundary>
  );
}

function Stat({
  label,
  value,
  sub,
  href,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string | null;
  href?: string;
}) {
  return (
    <div className="show-stat-cell">
      <div className="show-stat-cell__label">{label}</div>
      <div className="show-stat-cell__value">
        {href ? <Link href={href}>{value}</Link> : value}
      </div>
      {sub && <div className="show-stat-cell__sub">{sub}</div>}
    </div>
  );
}

interface SparklineTimelinePoint {
  date: string;
  sectionIndex: number;
  songIndex: number;
  isEncore: boolean;
}

/**
 * Normalize the timeline into 0..1 (x = chronological order, y =
 * position-in-set scaled by the max song-index across the timeline so
 * the sparkline reads "earlier vs later in the show" without us
 * having to compute setlist length per row). Pure helper (not a hook
 * — but named like one so the page-level call lives at the top of the
 * component for readability).
 */
function computeSparklinePoints(
  timeline: SparklineTimelinePoint[],
): Array<{ x: number; y: number; isEncore: boolean }> | null {
  if (timeline.length < 2) return null;
  const maxPosition = Math.max(
    ...timeline.map((r) => (r.isEncore ? r.songIndex + 24 : r.songIndex)),
    1,
  );
  return timeline.map((row, idx) => ({
    x: idx / Math.max(1, timeline.length - 1),
    y:
      (row.isEncore ? row.songIndex + 24 : row.songIndex) /
      Math.max(1, maxPosition),
    isEncore: row.isEncore,
  }));
}

function Sparkline({
  points,
}: {
  points: Array<{ x: number; y: number; isEncore: boolean }>;
}) {
  const W = 320;
  const H = 60;
  const PAD = 6;
  const path = points
    .map((p, i) => {
      const x = PAD + p.x * (W - PAD * 2);
      const y = H - PAD - p.y * (H - PAD * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <div data-testid="song-position-sparkline" className="song-spark">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        preserveAspectRatio="none"
        role="img"
        aria-label="Position in setlist across plays"
      >
        <path d={path} stroke="var(--ink)" strokeWidth={1.5} fill="none" />
        {points.map((p, i) => {
          const x = PAD + p.x * (W - PAD * 2);
          const y = H - PAD - p.y * (H - PAD * 2);
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={p.isEncore ? 3 : 2}
              fill={p.isEncore ? "var(--accent-strong)" : "var(--ink)"}
            />
          );
        })}
      </svg>
      <div className="song-spark__axis">
        <span>Earliest play</span>
        <span>Most recent</span>
      </div>
    </div>
  );
}
