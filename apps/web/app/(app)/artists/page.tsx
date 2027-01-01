import { Hydrate } from "@/lib/hydrate";
import {
  dehydrateState,
  getRequestToday,
  getServerCaller,
  prefetch,
} from "@/lib/trpc-server";
import ArtistsView from "./View.client";

export default async function ArtistsPage() {
  const caller = await getServerCaller();
  const [today] = await Promise.all([
    getRequestToday(),
    prefetch("performers.list", undefined, () => caller.performers.list()),
    prefetch("shows.list", {}, () => caller.shows.list({})),
  ]);

  return (
    <Hydrate state={dehydrateState()}>
      <ArtistsView serverToday={today} />
    </Hydrate>
  );
}
