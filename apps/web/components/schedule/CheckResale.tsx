"use client";

import { ArrowUpRight } from "lucide-react";
import { formatPerformanceDay, getHeadliner, playsAt, resaleSearches } from "@showbook/shared";
import { Button, QueryBoundary } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { SmallPage, TileRow } from "./parts";

/** Where to look for a ticket once the sale is closed: the seller first, then the resale sites. */
export function CheckResale({ showId }: { showId: string }) {
  const query = trpc.shows.detail.useQuery({ showId });
  return (
    <SmallPage title="Check resale" back={`/shows/${showId}`}>
      <QueryBoundary query={query} loadingLabel="Loading show…" errorLabel="Couldn't load this show.">
        {(show) => {
          const title = getHeadliner(show);
          const seller = show.ticketUrl?.startsWith("https://") ? show.ticketUrl : null;
          return (
            <section className="sch-card">
              <div className="sch-head">
                <h2>{title}</h2>
                <p className="sch-small">
                  {[playsAt(show), show.venue.city, show.date ? formatPerformanceDay(show.date, "") : "Date pending"]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {seller && (
                <Button
                  variant="accent"
                  href={seller}
                  target="_blank"
                  rel="noreferrer"
                  icon={<ArrowUpRight aria-hidden="true" />}
                >
                  Check official seller
                </Button>
              )}
              <p className="sch-text">Search other marketplaces. Availability varies.</p>
              <ul className="sch-list">
                {resaleSearches(title).map(({ name, url }) => (
                  <li key={name}>
                    <TileRow icon={ArrowUpRight} label={name} href={url} />
                  </li>
                ))}
              </ul>
              <p className="sch-small">Searches use only the name of the show or artist.</p>
            </section>
          );
        }}
      </QueryBoundary>
    </SmallPage>
  );
}
