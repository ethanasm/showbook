"use client";

import { ArrowUpRight, CloudSun } from "lucide-react";
import { forecastWait } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { useOnline } from "@/lib/useOnline";
import { CardLink, ShowCard } from "./cards";
import type { ShowEvening } from "./types";

/** An outdoor show's weather. An indoor one asks for nothing, and an old forecast goes away. */
export function ForecastCard({ show, now }: { show: Pick<ShowEvening, "id" | "venue">; now: number }) {
  const online = useOnline();
  const { data } = trpc.shows.forecast.useQuery(
    { showId: show.id },
    { enabled: online && Boolean(show.venue.outdoorSource), staleTime: 10 * 60_000, refetchInterval: forecastWait, retry: false },
  );
  if (!online || !data || Date.parse(data.validUntil) <= now) return null;
  return (
    <ShowCard title="Outdoor forecast" testId="forecast-card" action={<CloudSun size={24} aria-hidden="true" className="sp-sky" />}>
      <p>{data.line}</p>
      <CardLink href={data.legalUrl} external icon={<ArrowUpRight aria-hidden="true" />}>
        Apple Weather · Legal
      </CardLink>
    </ShowCard>
  );
}
