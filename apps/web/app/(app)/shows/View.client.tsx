"use client";

import { useRouter, useSearchParams } from "next/navigation";
import ShowsListView from "@/components/shows-list/ShowsListView";
import { parseShowsView, type ShowsView } from "@/components/shows-list/helpers";

export default function ShowsScreen({ initialView }: { initialView: ShowsView }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = parseShowsView(searchParams.get("view") ?? undefined) ?? initialView;

  // Keyed on the view so each side starts from its own defaults (Upcoming
  // sorts soonest-first, Past newest-first) instead of carrying filters over.
  return (
    <ShowsListView
      key={view}
      mode={view === "upcoming" ? "upcoming" : "logbook"}
      onViewChange={(next) => router.replace(`/shows?view=${next}`, { scroll: false })}
    />
  );
}
