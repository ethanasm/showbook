import { Hydrate } from "@/lib/hydrate";
import {
  dehydrateState,
  getRequestToday,
  getServerCaller,
  prefetch,
} from "@/lib/trpc-server";
import DiscoverView from "./View.client";

export default async function DiscoverPage() {
  const caller = await getServerCaller();
  await Promise.all([
    prefetch("discover.followedFeed", { limit: 100 }, () =>
      caller.discover.followedFeed({ limit: 100 }),
    ),
    prefetch("discover.followedArtistsFeed", { limit: 100 }, () =>
      caller.discover.followedArtistsFeed({ limit: 100 }),
    ),
    prefetch("discover.nearbyFeed", {}, () => caller.discover.nearbyFeed({})),
    prefetch("discover.digestFeed", undefined, () =>
      caller.discover.digestFeed(),
    ),
    prefetch("venues.followed", undefined, () => caller.venues.followed()),
    prefetch("performers.followed", undefined, () =>
      caller.performers.followed(),
    ),
    prefetch("preferences.get", undefined, () => caller.preferences.get()),
    prefetch("discover.watchedAnnouncementIds", undefined, () =>
      caller.discover.watchedAnnouncementIds(),
    ),
    prefetch("discover.savedShows", undefined, () => caller.discover.savedShows()),
  ]);

  return (
    <Hydrate state={dehydrateState()}>
      {/* Computed here, once, so server and client sort the same way. */}
      <DiscoverView today={await getRequestToday()} />
    </Hydrate>
  );
}
