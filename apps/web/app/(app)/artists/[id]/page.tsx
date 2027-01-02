"use client";

import { useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { FollowButton } from "@/components/FollowButton";
import { useSpotifyConnection } from "@/components/spotify/useSpotifyConnection";
import {
  Button,
  Card,
  CenteredMessage,
  EmptyState,
  QueryBoundary,
  Tag,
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
import { appleMusicSearchUrl } from "@/lib/account-access";
import { useAccountAccess } from "@/lib/useAccountAccess";
import { AppleMusicMark, SpotifyMark } from "@/components/BrandIcons";
import { formatDateMedium, formatNextShow, InputMaxLength, playsAt, presenterOf, type StagePlace } from "@showbook/shared";
import { getHeadliner, type ShowLike } from "@/lib/show-accessors";
import { lineupLinks } from "@/lib/catalog-format";

type ShowData = ShowLike & {
  id: string;
  /** The stage it is on, when that isn't the venue's own. */
  place?: StagePlace | null;
  kind: ShowKind;
  state: ShowState;
  date: string | null;
  endDate: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  tourName: string | null;
  productionName: string | null;
  venue: {
    id: string;
    name: string;
    city: string | null;
    stateRegion: string | null;
    country: string | null;
  };
};

export default function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const performerId = params?.id ?? "";

  const utils = trpc.useUtils();
  const { connection } = useSpotifyConnection();
  const access = useAccountAccess();

  const detailQuery = trpc.performers.detail.useQuery(
    { performerId },
    { enabled: Boolean(performerId) },
  );
  const userShowsQuery = trpc.performers.userShows.useQuery(
    { performerId },
    { enabled: Boolean(performerId) },
  );
  const upcomingQuery = trpc.performers.upcomingAnnouncements.useQuery(
    { performerId, limit: 100 },
    { enabled: Boolean(performerId) },
  );
  // Songs you've heard live: bounded server-side to the top 25. Hidden
  // when there are none so artists without setlist data show no empty card.
  // The page waits for this query before laying out (see QueryBoundary).
  const songsQuery = trpc.songs.list.useQuery(
    { performerId, limit: 25 },
    { enabled: Boolean(performerId), staleTime: 60_000 },
  );

  const followMutation = trpc.performers.follow.useMutation({
    meta: { successToast: "Following artist" },
    onMutate: async ({ performerId: id }) => {
      await utils.performers.detail.cancel({ performerId: id });
      const prev = utils.performers.detail.getData({ performerId: id });
      if (prev) {
        utils.performers.detail.setData({ performerId: id }, { ...prev, isFollowed: true });
      }
      return { prev };
    },
    onError: (_err, { performerId: id }, ctx) => {
      if (ctx?.prev) utils.performers.detail.setData({ performerId: id }, ctx.prev);
    },
    onSettled: () => {
      utils.performers.detail.invalidate({ performerId });
      utils.performers.followed.invalidate();
      utils.performers.list.invalidate();
    },
  });

  const unfollowMutation = trpc.performers.unfollow.useMutation({
    meta: { successToast: "Unfollowed artist" },
    onMutate: async ({ performerId: id }) => {
      await utils.performers.detail.cancel({ performerId: id });
      const prev = utils.performers.detail.getData({ performerId: id });
      if (prev) {
        utils.performers.detail.setData({ performerId: id }, { ...prev, isFollowed: false });
      }
      return { prev };
    },
    onError: (_err, { performerId: id }, ctx) => {
      if (ctx?.prev) utils.performers.detail.setData({ performerId: id }, ctx.prev);
    },
    onSettled: () => {
      utils.performers.detail.invalidate({ performerId });
      utils.performers.followed.invalidate();
      utils.performers.list.invalidate();
    },
  });

  const renameMutation = trpc.performers.rename.useMutation({
    onSuccess: () => {
      utils.performers.detail.invalidate();
      utils.performers.invalidate();
      // Headliner names on show cards reflect the alias too.
      utils.shows.invalidate();
    },
  });

  const resetNameMutation = trpc.performers.resetName.useMutation({
    onSuccess: () => {
      utils.performers.detail.invalidate();
      utils.performers.invalidate();
      utils.shows.invalidate();
    },
  });

  const userShows = useMemo(
    () => (userShowsQuery.data ?? []) as ShowData[],
    [userShowsQuery.data],
  );
  const upcoming = upcomingQuery.data ?? [];
  const songs = songsQuery.data ?? [];

  const followBusy = followMutation.isPending || unfollowMutation.isPending;

  function toggleFollow() {
    const performer = detailQuery.data;
    if (!performer || followBusy) return;
    if (performer.isFollowed) unfollowMutation.mutate({ performerId: performer.id });
    else followMutation.mutate({ performerId: performer.id });
  }

  return (
    <QueryBoundary
      // Wait for the songs too: they decide between one column and two, and
      // laying out before they land makes the page jump.
      query={{
        isLoading: detailQuery.isLoading || songsQuery.isLoading,
        error: detailQuery.error,
        data: detailQuery.data,
      }}
      loadingLabel="Loading artist…"
      errorFallback={() => (
        <CenteredMessage tone="error">
          Couldn&apos;t load artist.{" "}
          <Button variant="soft" size="sm" onClick={() => router.push("/artists")}>
            Back to artists
          </Button>
        </CenteredMessage>
      )}
    >
      {(performer) => {
        const seen = performer.showCount;
        const eyebrow =
          seen > 0 ? `Artist, in ${seen} of your shows` : "Artist";
        return (
          <div className="cat-page cat-page--detail">
            <BackLink href="/artists">Artists</BackLink>

            <DetailHero
              photo={
                <CatalogPhoto
                  hero
                  round
                  src={`/api/performer-photo/${performer.id}`}
                  alt={`${performer.name} portrait`}
                  name={performer.name}
                  kind="artists"
                  credit={performer.photoCredit}
                  // The photo route can find an artist's first photo as it
                  // serves it; its credit comes with a fresh read.
                  onLoaded={
                    performer.imageUrl
                      ? undefined
                      : () => void utils.performers.detail.invalidate({ performerId: performer.id })
                  }
                />
              }
              eyebrow={eyebrow}
              name={performer.name}
              maxLength={InputMaxLength.performerName}
              onRename={(name) => renameMutation.mutate({ performerId: performer.id, name })}
              actions={
                <>
                  <FollowButton
                    isFollowed={performer.isFollowed}
                    isLoading={followBusy}
                    onToggle={toggleFollow}
                  />
                  {performer.spotifyArtistId && connection.status === "connected" && (
                    <Button
                      variant="soft"
                      href={`https://open.spotify.com/artist/${performer.spotifyArtistId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${performer.name} in Spotify`}
                      data-testid="artist-open-in-spotify"
                      icon={<SpotifyMark size={20} />}
                    >
                      Open in Spotify
                    </Button>
                  )}
                  {access.appleMusic && (
                    <Button
                      variant="soft"
                      href={appleMusicSearchUrl(performer.name)}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="artist-find-on-apple-music"
                      icon={<AppleMusicMark size={20} />}
                    >
                      Find on Apple Music
                    </Button>
                  )}
                </>
              }
            >
              {performer.hasCustomName && (
                <p className="cat-hero__note">
                  Renamed by you.{" "}
                  <button
                    type="button"
                    className="cat-linkbtn"
                    onClick={() => resetNameMutation.mutate({ performerId: performer.id })}
                    disabled={resetNameMutation.isPending}
                  >
                    Reset to “{performer.canonicalName}”
                  </button>
                </p>
              )}
            </DetailHero>

            <StatCards
              stats={[
                { label: "Your shows", value: String(performer.showCount) },
                { label: "First seen", value: performer.firstSeen ? formatDateMedium(performer.firstSeen) : "Not yet" },
                { label: "Last seen", value: performer.lastSeen ? formatDateMedium(performer.lastSeen) : "Not yet" },
                ...(performer.nextShow
                  ? [{ label: "Your next show", value: formatNextShow(performer.nextShow), upcoming: true }]
                  : []),
                {
                  label: "Upcoming",
                  value: String(upcoming.length),
                  upcoming: upcoming.length > 0,
                },
              ]}
            />

            <div className={`cat-detail${songs.length === 0 ? " cat-detail--single" : ""}`}>
              <div className="cat-detail__main">
                <DetailSection
                  title="Upcoming"
                  count={upcoming.length}
                  note={upcoming.length > 0 ? "Soonest first" : undefined}
                  testId="artist-upcoming-section"
                >
                  {upcomingQuery.isLoading ? (
                    <EmptyNote>Loading upcoming shows…</EmptyNote>
                  ) : upcoming.length === 0 ? (
                    <EmptyNote>
                      No upcoming shows on sale. New dates for this artist will appear here
                      as they&apos;re announced.
                    </EmptyNote>
                  ) : (
                    <Truncated
                      items={upcoming}
                      limit={5}
                      moreLabel={(n) => `Show all ${n}`}
                      render={(a) => (
                        <AnnouncementRow key={a.id} a={a} testId="artist-upcoming-row" />
                      )}
                    />
                  )}
                </DetailSection>

                <DetailSection
                  title="Your shows"
                  count={userShows.length}
                  note="Newest first"
                  testId="artist-your-shows"
                >
                  {userShowsQuery.isLoading ? (
                    <EmptyNote>Loading your history…</EmptyNote>
                  ) : userShows.length === 0 ? (
                    <EmptyState
                      kind="artists"
                      title="No shows logged"
                      body="When this artist appears in your history, every visit will collect here."
                    />
                  ) : (
                    userShows.map((s) => (
                      <HistoryRow
                        key={s.id}
                        show={{
                          ...s,
                          title: getHeadliner(s),
                          lineup: lineupLinks(s.showPerformers, { excludeId: performer.id }),
                          venue: { id: presenterOf(s) ? undefined : s.venue.id, name: playsAt(s), city: s.venue.city },
                        }}
                      />
                    ))
                  )}
                </DetailSection>

                <MediaSection scope="performer" performerId={performer.id} />
              </div>

              {songs.length > 0 && (
                <aside className="cat-detail__side" aria-label="Songs">
                  <Card className="cat-card" data-testid="artist-songs-section">
                    <div className="cat-section__head">
                      <h2 className="cat-card__title">
                        Songs you&apos;ve heard live <span>{songs.length}</span>
                      </h2>
                      <span className="cat-section__note">Top by count</span>
                    </div>
                    <div className="cat-songs">
                      <Truncated
                        items={songs}
                        limit={8}
                        moreLabel={(n) => `Show top ${n}`}
                        render={(row) => (
                          <Link
                            key={row.songId}
                            href={`/songs/${row.songId}`}
                            className="cat-song"
                            data-testid="artist-songs-row"
                          >
                            <span className="cat-song__body">
                              <span className="cat-song__title">{row.title}</span>
                              <span className="cat-song__meta">
                                <span className="cat-song__date">
                                  Last heard {formatDateMedium(row.lastHeard)}
                                </span>
                                {row.isUserDebut && (
                                  <span title="You heard this song live exactly once">
                                    <Tag tone="neutral">Heard once</Tag>
                                  </span>
                                )}
                              </span>
                            </span>
                            <span
                              className={`cat-song__count${row.timesHeard > 1 ? "" : " cat-song__count--once"}`}
                            >
                              {row.timesHeard}×
                            </span>
                          </Link>
                        )}
                      />
                    </div>
                  </Card>
                </aside>
              )}
            </div>

            <div className="cat-tags" data-testid="artist-links">
              <Tag tone={performer.ticketmasterAttractionId ? "positive" : "neutral"}>
                {performer.ticketmasterAttractionId ? "Ticketmaster linked" : "No Ticketmaster ID"}
              </Tag>
              <Tag tone={performer.musicbrainzId ? "positive" : "neutral"}>
                {performer.musicbrainzId ? "MusicBrainz linked" : "No MusicBrainz ID"}
              </Tag>
            </div>
          </div>
        );
      }}
    </QueryBoundary>
  );
}
