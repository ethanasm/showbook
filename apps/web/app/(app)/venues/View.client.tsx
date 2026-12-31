"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { Plus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { clampPage } from "@/lib/pagination";
import { useIsDemo } from "@/lib/demo-context";
import { venuePhotoSrc } from "@/lib/venue-photo-fetch";
import { PaginationFooter } from "@/components/PaginationFooter";
import type { SortConfig } from "@/components/SortHeader";
import { useCompactMode } from "@/lib/useCompactMode";
import { linkedSources } from "@/lib/catalog-format";
import {
  Button,
  CenteredMessage,
  EmptyState,
  RowMenu,
  Tag,
  type RowMenuItem,
} from "@/components/design-system";
import {
  CatalogHead,
  CatalogPhoto,
  CatalogSearch,
  RowRename,
  SortBar,
  SortButton,
} from "@/components/catalog/CatalogParts";
import { InputMaxLength, isVenuePlaceholder } from "@showbook/shared";

type SortField = "name" | "state" | "city" | "past" | "future";

const DEFAULT_DIR: Record<SortField, "asc" | "desc"> = {
  name: "asc",
  state: "asc",
  city: "asc",
  past: "desc",
  future: "desc",
};

const SORT_FIELDS: Array<[SortField, string]> = [
  ["name", "Name"],
  ["city", "City"],
  ["state", "State"],
  ["past", "Past"],
  ["future", "Upcoming"],
];

export default function VenuesView() {
  const isDemo = useIsDemo();
  const [sort, setSort] = useState<SortConfig<SortField>>({
    field: "past",
    dir: "desc",
  });
  const [search, setSearch] = useState("");
  const [requestedPage, setCurrentPage] = useState(0);
  const compact = useCompactMode();
  const PAGE_SIZE = compact ? 12 : 15;
  const [editingVenueId, setEditingVenueId] = useState<string | null>(null);

  const { data, isLoading, error } = trpc.venues.list.useQuery(undefined, {
    staleTime: 60_000,
  });
  const utils = trpc.useUtils();
  const renameMutation = trpc.venues.rename.useMutation({
    onSuccess: () => utils.venues.invalidate(),
  });
  const followMutation = trpc.venues.follow.useMutation({
    meta: { successToast: "Following venue" },
    onSuccess: () => utils.venues.invalidate(),
  });
  const unfollowMutation = trpc.venues.unfollow.useMutation({
    meta: { successToast: "Unfollowed venue" },
    onSuccess: () => utils.venues.invalidate(),
  });

  const toggleSort = useCallback((field: SortField) => {
    setSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { field, dir: DEFAULT_DIR[field] },
    );
    setCurrentPage(0);
  }, []);

  const filtered = useMemo(() => {
    let result = data ?? [];

    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (v) =>
          v.name.toLowerCase().includes(q) ||
          v.city.toLowerCase().includes(q) ||
          (v.stateRegion ?? "").toLowerCase().includes(q),
      );
    }

    const flip = sort.dir === "asc" ? 1 : -1;
    const cmpStr = (a: string | null, b: string | null) => {
      if (a === b) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return a.localeCompare(b);
    };

    result = [...result].sort((a, b) => {
      switch (sort.field) {
        case "name":
          return cmpStr(a.name, b.name) * flip;
        case "state":
          return cmpStr(a.stateRegion, b.stateRegion) * flip;
        case "city":
          return cmpStr(a.city, b.city) * flip;
        case "past":
          return (a.pastShowsCount - b.pastShowsCount) * flip;
        case "future":
          return (a.futureShowsCount - b.futureShowsCount) * flip;
      }
    });

    return result;
  }, [data, search, sort]);

  useEffect(() => {
    setCurrentPage(0);
  }, [search, sort.field, sort.dir]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const currentPage = clampPage(requestedPage, totalPages);
  const paged = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  function menuItems(venueId: string, isFollowed: boolean): RowMenuItem[] {
    return [
      { label: "Rename", onSelect: () => setEditingVenueId(venueId) },
      {
        label: isFollowed ? "Unfollow" : "Follow",
        onSelect: () => {
          if (isFollowed) unfollowMutation.mutate({ venueId });
          else followMutation.mutate({ venueId });
        },
      },
    ];
  }

  if (isLoading) {
    return (
      <div className="cat-page" aria-busy="true">
        <CatalogHead eyebrow="Places you've been" title="Venues" />
        <div className="cat-list">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="cat-skel" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return <CenteredMessage tone="error">Failed to load venues.</CenteredMessage>;
  }

  return (
    <div className="cat-page">
      <CatalogHead eyebrow="Places you've been" title="Venues" />

      <div className="cat-toolbar">
        <CatalogSearch
          value={search}
          onChange={setSearch}
          label="Filter venues, cities, states"
        />
        <span className="cat-count">
          {filtered.length} venue{filtered.length !== 1 ? "s" : ""}
        </span>
      </div>

      <section className="cat-section" aria-labelledby="venues-list-title">
        <div className="cat-section__head">
          <h2 id="venues-list-title" className="cat-section__title">
            {search ? "Matching" : "All venues"}{" "}
            <span className="cat-section__count">{filtered.length}</span>
          </h2>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            kind="venues"
            title={search ? "No venue matches" : "No venues yet"}
            body={
              search
                ? "Try another city or clear the filter."
                : "Venues show up here from shows you log."
            }
            action={search ? undefined : <VenuesEmptyActions />}
          />
        ) : (
          <>
            <SortBar fields={SORT_FIELDS} sort={sort} onToggle={toggleSort} />
            <div className="cat-th cat-th--venue" role="group" aria-label="Sort by">
              <span className="cat-th__pair">
                <SortButton field="name" label="Name" sort={sort} onToggle={toggleSort} />
                <span aria-hidden="true">·</span>
                <SortButton field="city" label="City" sort={sort} onToggle={toggleSort} />
              </span>
              <SortButton field="state" label="State" sort={sort} onToggle={toggleSort} />
              <SortButton field="past" label="Past" sort={sort} onToggle={toggleSort} />
              <SortButton field="future" label="Upcoming" sort={sort} onToggle={toggleSort} />
              <span>Linked</span>
            </div>

            <div className="cat-list" data-testid="venues-list">
              {paged.map((v) => {
                const city = isVenuePlaceholder(v.city) ? null : v.city;
                const place = [city, v.stateRegion].filter(Boolean).join(", ");
                return (
                  <RowMenu
                    key={v.id}
                    label={v.name}
                    items={menuItems(v.id, v.isFollowed)}
                  >
                    <div className="cat-row cat-row--venue" data-testid="venue-row">
                      {editingVenueId === v.id ? (
                        <div className="cat-row__main">
                          <CatalogPhoto
                            src={venuePhotoSrc(v, isDemo)}
                            name={v.name}
                            kind="venue"
                          />
                          <RowRename
                            initial={v.name}
                            label={`Rename ${v.name}`}
                            maxLength={InputMaxLength.venueName}
                            onCommit={(name) => {
                              setEditingVenueId(null);
                              renameMutation.mutate({ venueId: v.id, name });
                            }}
                            onCancel={() => setEditingVenueId(null)}
                          />
                        </div>
                      ) : (
                        <Link href={`/venues/${v.id}`} className="cat-row__main">
                          <CatalogPhoto
                            src={venuePhotoSrc(v, isDemo)}
                            name={v.name}
                            kind="venue"
                          />
                          <span className="cat-row__text">
                            <span className="cat-row__name">
                              {v.name}
                              {v.isFollowed && <Tag tone="positive">Following</Tag>}
                            </span>
                            {place && (
                              <span className="cat-row__sub">
                                <span className="cat-hide-wide">{place}</span>
                                <span className="cat-only-wide">{city ?? ""}</span>
                              </span>
                            )}
                          </span>
                        </Link>
                      )}
                      <span className="cat-row__cell cat-row__state">
                        {v.stateRegion ?? ""}
                      </span>
                      <span
                        className={`cat-num cat-row__past${v.pastShowsCount === 0 ? " cat-num--zero" : ""}`}
                      >
                        <b>{v.pastShowsCount}</b>
                        <span className="cat-num__label"> past</span>
                      </span>
                      <span
                        className={`cat-num cat-row__up${v.futureShowsCount > 0 ? " cat-num--up" : " cat-num--zero"}`}
                      >
                        <b>{v.futureShowsCount}</b>
                        <span className="cat-num__label"> upcoming</span>
                      </span>
                      <span
                        className="cat-row__cell cat-row__linked"
                        data-testid="venue-linked"
                        data-tm-linked={Boolean(v.ticketmasterVenueId)}
                        data-places-linked={Boolean(v.googlePlaceId)}
                      >
                        {linkedSources([
                          ["Ticketmaster", Boolean(v.ticketmasterVenueId)],
                          ["Places", Boolean(v.googlePlaceId)],
                        ])}
                      </span>
                    </div>
                  </RowMenu>
                );
              })}
            </div>
          </>
        )}
      </section>

      {filtered.length > 0 && (
        <PaginationFooter
          currentPage={currentPage}
          totalPages={totalPages}
          pageSize={PAGE_SIZE}
          totalItems={filtered.length}
          itemLabel="venues"
          onPageChange={setCurrentPage}
        />
      )}
    </div>
  );
}

function VenuesEmptyActions() {
  return (
    <div
      data-testid="venues-empty-actions"
      style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}
    >
      <Button
        href="/shows?view=past&gmail=1"
        icon={<Image src="/google-g.svg" alt="" width={20} height={20} />}
      >
        Import from Gmail
      </Button>
      <Button href="/add" variant="soft" icon={<Plus aria-hidden="true" />}>
        Add a Show
      </Button>
    </div>
  );
}
