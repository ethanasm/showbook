"use client";

import { useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Map as MapIcon } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useIsDemo } from "@/lib/demo-context";
import { venuePhotoSrc } from "@/lib/venue-photo-fetch";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { VenueCoverageCard, VenueCoverageRows } from "@/components/alerts/VenueCoverage";
import { FollowButton } from "@/components/FollowButton";
import { ScrapeConfigSection } from "@/components/ScrapeConfigSection";
import { stateTransition } from "@/lib/show-state";
import { useMarkWent } from "@/lib/useMarkWent";
import { getHeadliner, getHeadlinerId, type ShowLike } from "@/lib/show-accessors";
import { lineupLinks } from "@/lib/catalog-format";
import {
  Button,
  Card,
  CenteredMessage,
  Field,
  FieldInput,
  Modal,
  QueryBoundary,
  Tag,
  type RowMenuItem,
  type ShowKind,
  type ShowState,
} from "@/components/design-system";
import {
  BackLink,
  CatalogPhoto,
  DetailSection,
  EmptyNote,
  StatCards,
  Truncated,
} from "@/components/catalog/CatalogParts";
import { DetailHero } from "@/components/catalog/DetailHero";
import { AnnouncementRow, HistoryRow } from "@/components/catalog/DetailRows";
import { MediaSection } from "@/components/media";
import {
  formatDateMedium,
  formatVenueLocation,
  isVenuePlaceholder,
  InputMaxLength,
  countsAsSeen,
  type Attendance,
} from "@showbook/shared";

type ShowData = ShowLike & {
  attendance?: Attendance | null;
  ticketStatus?: string | null;
  id: string;
  kind: ShowKind;
  state: ShowState;
  date: string | null;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
};

export default function VenueDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const isDemo = useIsDemo();
  const venueId = params?.id ?? "";

  const utils = trpc.useUtils();

  const detailQuery = trpc.venues.detail.useQuery(
    { venueId },
    { enabled: Boolean(venueId) },
  );
  // Null while the new screens are off; then the page is as it was.
  const { data: coverage } = trpc.venues.coverage.useQuery({ venueId }, { enabled: Boolean(venueId) });
  const announcementsQuery = trpc.venues.upcomingAnnouncements.useQuery(
    { venueId, limit: 100 },
    { enabled: Boolean(venueId) },
  );
  const userShowsQuery = trpc.venues.userShows.useQuery(
    { venueId },
    { enabled: Boolean(venueId) },
  );

  const followMutation = trpc.venues.follow.useMutation({
    meta: { successToast: "Following venue" },
    onMutate: async ({ venueId: id }) => {
      await utils.venues.detail.cancel({ venueId: id });
      const prev = utils.venues.detail.getData({ venueId: id });
      if (prev) {
        utils.venues.detail.setData({ venueId: id }, { ...prev, isFollowed: true });
      }
      return { prev };
    },
    onError: (_err, { venueId: id }, ctx) => {
      if (ctx?.prev) utils.venues.detail.setData({ venueId: id }, ctx.prev);
    },
    onSettled: () => {
      utils.venues.detail.invalidate({ venueId });
      utils.venues.coverage.invalidate();
      utils.venues.followed.invalidate();
      utils.venues.list.invalidate();
      utils.discover.followedFeed.invalidate();
      utils.discover.nearbyFeed.invalidate();
    },
  });

  const unfollowMutation = trpc.venues.unfollow.useMutation({
    meta: { successToast: "Unfollowed venue" },
    onMutate: async ({ venueId: id }) => {
      await utils.venues.detail.cancel({ venueId: id });
      const prev = utils.venues.detail.getData({ venueId: id });
      if (prev) {
        utils.venues.detail.setData({ venueId: id }, { ...prev, isFollowed: false });
      }
      return { prev };
    },
    onError: (_err, { venueId: id }, ctx) => {
      if (ctx?.prev) utils.venues.detail.setData({ venueId: id }, ctx.prev);
    },
    onSuccess: (data) => {
      if (data.deleted) router.push("/venues");
    },
    onSettled: () => {
      utils.venues.detail.invalidate({ venueId });
      utils.venues.coverage.invalidate();
      utils.venues.followed.invalidate();
      utils.venues.list.invalidate();
      utils.discover.followedFeed.invalidate();
      utils.discover.nearbyFeed.invalidate();
    },
  });

  const renameMutation = trpc.venues.rename.useMutation({
    onSuccess: () => utils.venues.detail.invalidate(),
  });
  const resetNameMutation = trpc.venues.resetName.useMutation({
    onSuccess: () => utils.venues.detail.invalidate(),
  });

  const amIAdmin = trpc.admin.amIAdmin.useQuery().data?.isAdmin ?? false;
  const adminRenameMutation = trpc.admin.renameVenue.useMutation({
    meta: { successToast: "Canonical name updated" },
    onSuccess: () => {
      utils.venues.detail.invalidate();
      utils.venues.followed.invalidate();
      utils.venues.list.invalidate();
    },
  });
  const adminUpdateLocationMutation = trpc.admin.updateVenueLocation.useMutation({
    meta: { successToast: "Venue location updated" },
    onSuccess: () => {
      utils.venues.detail.invalidate();
      utils.venues.followed.invalidate();
      utils.venues.list.invalidate();
    },
  });

  const invalidateSidebarCounts = useInvalidateSidebarCounts();

  const { markWent } = useMarkWent();
  const updateState = trpc.shows.updateState.useMutation({
    onSuccess: () => {
      utils.venues.userShows.invalidate();
      utils.venues.detail.invalidate();
      utils.shows.invalidate();
      invalidateSidebarCounts();
    },
  });

  const [deletingShow, setDeletingShow] = useState<{ id: string; title: string } | null>(null);
  const deleteShow = trpc.shows.delete.useMutation({
    meta: { successToast: "Show deleted" },
    onSuccess: () => {
      setDeletingShow(null);
      utils.venues.userShows.invalidate();
      utils.venues.detail.invalidate();
      utils.shows.invalidate();
      invalidateSidebarCounts();
    },
  });

  const userShows = useMemo(
    () => (userShowsQuery.data ?? []) as ShowData[],
    [userShowsQuery.data],
  );
  const upcoming = announcementsQuery.data ?? [];

  const stats = useMemo(() => {
    const dates = userShows
      .filter((show) => show.state !== "past" || countsAsSeen(show))
      .map((show) => show.date)
      .filter((d): d is string => !!d)
      .sort((a, b) => a.localeCompare(b));
    return { first: dates[0] ?? null, last: dates[dates.length - 1] ?? null };
  }, [userShows]);

  const followBusy = followMutation.isPending || unfollowMutation.isPending;

  function toggleFollow() {
    const venue = detailQuery.data;
    if (!venue || followBusy) return;
    if (venue.isFollowed) unfollowMutation.mutate({ venueId: venue.id });
    else followMutation.mutate({ venueId: venue.id });
  }

  function showMenu(show: ShowData, title: string): RowMenuItem[] {
    const items: RowMenuItem[] = [
      { label: "Edit show", onSelect: () => router.push(`/add?editId=${show.id}`) },
    ];
    const transition = stateTransition(show);
    if (transition) {
      items.push({
        label: transition.label,
        onSelect: () =>
          transition.target === "past"
            ? markWent(show.id)
            : updateState.mutate({ showId: show.id, newState: transition.target }),
      });
    }
    const headlinerId = getHeadlinerId(show);
    if (headlinerId) {
      items.push({ label: "Open artist page", href: `/artists/${headlinerId}` });
    }
    items.push({
      label: "Delete show",
      danger: true,
      onSelect: () => setDeletingShow({ id: show.id, title }),
    });
    return items;
  }

  return (
    <QueryBoundary
      query={detailQuery}
      loadingLabel="Loading venue…"
      errorFallback={() => (
        <CenteredMessage tone="error">
          Couldn&apos;t load venue.{" "}
          <Button variant="soft" size="sm" onClick={() => router.push("/discover")}>
            Back to Discover
          </Button>
        </CenteredMessage>
      )}
    >
      {(venue) => {
        const locationLine = formatVenueLocation({
          city: venue.city,
          stateRegion: venue.stateRegion,
          country: venue.country,
        });
        const canScrape =
          (venue.isFollowed || venue.hasShows) &&
          (amIAdmin || !venue.ticketmasterVenueId);
        return (
          <div className="cat-page cat-page--detail">
            <BackLink href="/venues">Venues</BackLink>

            <DetailHero
              photo={
                <CatalogPhoto
                  hero
                  src={venuePhotoSrc(venue, isDemo)}
                  alt={`${venue.name} venue photo`}
                  name={venue.name}
                  kind="venue"
                  credit={venue.photoCredit}
                />
              }
              eyebrow="Venue"
              name={venue.name}
              maxLength={InputMaxLength.venueName}
              onRename={(name) => renameMutation.mutate({ venueId: venue.id, name })}
              actions={
                <>
                  {!coverage && (
                    <FollowButton
                      isFollowed={venue.isFollowed}
                      isLoading={followBusy}
                      onToggle={toggleFollow}
                    />
                  )}
                  {venue.latitude != null && venue.longitude != null && (
                    <Button
                      variant="soft"
                      href={`/map?venue=${venue.id}`}
                      data-testid="view-on-map"
                      icon={<MapIcon aria-hidden="true" />}
                    >
                      View on map
                    </Button>
                  )}
                </>
              }
            >
              {locationLine && <p className="cat-hero__line">{locationLine}</p>}
              {venue.hasCustomName && (
                <p className="cat-hero__note">
                  Renamed by you.{" "}
                  <button
                    type="button"
                    className="cat-linkbtn"
                    onClick={() => resetNameMutation.mutate({ venueId: venue.id })}
                    disabled={resetNameMutation.isPending}
                  >
                    Reset to “{venue.canonicalName}”
                  </button>
                </p>
              )}
            </DetailHero>

            <StatCards
              stats={[
                { label: "Your visits", value: String(venue.userShowCount) },
                { label: "First seen", value: stats.first ? formatDateMedium(stats.first) : "Not yet" },
                { label: "Last seen", value: stats.last ? formatDateMedium(stats.last) : "Not yet" },
                {
                  label: "Upcoming",
                  value: String(venue.upcomingCount),
                  upcoming: venue.upcomingCount > 0,
                },
              ]}
            />

            <div className="cat-detail">
              <div className="cat-detail__main">
                {coverage && (
                  <VenueCoverageCard
                    venue={venue}
                    coverage={coverage}
                    isLoading={followBusy}
                    onToggleFollow={toggleFollow}
                    onMakeActive={() => followMutation.mutate({ venueId: detailQuery.data!.id })}
                  />
                )}
                <DetailSection title="Upcoming" count={upcoming.length} note="Soonest first">
                  {announcementsQuery.isLoading ? (
                    <EmptyNote>Loading announcements…</EmptyNote>
                  ) : upcoming.length === 0 ? (
                    <EmptyNote>
                      No upcoming announcements yet. New shows from this venue will appear
                      here as they go on sale.
                    </EmptyNote>
                  ) : (
                    <Truncated
                      items={upcoming}
                      limit={5}
                      moreLabel={(n) => `Show all ${n}`}
                      render={(a) => <AnnouncementRow key={a.id} a={a} />}
                    />
                  )}
                </DetailSection>

                {coverage && <VenueCoverageRows venue={venue} coverage={coverage} />}

                <DetailSection
                  title="Your shows"
                  count={userShows.length}
                  note={userShows.length > 0 ? "Newest first" : undefined}
                  testId="venue-your-shows"
                >
                  {userShowsQuery.isLoading ? (
                    <EmptyNote>Loading your history…</EmptyNote>
                  ) : userShows.length === 0 ? (
                    <EmptyNote>
                      No visits logged here yet. Shows you log at this venue will appear
                      with seats, spend and status.
                    </EmptyNote>
                  ) : (
                    userShows.map((s) => {
                      const title = getHeadliner(s);
                      return (
                        <HistoryRow
                          key={s.id}
                          show={{
                            ...s,
                            title,
                            lineup: lineupLinks(s.showPerformers, { skipHeadliners: true }),
                          }}
                          menu={showMenu(s, title)}
                        />
                      );
                    })
                  )}
                </DetailSection>

                <MediaSection scope="venue" venueId={venue.id} />
              </div>

              <aside className="cat-detail__side" aria-label="About this venue">
                <Card className="cat-card">
                  <h2 className="cat-card__title">Links</h2>
                  <div className="cat-tags" data-testid="venue-links">
                    <Tag tone={venue.googlePlaceId ? "positive" : "neutral"}>
                      {venue.googlePlaceId ? "Google Places linked" : "No Place ID"}
                    </Tag>
                    <Tag tone={venue.ticketmasterVenueId ? "positive" : "neutral"}>
                      {venue.ticketmasterVenueId ? "Ticketmaster linked" : "No Ticketmaster ID"}
                    </Tag>
                  </div>
                </Card>

                {/* Only for users the scrape procedures allow (a follow or a
                    show here). An admin can add a page to a venue Ticketmaster
                    lists too: some are listed but sell elsewhere. */}
                {canScrape && <ScrapeConfigSection venueId={venueId} venueName={venue.name} />}

                {amIAdmin && (
                  <AdminCard
                    canonicalName={venue.canonicalName}
                    city={venue.city}
                    stateRegion={venue.stateRegion}
                    country={venue.country}
                    outdoorSource={venue.outdoorSource}
                    namePending={adminRenameMutation.isPending}
                    locationPending={adminUpdateLocationMutation.isPending}
                    onSaveName={(name) => adminRenameMutation.mutate({ venueId: venue.id, name })}
                    onSaveLocation={(loc) =>
                      adminUpdateLocationMutation.mutate({ venueId: venue.id, ...loc })
                    }
                  />
                )}
              </aside>
            </div>

            {deletingShow && (
              <Modal title={`Delete ${deletingShow.title}?`} onClose={() => setDeletingShow(null)}>
                <p className="cat-card__text">This deletes the show. It cannot be undone.</p>
                <div className="cat-card__actions">
                  <Button
                    variant="danger"
                    disabled={deleteShow.isPending}
                    onClick={() => deleteShow.mutate({ showId: deletingShow.id })}
                  >
                    Delete show
                  </Button>
                  <Button variant="soft" onClick={() => setDeletingShow(null)}>
                    Cancel
                  </Button>
                </div>
              </Modal>
            )}
          </div>
        );
      }}
    </QueryBoundary>
  );
}

type Location = { city: string; stateRegion: string | null; country: string; outdoorSource: string | null };

/**
 * Admin-only edits to the shared venue record everyone sees: the
 * canonical name and the city, region and country.
 */
function AdminCard({
  canonicalName,
  city,
  stateRegion,
  country,
  outdoorSource,
  namePending,
  locationPending,
  onSaveName,
  onSaveLocation,
}: Location & {
  canonicalName: string;
  namePending: boolean;
  locationPending: boolean;
  onSaveName: (name: string) => void;
  onSaveLocation: (loc: Location) => void;
}) {
  const [editing, setEditing] = useState<"name" | "location" | null>(null);
  const [nameDraft, setNameDraft] = useState(canonicalName);
  const [cityDraft, setCityDraft] = useState(city);
  const [regionDraft, setRegionDraft] = useState(stateRegion ?? "");
  const [countryDraft, setCountryDraft] = useState(country);
  const [outdoorDraft, setOutdoorDraft] = useState(outdoorSource ?? "");
  const needsCity = isVenuePlaceholder(city);
  const location = formatVenueLocation({ city, stateRegion, country });

  function saveName() {
    const next = nameDraft.trim();
    setEditing(null);
    if (next && next !== canonicalName) onSaveName(next);
  }

  function saveLocation() {
    const next = {
      city: cityDraft.trim(),
      stateRegion: regionDraft.trim() || null,
      country: countryDraft.trim(),
      outdoorSource: outdoorDraft.trim() || null,
    };
    setEditing(null);
    if (!next.city || !next.country) return;
    const unchanged =
      next.city === city &&
      next.stateRegion === (stateRegion ?? null) &&
      next.country === country &&
      next.outdoorSource === outdoorSource;
    if (!unchanged) onSaveLocation(next);
  }

  return (
    <Card className="cat-card" data-testid="venue-admin">
      <h2 className="cat-card__title">
        Admin <span>for everyone</span>
      </h2>

      {editing === "name" ? (
        <form
          className="cat-card"
          onSubmit={(e) => {
            e.preventDefault();
            saveName();
          }}
        >
          <Field label="Canonical name">
            <FieldInput
              autoFocus
              value={nameDraft}
              maxLength={InputMaxLength.venueName}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setEditing(null);
                }
              }}
            />
          </Field>
          <div className="cat-card__actions">
            <Button type="submit" size="sm">
              Save
            </Button>
            <Button variant="soft" size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="cat-card__row">
          <span className="cat-card__row-text">
            <span className="cat-card__row-label">Canonical name</span>
            {canonicalName}
          </span>
          <Button
            variant="soft"
            size="sm"
            disabled={namePending}
            aria-label="Edit canonical name"
            onClick={() => {
              setNameDraft(canonicalName);
              setEditing("name");
            }}
          >
            Edit
          </Button>
        </div>
      )}

      {editing === "location" ? (
        <form
          className="cat-card"
          onSubmit={(e) => {
            e.preventDefault();
            saveLocation();
          }}
        >
          <Field label="City">
            <FieldInput autoFocus value={cityDraft} onChange={(e) => setCityDraft(e.target.value)} />
          </Field>
          <Field label="State or region">
            <FieldInput value={regionDraft} onChange={(e) => setRegionDraft(e.target.value)} />
          </Field>
          <Field label="Country">
            <FieldInput value={countryDraft} onChange={(e) => setCountryDraft(e.target.value)} />
          </Field>
          <Field label="Outdoors, says this page">
            <FieldInput
              type="url"
              pattern="https://.*"
              placeholder="https://, or empty for indoors"
              value={outdoorDraft}
              onChange={(e) => setOutdoorDraft(e.target.value)}
            />
          </Field>
          <div className="cat-card__actions">
            <Button type="submit" size="sm">
              Save
            </Button>
            <Button variant="soft" size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="cat-card__row">
          <span className="cat-card__row-text">
            <span className="cat-card__row-label">Location</span>
            {needsCity ? (
              <span className="cat-card__warn">Location missing, add a city</span>
            ) : (
              [location, outdoorSource && "outdoors"].filter(Boolean).join(" · ")
            )}
          </span>
          <Button
            variant="soft"
            size="sm"
            disabled={locationPending}
            aria-label="Edit location"
            onClick={() => {
              setCityDraft(city);
              setRegionDraft(stateRegion ?? "");
              setCountryDraft(country);
              setOutdoorDraft(outdoorSource ?? "");
              setEditing("location");
            }}
          >
            Edit
          </Button>
        </div>
      )}
    </Card>
  );
}
