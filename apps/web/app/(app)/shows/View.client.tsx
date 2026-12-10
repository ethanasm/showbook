"use client";

import { useSearchParams } from "next/navigation";
import ShowsListView from "@/components/shows-list/ShowsListView";
import { parseShowsView, type ShowsView } from "@/components/shows-list/helpers";

export default function ShowsScreen({ initialView }: { initialView: ShowsView }) {
  const searchParams = useSearchParams();
  const view = parseShowsView(searchParams.get("view") ?? undefined) ?? initialView;

  // Keyed on the view so each side starts from its own defaults (Upcoming
  // sorts soonest-first, Past newest-first) instead of carrying filters over.
  return (
    <ShowsListView
      key={view}
      mode={view === "upcoming" ? "upcoming" : "logbook"}
      // URL-only update: useSearchParams picks up history.replaceState, so
      // the toggle doesn't re-run the server page (and its prefetches).
      onViewChange={(next) => window.history.replaceState(null, "", `/shows?view=${next}`)}
    />
  );
}
