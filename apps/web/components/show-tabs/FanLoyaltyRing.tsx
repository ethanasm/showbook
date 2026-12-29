"use client";

import { trpc } from "@/lib/trpc";
import "./show-tabs.css";

interface FanLoyaltyRingProps {
  showId: string;
  /** Tighter ring + label for the right-rail variant. */
  compact?: boolean;
}

/**
 * Phase 7 — fan-loyalty donut. "You knew X of N played." Renders on
 * the Overview tab (past shows) when the music-layer-v2 flag is on for
 * the user; otherwise the slot is hidden entirely. Handles its own loading, disconnected, and
 * unresolved-setlist empty states.
 */
export function FanLoyaltyRing({ showId, compact = false }: FanLoyaltyRingProps) {
  const query = trpc.setlistIntel.fanLoyalty.useQuery(
    { showId },
    { staleTime: 60_000 },
  );

  if (query.isLoading) {
    return (
      <div
        className="fan-loyalty-ring fan-loyalty-ring--loading"
        data-testid="fan-loyalty-ring-loading"
        aria-hidden="true"
      />
    );
  }
  if (query.isError) {
    return (
      <div className="fan-loyalty-ring__empty" data-testid="fan-loyalty-ring-error">
        <div className="fan-loyalty-ring__empty-title">Fan loyalty</div>
        <div className="fan-loyalty-ring__empty-body">
          Spotify isn&rsquo;t answering right now. Try again later.
        </div>
      </div>
    );
  }
  if (!query.data) return null;
  if (!query.data.connected) {
    return (
      <div className="fan-loyalty-ring__empty" data-testid="fan-loyalty-ring-disconnected">
        <div className="fan-loyalty-ring__empty-title">Fan loyalty</div>
        <div className="fan-loyalty-ring__empty-body">
          Connect Spotify to see how many of these songs were already in your library.
        </div>
      </div>
    );
  }
  if (query.data.noData || query.data.totalCount === 0) {
    return (
      <div className="fan-loyalty-ring__empty" data-testid="fan-loyalty-ring-no-data">
        <div className="fan-loyalty-ring__empty-title">Fan loyalty</div>
        <div className="fan-loyalty-ring__empty-body">
          We couldn&rsquo;t find these songs on Spotify.
        </div>
      </div>
    );
  }

  const { savedCount, totalCount, playedCount } = query.data;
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
            ? `${totalCount} matched on Spotify`
            : "in your library before walking in"}
        </div>
      </div>
    </div>
  );
}
