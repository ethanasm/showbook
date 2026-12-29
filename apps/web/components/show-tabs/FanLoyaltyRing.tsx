"use client";

import type { ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import {
  enabledMusicServices,
  MUSIC_SERVICE_NAME,
  musicServiceList,
  type MusicService,
} from "@/lib/account-access";
import { useAccountAccess } from "@/lib/useAccountAccess";
import "./show-tabs.css";

interface FanLoyaltyRingsProps {
  showId: string;
  /** Tighter ring + label for the right-rail variant. */
  compact?: boolean;
}

/**
 * "You knew X of N played" on the Overview tab of a past show: one ring per
 * music service the user has connected, or one prompt to connect.
 */
export function FanLoyaltyRings({ showId, compact = false }: FanLoyaltyRingsProps) {
  const access = useAccountAccess();
  const services = enabledMusicServices(access);
  const spotify = trpc.spotify.connectionStatus.useQuery(undefined, {
    enabled: access.spotify,
    staleTime: 60_000,
  });
  const apple = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    enabled: access.appleMusic,
    staleTime: 60_000,
  });
  if ((access.spotify && spotify.isLoading) || (access.appleMusic && apple.isLoading)) {
    return <RingLoading />;
  }
  const onSpotify = access.spotify && spotify.data?.connected === true;
  const onApple = access.appleMusic && apple.data?.connected === true;
  if (!onSpotify && !onApple) {
    return (
      <RingNote testId="fan-loyalty-ring-disconnected">
        Connect {musicServiceList(services)} to see how many of these songs were already
        in your library.
      </RingNote>
    );
  }
  const both = onSpotify && onApple;
  return (
    <>
      {onSpotify && <SpotifyRing showId={showId} compact={compact} named={both} />}
      {onApple && <AppleMusicRing showId={showId} compact={compact} named={both} />}
    </>
  );
}

interface ServiceRingProps {
  showId: string;
  compact: boolean;
  /** Name the service in the heading, when both rings show. */
  named: boolean;
}

function SpotifyRing({ showId, ...rest }: ServiceRingProps) {
  const query = trpc.setlistIntel.fanLoyalty.useQuery({ showId }, { staleTime: 60_000 });
  const counts = query.data?.connected
    ? { ...query.data, totalCount: query.data.noData ? 0 : query.data.totalCount }
    : null;
  return (
    <Ring
      service="spotify"
      isLoading={query.isLoading}
      isError={query.isError}
      counts={counts}
      {...rest}
    />
  );
}

function AppleMusicRing({ showId, ...rest }: ServiceRingProps) {
  const query = trpc.appleMusic.setlistInLibrary.useQuery(
    { showId },
    { staleTime: 60_000, retry: false },
  );
  const counts = query.data
    ? {
        totalCount: query.data.tracks.length,
        savedCount: query.data.tracks.filter((t) => t.saved).length,
        playedCount: query.data.playedCount,
      }
    : null;
  return (
    <Ring
      service="appleMusic"
      isLoading={query.isLoading}
      isError={query.isError}
      counts={counts}
      {...rest}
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

function RingNote({
  testId,
  title = "Fan loyalty",
  children,
}: {
  testId: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="fan-loyalty-ring__empty" data-testid={testId}>
      <div className="fan-loyalty-ring__empty-title">{title}</div>
      <div className="fan-loyalty-ring__empty-body">{children}</div>
    </div>
  );
}

function Ring({
  service,
  isLoading,
  isError,
  counts,
  compact,
  named,
}: {
  service: MusicService;
  isLoading: boolean;
  isError: boolean;
  counts: { savedCount: number; totalCount: number; playedCount: number } | null;
  compact: boolean;
  named: boolean;
}) {
  const name = MUSIC_SERVICE_NAME[service];
  const title = named ? `Fan loyalty · ${name}` : "Fan loyalty";
  if (isLoading) return <RingLoading />;
  if (isError) {
    return (
      <RingNote testId="fan-loyalty-ring-error" title={title}>
        {name} isn&rsquo;t answering right now. Try again later.
      </RingNote>
    );
  }
  if (!counts) return null;
  if (counts.totalCount === 0) {
    return (
      <RingNote testId="fan-loyalty-ring-no-data" title={title}>
        We couldn&rsquo;t find these songs on {name}.
      </RingNote>
    );
  }

  const { savedCount, totalCount, playedCount } = counts;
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
        <div className="fan-loyalty-ring__kicker">{title}</div>
        <div className="fan-loyalty-ring__count" data-testid="fan-loyalty-ring-count">
          You knew {savedCount} of {denominator} played
        </div>
        <div className="fan-loyalty-ring__sub">
          {totalCount < denominator
            ? `${totalCount} matched on ${name}`
            : "in your library before walking in"}
        </div>
      </div>
    </div>
  );
}
