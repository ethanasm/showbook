import { Hydrate } from "@/lib/hydrate";
import {
  dehydrateState,
  getRequestToday,
  getServerCaller,
  prefetch,
} from "@/lib/trpc-server";
import DiscoverView from "./View.client";
import { DISCOVER_FEED_LIMIT } from "@showbook/shared";

export default async function DiscoverPage() {
  const caller = await getServerCaller();
  await Promise.all([
    prefetch("discover.followedFeed", { limit: DISCOVER_FEED_LIMIT }, () =>
      caller.discover.followedFeed({ limit: DISCOVER_FEED_LIMIT }),
    ),
    prefetch("discover.followedArtistsFeed", { limit: DISCOVER_FEED_LIMIT }, () =>
      caller.discover.followedArtistsFeed({ limit: DISCOVER_FEED_LIMIT }),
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
