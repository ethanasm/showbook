import { Hydrate } from "@/lib/hydrate";
import {
  dehydrateState,
  getRequestToday,
  getServerCaller,
  prefetch,
} from "@/lib/trpc-server";
import { parseShowsView, type ShowsView } from "@/components/shows-list/helpers";
import ShowsScreen from "./View.client";

// One Shows screen with an Upcoming | Past switch (the old /upcoming and
// /logbook routes redirect here, see next.config.ts). `?view=` picks the
// side; with no param we open Upcoming when there is anything coming up,
// otherwise Past.
export default async function ShowsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const caller = await getServerCaller();
  const [{ view }, counts, today] = await Promise.all([
    searchParams,
    caller.shows.countsByMode(),
    getRequestToday(),
    prefetch("shows.list", {}, () => caller.shows.list({})),
  ]);
  const fallback: ShowsView = counts.upcoming > 0 ? "upcoming" : "past";
  const initialView = parseShowsView(view) ?? fallback;

  return (
    <Hydrate state={dehydrateState()}>
      <ShowsScreen initialView={initialView} serverToday={today} />
    </Hydrate>
  );
}
