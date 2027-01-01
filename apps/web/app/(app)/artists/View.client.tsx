"use client";

import { useMarkWent } from "@/lib/useMarkWent";
import { useState, useMemo, useEffect, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { clampPage } from "@/lib/pagination";
import { renderClock, useHydrated } from "@/lib/useHydrated";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { PaginationFooter } from "@/components/PaginationFooter";
import type { SortConfig } from "@/components/SortHeader";
import { useCompactMode } from "@/lib/useCompactMode";
import { useAccountAccess } from "@/lib/useAccountAccess";
import { activityParts, linkedSources, menuShowTargets } from "@/lib/catalog-format";
import {
  Button,
  CenteredMessage,
  EmptyState,
  Modal,
  RowMenu,
  type RowMenuItem,
} from "@/components/design-system";
import {
  CatalogHead,
  CatalogPhoto,
  CatalogSearch,
  FollowPill,
  RowRename,
  SortBar,
  SortButton,
} from "@/components/catalog/CatalogParts";
import { formatDateMedium, formatNextShow, InputMaxLength, SHOW_STATE_ACTIONS } from "@showbook/shared";

type SortField = "name" | "shows" | "firstSeen" | "lastSeen";
type Scope = "all" | "inShows" | "seenLive" | "following";

const SCOPE_LABELS: Record<Scope, string> = {
  all: "All artists",
  inShows: "In my shows",
  seenLive: "Seen live",
  following: "Following",
};

const SCOPE_BUTTONS: Array<[Scope, string]> = [
  ["all", "All"],
  ["inShows", "In my shows"],
  ["seenLive", "Seen live"],
  ["following", "Following"],
];

const DEFAULT_DIR: Record<SortField, "asc" | "desc"> = {
  name: "asc",
  shows: "desc",
  firstSeen: "desc",
  lastSeen: "desc",
};

const SORT_FIELDS: Array<[SortField, string]> = [
  ["name", "Name"],
  ["shows", "Activity"],
  ["firstSeen", "First seen"],
  ["lastSeen", "Last seen"],
];

const EMPTY_COPY: Record<Scope, { title: string; body: string }> = {
  all: {
    title: "No artists yet",
    body: "Artists show up here from the shows you log. Followed artists from your music service and search live in Discover.",
  },
  inShows: {
    title: "No artists from your shows yet",
    body: "Add a show to start tracking the artists you have tickets for or have seen.",
  },
  seenLive: {
    title: "You haven't seen any artists live yet",
    body: "Artists you've seen appear here once one of your shows has happened.",
  },
  following: {
    title: "Not following any artists yet",
    body: "Follow artists from Discover or your music service to see them here.",
  },
};

// The same two lines for an account with no music service on.
const EMPTY_BODY_NO_MUSIC: Partial<Record<Scope, string>> = {
  all: "Artists show up here from the shows you log. Artists you follow from search live in Discover.",
  following: "Follow artists from Discover to see them here.",
};

export default function ArtistsView({ serverToday }: { serverToday: string }) {
  const hydrated = useHydrated();
  const [sort, setSort] = useState<SortConfig<SortField>>({
    field: "lastSeen",
    dir: "desc",
  });
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [requestedPage, setCurrentPage] = useState(0);
  const compact = useCompactMode();
  const access = useAccountAccess();
  const PAGE_SIZE = compact ? 12 : 15;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);

  const { data: artists, isLoading, error } = trpc.performers.list.useQuery(undefined, {
    staleTime: 60_000,
  });
  // Slim per-show projection: the row menu needs performer ids, state
  // and date to find each artist's most recent ticketed or watching show.
  const { data: showsData } = trpc.shows.listSlim.useQuery(undefined, {
    staleTime: 60_000,
  });

  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const renameMutation = trpc.performers.rename.useMutation({
    onSuccess: () => {
      utils.performers.invalidate();
      // Headliner names on show cards reflect the alias too.
      utils.shows.invalidate();
    },
  });
  const deleteMutation = trpc.performers.delete.useMutation({
    onSuccess: () => {
      setDeleting(null);
      utils.performers.invalidate();
      utils.shows.invalidate();
      invalidateSidebarCounts();
    },
  });
  // Follow and unfollow flip the row at once (the request can take a few
  // seconds), roll back on error, then refetch.
  async function setFollowedInList(performerId: string, isFollowed: boolean) {
    await utils.performers.list.cancel();
    const prev = utils.performers.list.getData();
    utils.performers.list.setData(undefined, (old) =>
      old?.map((a) => (a.id === performerId ? { ...a, isFollowed } : a)),
    );
    return { prev };
  }
  const followMutation = trpc.performers.follow.useMutation({
    meta: { successToast: "Following artist" },
    onMutate: ({ performerId }) => setFollowedInList(performerId, true),
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) utils.performers.list.setData(undefined, ctx.prev);
    },
    onSettled: () => utils.performers.invalidate(),
  });
  const unfollowMutation = trpc.performers.unfollow.useMutation({
    meta: { successToast: "Unfollowed artist" },
    onMutate: ({ performerId }) => setFollowedInList(performerId, false),
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) utils.performers.list.setData(undefined, ctx.prev);
    },
    onSettled: () => utils.performers.invalidate(),
  });
  // A second click while a follow is in flight would send the opposite
  // request before the first lands: the pill is disabled until then, and
  // the menu item is ignored.
  const followBusyId = followMutation.isPending
    ? followMutation.variables?.performerId
    : unfollowMutation.isPending
      ? unfollowMutation.variables?.performerId
      : undefined;
  function toggleFollow(performerId: string, isFollowed: boolean) {
    if (followBusyId === performerId) return;
    if (isFollowed) unfollowMutation.mutate({ performerId });
    else followMutation.mutate({ performerId });
  }
  const { markWent } = useMarkWent();
  const updateStateMutation = trpc.shows.updateState.useMutation({
    onSuccess: () => {
      utils.shows.invalidate();
      utils.performers.invalidate();
      invalidateSidebarCounts();
    },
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
    let result = artists ?? [];

    if (search) {
      const q = search.toLowerCase();
      result = result.filter((a) => a.name.toLowerCase().includes(q));
    }

    switch (scope) {
      case "inShows":
        result = result.filter((a) => a.showCount > 0);
        break;
      case "seenLive":
        result = result.filter((a) => a.pastShowsCount > 0);
        break;
      case "following":
        result = result.filter((a) => a.isFollowed);
        break;
      case "all":
        break;
    }

    const flip = sort.dir === "asc" ? 1 : -1;
    // Artists not seen yet go last in both directions.
    const cmpStr = (a: string | null, b: string | null) => {
      if (a === b) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return a.localeCompare(b) * flip;
    };

    result = [...result].sort((a, b) => {
      switch (sort.field) {
        case "name":
          return cmpStr(a.name, b.name);
        case "shows":
          return (a.showCount - b.showCount) * flip;
        case "firstSeen":
          return cmpStr(a.firstSeen, b.firstSeen);
        case "lastSeen":
          return cmpStr(a.lastSeen, b.lastSeen);
      }
    });

    return result;
  }, [artists, search, sort, scope]);

  useEffect(() => {
    setCurrentPage(0);
  }, [search, sort.field, sort.dir, scope]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const currentPage = clampPage(requestedPage, totalPages);
  const nowMs = renderClock(hydrated, serverToday).getTime();
  const paged = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  function menuItems(artistId: string, artistName: string, isFollowed: boolean): RowMenuItem[] {
    const artistShows = (showsData ?? []).filter((show) =>
      show.performerIds.includes(artistId),
    );
    const { watching: watchingShow, ticketed: ticketedShow } = menuShowTargets(
      artistShows,
      new Date().toLocaleDateString("en-CA"),
    );

    const items: RowMenuItem[] = [
      { label: "Rename", onSelect: () => setEditingId(artistId) },
      {
        label: isFollowed ? "Unfollow" : "Follow",
        onSelect: () => toggleFollow(artistId, isFollowed),
      },
    ];
    if (watchingShow) {
      items.push({
        label: SHOW_STATE_ACTIONS.ticketed,
        hint: watchingShow.date ? formatDateMedium(watchingShow.date) : undefined,
        onSelect: () =>
          updateStateMutation.mutate({ showId: watchingShow.id, newState: "ticketed" }),
      });
    }
    if (ticketedShow) {
      items.push({
        label: SHOW_STATE_ACTIONS.past,
        hint: ticketedShow.date ? formatDateMedium(ticketedShow.date) : undefined,
        onSelect: () => markWent(ticketedShow.id),
      });
    }
    items.push({
      label: "Delete artist",
      danger: true,
      onSelect: () => setDeleting({ id: artistId, name: artistName }),
    });
    return items;
  }

  if (isLoading) {
    return (
      <div className="cat-page" aria-busy="true">
        <CatalogHead eyebrow="From your shows and follows" title="Artists" />
        <div className="cat-list">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="cat-skel" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return <CenteredMessage tone="error">Failed to load artists.</CenteredMessage>;
  }

  return (
    <div className="cat-page">
      <CatalogHead eyebrow="From your shows and follows" title="Artists" />

      <div className="cat-toolbar">
        <div className="cat-seg cat-seg--wrap" role="group" aria-label="Filter artists by scope">
          {SCOPE_BUTTONS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={scope === value}
              data-testid={
                value === "following" ? "artists-followed-only-toggle" : `artists-scope-${value}`
              }
              onClick={() => setScope(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <CatalogSearch value={search} onChange={setSearch} label="Filter artists" />
        <span className="cat-count">
          {filtered.length} artist{filtered.length !== 1 ? "s" : ""}
        </span>
      </div>

      <section className="cat-section" aria-labelledby="artists-list-title">
        <div className="cat-section__head">
          <h2 id="artists-list-title" className="cat-section__title">
            {search ? "Matching" : SCOPE_LABELS[scope]}
            <span className="cat-sr"> ·</span>{" "}
            <span className="cat-section__count">{filtered.length}</span>
          </h2>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            kind="artists"
            title={search ? "No artist matches" : EMPTY_COPY[scope].title}
            body={
              search
                ? "Try another spelling or clear the filter."
                : (!access.spotify && !access.appleMusic && EMPTY_BODY_NO_MUSIC[scope]) || EMPTY_COPY[scope].body
            }
            action={search ? undefined : <ArtistsEmptyActions />}
          />
        ) : (
          <>
            <SortBar fields={SORT_FIELDS} sort={sort} onToggle={toggleSort} />
            <div className="cat-th cat-th--artist" role="group" aria-label="Sort by">
              <span className="cat-th__pair">
                <SortButton field="name" label="Name" sort={sort} onToggle={toggleSort} />
              </span>
              <SortButton field="shows" label="Activity" sort={sort} onToggle={toggleSort} />
              <SortButton field="firstSeen" label="First seen" sort={sort} onToggle={toggleSort} />
              <SortButton field="lastSeen" label="Last seen" sort={sort} onToggle={toggleSort} />
              <span>Follow</span>
            </div>

            <div className="cat-list" data-testid="artists-list">
              {paged.map((artist) => {
                const activity = activityParts(artist.pastShowsCount, artist.futureShowsCount);
                return (
                  <RowMenu
                    key={artist.id}
                    label={artist.name}
                    items={menuItems(artist.id, artist.name, artist.isFollowed)}
                  >
                    <div className="cat-row cat-row--artist" data-testid="artist-row">
                      {editingId === artist.id ? (
                        <div className="cat-row__main">
                          <CatalogPhoto
                            src={`/api/performer-photo/${artist.id}`}
                            name={artist.name}
                            kind="artists"
                            round
                          />
                          <RowRename
                            initial={artist.name}
                            label={`Rename ${artist.name}`}
                            maxLength={InputMaxLength.performerName}
                            onCommit={(name) => {
                              setEditingId(null);
                              renameMutation.mutate({ performerId: artist.id, name });
                            }}
                            onCancel={() => setEditingId(null)}
                          />
                        </div>
                      ) : (
                        <Link href={`/artists/${artist.id}`} className="cat-row__main">
                          <CatalogPhoto
                            src={`/api/performer-photo/${artist.id}`}
                            name={artist.name}
                            kind="artists"
                            round
                          />
                          <span className="cat-row__text">
                            <span className="cat-row__name">{artist.name}</span>
                            <span className="cat-row__sub" data-testid="artist-linked">
                              {linkedSources([
                                ["Ticketmaster", Boolean(artist.ticketmasterAttractionId)],
                                ["MusicBrainz", Boolean(artist.musicbrainzId)],
                              ])}
                            </span>
                          </span>
                        </Link>
                      )}
                      <span className="cat-row__cell cat-row__act cat-activity">
                        {activity.length === 0
                          ? "No shows yet"
                          : activity.map((part, i) => (
                              <span key={part.text}>
                                {i > 0 && ", "}
                                {part.upcoming ? (
                                  <b>{part.text}</b>
                                ) : (
                                  <span className="cat-activity__past">{part.text}</span>
                                )}
                              </span>
                            ))}
                      </span>
                      <span className="cat-row__cell cat-row__first">
                        <span className="cat-hide-wide">First seen </span>
                        {artist.firstSeen ? formatDateMedium(artist.firstSeen) : "Not yet"}
                      </span>
                      <span className="cat-row__cell cat-row__last">
                        <span className="cat-hide-wide">Last seen </span>
                        {artist.lastSeen ? formatDateMedium(artist.lastSeen) : "Not yet"}
                        {artist.nextShow && (
                          <span className="cat-row__next">Next {formatNextShow(artist.nextShow, nowMs)}</span>
                        )}
                      </span>
                      <FollowPill
                        name={artist.name}
                        isFollowed={artist.isFollowed}
                        testId={`artist-follow-toggle-${artist.id}`}
                        pending={followBusyId === artist.id}
                        onToggle={() => toggleFollow(artist.id, artist.isFollowed)}
                      />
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
          itemLabel="artists"
          onPageChange={setCurrentPage}
        />
      )}

      {deleting && (
        <Modal title={`Delete ${deleting.name}?`} onClose={() => setDeleting(null)}>
          <p className="cat-card__text">
            This removes {deleting.name} from all your shows. It cannot be undone.
          </p>
          <div className="cat-card__actions">
            <Button
              variant="danger"
              disabled={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate({ performerId: deleting.id })}
            >
              Delete artist
            </Button>
            <Button variant="soft" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ArtistsEmptyActions() {
  return (
    <div
      data-testid="artists-empty-actions"
      style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}
    >
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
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
      <Link href="/discover" className="cat-back">
        Manage followed artists in Discover
        <ArrowRight aria-hidden="true" />
      </Link>
    </div>
  );
}
