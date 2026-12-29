"use client";

import type { ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { useAccountAccess } from "@/lib/useAccountAccess";
import "./show-tabs.css";

interface FanLoyaltyRingProps {
  showId: string;
  /** Tighter ring + label for the right-rail variant. */
  compact?: boolean;
}

/**
 * "You knew X of N played" on the Overview tab of a past show, from the
 * user's Apple Music library. Spotify has no ring: its terms bar listening
 * metrics (`docs/specs/spotify-policy.md`).
 */
export function FanLoyaltyRing({ showId, compact = false }: FanLoyaltyRingProps) {
  const enabled = useAccountAccess().appleMusic;
  const status = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    enabled,
    staleTime: 60_000,
  });
  const connected = enabled && status.data?.connected === true;
  const query = trpc.appleMusic.setlistInLibrary.useQuery(
    { showId },
    { enabled: connected, staleTime: 60_000, retry: false },
  );
  if (!enabled) return null;
  if (status.isLoading) return <RingLoading />;
  if (!connected) {
    return (
      <RingNote testId="fan-loyalty-ring-disconnected">
        Connect Apple Music to see how many of these songs were already in your library.
      </RingNote>
    );
  }
  if (query.isLoading) return <RingLoading />;
  if (query.isError) {
    return (
      <RingNote testId="fan-loyalty-ring-error">
        Apple Music isn&rsquo;t answering right now. Try again later.
      </RingNote>
    );
  }
  if (!query.data) return null;
  if (query.data.tracks.length === 0) {
    return (
      <RingNote testId="fan-loyalty-ring-no-data">
        We couldn&rsquo;t find these songs on Apple Music.
      </RingNote>
    );
  }
  return (
    <Ring
      totalCount={query.data.tracks.length}
      savedCount={query.data.tracks.filter((t) => t.saved).length}
      playedCount={query.data.playedCount}
      compact={compact}
    />
  );
}

function RingLoading() {
  return (
    <div
      className="fan-loyalty-ring fan-loyalty-ring--loading"
      data-testid="fan-loyalty-ring-loading"
      aria-hidden="true"
    />
  );
}

function RingNote({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <div className="fan-loyalty-ring__empty" data-testid={testId}>
      <div className="fan-loyalty-ring__empty-title">Fan loyalty</div>
      <div className="fan-loyalty-ring__empty-body">{children}</div>
    </div>
  );
}

function Ring({
  savedCount,
  totalCount,
  playedCount,
  compact,
}: {
  savedCount: number;
  totalCount: number;
  playedCount: number;
  compact: boolean;
}) {
  const pct = Math.round((savedCount / totalCount) * 100);
  const size = compact ? 92 : 112;
  const stroke = compact ? 3 : 4;
  const radius = size / 2 - stroke * 2;
  const circumference = 2 * Math.PI * radius;
  const dashFilled = (pct / 100) * circumference;
  const denominator = playedCount || totalCount;

  return (
    <div
      className={`fan-loyalty-ring${compact ? " fan-loyalty-ring--compact" : ""}`}
      data-testid="fan-loyalty-ring"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--rule)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--ink)"
          strokeWidth={stroke}
          strokeDasharray={`${dashFilled} ${circumference - dashFilled}`}
          strokeDashoffset={circumference / 4}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          strokeLinecap="square"
        />
        <text
          x={size / 2}
          y={size / 2 + 1}
          fill="var(--ink)"
          fontFamily="var(--font-sans), sans-serif"
          fontSize={size * 0.3}
          fontWeight={600}
          textAnchor="middle"
          dominantBaseline="middle"
          letterSpacing="-1"
        >
          {pct}
          <tspan fontSize={size * 0.16} fill="var(--muted)">
            %
          </tspan>
        </text>
      </svg>
      <div className="fan-loyalty-ring__label">
        <div className="fan-loyalty-ring__kicker">Fan loyalty</div>
        <div className="fan-loyalty-ring__count" data-testid="fan-loyalty-ring-count">
          You knew {savedCount} of {denominator} played
        </div>
        <div className="fan-loyalty-ring__sub">
          {totalCount < denominator
            ? `${totalCount} matched on Apple Music`
            : "in your library before walking in"}
        </div>
      </div>
    </div>
  );
}
