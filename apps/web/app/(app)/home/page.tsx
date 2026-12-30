import { Hydrate } from "@/lib/hydrate";
import {
  dehydrateState,
  getServerCaller,
  prefetch,
} from "@/lib/trpc-server";
import HomeView from "./View.client";

export default async function HomePage() {
  const caller = await getServerCaller();
  await Promise.all([
    prefetch("shows.list", {}, () => caller.shows.list({})),
    // Decides whether a new user is asked for a city, at the top of the page.
    prefetch("preferences.get", undefined, () => caller.preferences.get()),
  ]);

  return (
    <Hydrate state={dehydrateState()}>
      <HomeView />
    </Hydrate>
  );
}
