"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import {
  PreviewPlayerProvider,
  usePreviewPlayer,
} from "@/lib/preview-player";
import { initFullTrackDriver } from "@/lib/spotify-playback";
import { stateTransition } from "@/lib/show-state";
import { useMarkWent } from "@/lib/useMarkWent";
import { useAccountAccess } from "@/lib/useAccountAccess";
import {
  formatClockTime,
  formatDateRangeLong,
  formatDateMedium,
  effectiveShowState,
  hasShowDayArrived,
  showDaysAway,
  showDayWord,
  SHOW_STATE_LABELS,
  resolveShowSetlistsMap,
  type PerformerSetlistsMap,
} from "@showbook/shared";
import {
  getHeadliner,
  getHeadlinerId,
  isProductionShow,
  type ShowLike,
} from "@showbook/shared";
import { isVenuePlaceholder } from "@showbook/shared";
import {
  buildActualSongsFromSetlist,
  buildFestivalLineupEntries,
  countFestivalActualSongs,
} from "@/lib/show-accessors";
import { MediaSection } from "@/components/media";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Ticket } from "@/components/design-system";
import { KIND_LABELS } from "@/lib/kind-icons";
import { ShowTabs } from "./ShowTabs";
import { ShowPassCard } from "@/components/ShowPassCard";
import { OverviewTab, type OverviewLineupEntry } from "./OverviewTab";
import { DeleteShowConfirmModal } from "./DeleteShowConfirmModal";
import { SetlistTab, SetlistTabComingSoon, type ActualSong } from "./SetlistTab";
import {
  FestivalSetlistTab,
  type FestivalLineupSetlistEntry,
} from "./FestivalSetlistTab";
import { MediaTab } from "./MediaTab";
import { saveNotesOnLeave } from "@/lib/save-notes-on-leave";
import { NotesTab } from "./NotesTab";
import { FanLoyaltyRings } from "./FanLoyaltyRing";
import { PrimingStat } from "./PrimingStat";
import "./show-tabs.css";
import { useTrackTabView } from "./use-track-tab-view";
import { computeShowTabBadges, isHypePlaylistVisible, type ShowTabKey } from "./types";
import type { StatCell } from "./StatRow";

interface ShowDetailTabsViewProps {
  // The show payload is whatever `shows.detail` returns — typed loosely
  // because the page-level component pulls it via tRPC and we'd otherwise
  // duplicate the type chain. The `ShowLike` shape from
  // `@showbook/shared/show-accessors` covers the field set we read.
  show: ShowLike & {
    id: string;
    kind: "concert" | "theatre" | "comedy" | "festival" | "film" | "unknown";
    state: "past" | "ticketed" | "watching";
    ticketStatus?: "sold_out" | "cancelled" | null;
    date: string | null;
    endDate: string | null;
    /** HH:MM at the venue, once a listed performance was chosen. */
    showTime?: string | null;
    ticketUrl: string | null;
    seat: string | null;
    pricePaid: string | null;
    ticketCount: number;
    tourName: string | null;
    productionName: string | null;
    setlist: string[] | null;
    setlists: unknown;
    coverImageUrl: string | null;
    notes: string | null;
    venue: {
      id: string;
      name: string;
      city: string;
      stateRegion?: string | null;
      latitude?: number | null;
      longitude?: number | null;
    };
    showPerformers: Array<{
      role: "headliner" | "support" | "cast";
      sortOrder: number;
      characterName?: string | null;
      performer: { id: string; name: string; imageUrl?: string | null };
    }>;
  };
}

/**
 * 4-tab show detail (2026-05-16 redesign). Reads the `shows.detail`
 * payload.
 */
export function ShowDetailTabsView(props: ShowDetailTabsViewProps) {
  // Wrap in the PreviewPlayerProvider so every PredictedSetlistRow's
  // TrackPreview button shares the single audio element. Phase 9.
  return (
    <PreviewPlayerProvider>
      <ShowDetailTabsViewInner {...props} />
    </PreviewPlayerProvider>
  );
}

function ShowDetailTabsViewInner({ show }: ShowDetailTabsViewProps) {
  // The playlist cards and library stats need a music service.
  const access = useAccountAccess();
  const musicEnabled = access.spotify || access.appleMusic;
  const router = useRouter();
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  // Effective state: a ticketed show reads as past once its last day is
  // over, without waiting for the nightly DB transition. Uploads open
  // earlier: all day from the first day, since no start time is stored.
  const isPast =
    effectiveShowState(show.state, show.endDate ?? show.date) === "past";
  const canUploadMedia = isPast || hasShowDayArrived(show.date ?? show.endDate);
  const isFestival = show.kind === "festival";

  // Drives the delete-confirmation popup. Replaces the old
  // `window.confirm()` so the destructive action gets a styled,
  // dismissable Delete / Cancel prompt.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Same key <MediaSection> uses, so React Query shares one request
  // and the tab count stays in step with uploads and deletes.
  const mediaQuery = trpc.media.listForShow.useQuery({ showId: show.id });
  const mediaCount = mediaQuery.data?.length ?? 0;

  // Predicted-setlist query. Eligibility gate lives server-side; the
  // procedure returns the cold empty state for non-concert/festival
  // shows automatically.
  //
  // Festivals use the multi-artist procedure; everything else uses
  // the headliner-only one. Mutually exclusive `enabled` keeps the
  // pair from double-fetching.
  const predictionQuery = trpc.setlistIntel.predictedSetlist.useQuery(
    { showId: show.id },
    {
      enabled: !isPast && !isFestival,
      staleTime: 1000 * 60 * 5,
    },
  );
  const festivalPredictionsQuery =
    trpc.setlistIntel.predictedFestivalSetlists.useQuery(
      { showId: show.id },
      {
        enabled: !isPast && isFestival,
        staleTime: 1000 * 60 * 5,
      },
    );

  // Whether to hide the predicted songs. The tab waits for it, so a set the
  // account wants hidden never shows first.
  const preferencesQuery = trpc.preferences.get.useQuery(undefined, { enabled: !isPast });
  const spoilerPreference = preferencesQuery.data?.preferences.setlistSpoilers ?? undefined;

  // Phase 2 — inline song badges. Only fetch for past shows where
  // there's a setlist on record.
  const badgeQuery = trpc.shows.songBadges.useQuery(
    { showId: show.id },
    {
      enabled: isPast,
      staleTime: 1000 * 60 * 5,
    },
  );

  // Phase 9 — cached previews. Cheap (single read of the songs table
  // for the headliner). The row UI gracefully degrades when the
  // response is missing the title; the resolver mutation backfills on
  // first tap.
  const previewsQuery = trpc.setlistIntel.trackPreviewsForShow.useQuery(
    { showId: show.id },
    {
      staleTime: 1000 * 60 * 5,
    },
  );

  // Notes sent but not confirmed. The Notes tab unmounts when another tab
  // opens, so it gets them back from here, and tries again if saving failed.
  const [unsavedNotes, setUnsavedNotes] = useState<string | null>(null);
  const setNotes = trpc.shows.setNotes.useMutation({
    onMutate: ({ notes }) => setUnsavedNotes(notes),
    onSuccess: (_result, { notes }) => {
      utils.shows.detail.setData({ showId: show.id }, (prev) => (prev ? { ...prev, notes } : prev));
      setUnsavedNotes((prev) => (prev === notes ? null : prev));
      utils.shows.detail.invalidate({ showId: show.id });
    },
  });
  const setTicketStatus = trpc.shows.setTicketStatus.useMutation({
    onSuccess: () => {
      utils.shows.detail.invalidate({ showId: show.id });
    },
  });
  const deleteShow = trpc.shows.delete.useMutation({
    meta: { successToast: "Show deleted" },
    onSuccess: () => {
      // Same fan-out as useShowContextMenu.handleDelete — the Home rail,
      // shows lists, and sidebar counts all hold the deleted row otherwise.
      utils.shows.invalidate();
      utils.performers.invalidate();
      invalidateSidebarCounts();
      router.push(isPast ? "/shows?view=past" : "/shows?view=upcoming");
    },
    onError: () => {
      // Keep the user on the page so they can retry; the modal closed
      // optimistically on confirm, so just drop the in-flight flag.
      setConfirmingDelete(false);
    },
  });

  const setlistsMap: PerformerSetlistsMap = useMemo(
    () =>
      resolveShowSetlistsMap({
        setlists: show.setlists,
        legacySetlist: show.setlist,
        headlinerPerformerId: getHeadlinerId(show),
      }),
    [show],
  );

  const buildActualSongs = useCallback(
    (performerId: string): ActualSong[] =>
      buildActualSongsFromSetlist(setlistsMap[performerId]),
    [setlistsMap],
  );

  const actualSongs: ActualSong[] = useMemo(() => {
    if (!isPast) return [];
    const headlinerId = getHeadlinerId(show);
    if (!headlinerId) return [];
    return buildActualSongs(headlinerId);
  }, [buildActualSongs, isPast, show]);

  const actualSongCount = actualSongs.length;

  // Festivals: one entry per lineup artist. Past shows pull each
  // performer's setlist from the per-performer map; upcoming shows
  // pull each artist's prediction from the festival procedure.
  const festivalLineupSetlists: FestivalLineupSetlistEntry[] = useMemo(() => {
    if (!isFestival) return [];
    return buildFestivalLineupEntries({
      showPerformers: show.showPerformers,
      isPast,
      predictions: (festivalPredictionsQuery.data?.entries ?? null) as
        | Array<{
            performerId: string;
            prediction: FestivalLineupSetlistEntry["prediction"];
          }>
        | null,
      setlistsByPerformer: setlistsMap,
    });
  }, [
    festivalPredictionsQuery.data,
    isFestival,
    isPast,
    setlistsMap,
    show.showPerformers,
  ]);

  const festivalActualSongCount = useMemo(
    () =>
      countFestivalActualSongs({
        isFestival,
        isPast,
        entries: festivalLineupSetlists,
      }),
    [festivalLineupSetlists, isFestival, isPast],
  );

  // Stat row cells. Order mirrors the design handoff: VENUE / SEAT /
  // (PAID | ON STAGE) / (DOORS | DROVE).
  const cells: StatCell[] = useMemo(() => {
    const venueLabel = show.venue.name;
    const venueSub = isVenuePlaceholder(show.venue.city) ? undefined : show.venue.city;
    const seatLabel = show.seat ?? "—";
    const seatSub =
      show.ticketCount > 1 ? `${show.ticketCount} tickets` : "1 ticket";
    const priceLabel = show.pricePaid
      ? `$${parseFloat(show.pricePaid).toFixed(0)}`
      : "—";
    const priceSub =
      show.pricePaid && show.ticketCount > 1
        ? `$${(parseFloat(show.pricePaid) / show.ticketCount).toFixed(0)}/ea`
        : "";
    const stateLabel = SHOW_STATE_LABELS[isPast ? "past" : show.state];
    return [
      { label: "Venue", value: venueLabel, sub: venueSub, href: `/venues/${show.venue.id}` },
      { label: "Seat", value: seatLabel, sub: seatSub },
      { label: "Paid", value: priceLabel, sub: priceSub || undefined },
      { label: "State", value: stateLabel },
    ];
  }, [isPast, show]);

  const lineupEntries: OverviewLineupEntry[] = useMemo(() => {
    return [...show.showPerformers]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((sp) => ({
        performerId: sp.performer.id,
        name: sp.performer.name,
        role: sp.role,
        characterName: sp.characterName ?? null,
        sortOrder: sp.sortOrder,
      }));
  }, [show.showPerformers]);

  // For festivals, reduce the lineup predictions to the headliner's
  // confidence (single number for the tab-bar badge). Falls back to
  // null when the headliner entry didn't produce a hot prediction.
  const festivalHeadlinerConfidence: number | null = useMemo(() => {
    if (!isFestival || isPast) return null;
    const entries = festivalPredictionsQuery.data?.entries;
    if (!entries || entries.length === 0) return null;
    const headlinerEntry = entries.find((e) => e.role === "headliner");
    const p = headlinerEntry?.prediction;
    if (!p) return null;
    if (
      p.style === "stable" ||
      p.style === "rotating" ||
      p.style === "theatrical" ||
      p.style === "improvised"
    ) {
      return (p as { confidence: number }).confidence;
    }
    return null;
  }, [festivalPredictionsQuery.data, isFestival, isPast]);

  const badges = useMemo(
    () =>
      computeShowTabBadges({
        isPast,
        // Only show a confidence badge for hot predictions. Cold state
        // carries `confidence: 0`, which the badge formula would
        // otherwise render as "0%" — a misleading value when we
        // really mean "no prediction available yet". Phase 6 adds
        // theatrical + improvised — both report confidence as a
        // calibrated number so we surface them too.
        predictionConfidence: isFestival
          ? festivalHeadlinerConfidence
          : predictionQuery.data &&
              (predictionQuery.data.style === "stable" ||
                predictionQuery.data.style === "rotating" ||
                predictionQuery.data.style === "theatrical" ||
                predictionQuery.data.style === "improvised")
            ? predictionQuery.data.confidence
            : null,
        actualSongCount: isFestival ? festivalActualSongCount : actualSongCount,
        mediaCount,
        notesTrimmedLength: (show.notes ?? "").trim().length,
      }),
    [
      actualSongCount,
      festivalActualSongCount,
      festivalHeadlinerConfidence,
      isFestival,
      isPast,
      mediaCount,
      predictionQuery.data,
      show.notes,
    ],
  );

  const headlinerName = getHeadliner(show);
  const trackTabView = useTrackTabView({ showId: show.id, isPast });

  const { markWent } = useMarkWent();
  const handleEdit = useCallback(() => {
    router.push(`/add?editId=${show.id}`);
  }, [router, show.id]);
  const handleDelete = useCallback(() => {
    setConfirmingDelete(true);
  }, []);
  const handleConfirmDelete = useCallback(() => {
    deleteShow.mutate({ showId: show.id });
  }, [deleteShow, show.id]);
  const handleCancelDelete = useCallback(() => {
    setConfirmingDelete(false);
  }, []);
  const handleSaveNotes = useCallback(
    async (next: string) => {
      await setNotes.mutateAsync({ showId: show.id, notes: next });
    },
    [show.id, setNotes],
  );
  const handleLeaveWithNotes = useCallback(
    (notes: string) => saveNotesOnLeave(show.id, notes),
    [show.id],
  );
  const handleToggleTicketStatus = useCallback(
    (status: "sold_out" | "cancelled") => {
      // Toggle: clicking the active status clears it, otherwise set it
      // (which also replaces the other status since it's one column).
      const next = show.ticketStatus === status ? null : status;
      setTicketStatus.mutate({ showId: show.id, status: next });
    },
    [show.id, show.ticketStatus, setTicketStatus],
  );

  const mediaLineup = lineupEntries.map((entry) => ({
    id: entry.performerId,
    name: entry.name,
  }));

  // Music-layer slot for the Overview tab. Only rendered when the
  // FanLoyaltyRing is going to mount — past concerts and festivals.
  // Comedy, theatre, film, and unknown shows do not have song setlists,
  // so they omit the music-library loyalty prompt.
  const isMusicKind = show.kind === "concert" || show.kind === "festival";
  const musicLayerPlaceholder =
    isPast && musicEnabled && isMusicKind ? (
      <FanLoyaltyRings showId={show.id} />
    ) : null;

  const showLikeForGate: ShowLike = show;
  const isUnsupportedKind =
    show.kind !== "concert" && show.kind !== "festival";
  const isProduction = isProductionShow(showLikeForGate);
  // Festivals route to the multi-artist FestivalSetlistTab regardless
  // of an individual artist's prediction style, so the
  // setlist-style-gate logic below only consults the (single-artist)
  // predictionQuery for non-festival shows.
  const setlistStyle =
    !isFestival && predictionQuery.data && "style" in predictionQuery.data
      ? predictionQuery.data.style
      : "stable";

  // SI-05 — the pre-show hype playlist is hidden when the model can't
  // pick 25 high-confidence songs (rotating + improvised). Post-show
  // "I Heard" card is unaffected: it's deterministic from the actual
  // setlist. Stable + theatrical keep the card pre-show.
  const hypePlaylistEnabled = isHypePlaylistVisible({
    isPast,
    setlistStyle,
    musicEnabled,
  });

  // Phase 6 — theatrical + improvised join rotating as styles that
  // can pass through SetlistTab. We still hide the tab for unsupported
  // kinds + production shows.
  const setlistStylePassesGate =
    setlistStyle === "stable" ||
    setlistStyle === "cold" ||
    setlistStyle === "rotating" ||
    setlistStyle === "theatrical" ||
    setlistStyle === "improvised";
  // Festivals always show the setlist tab (per-artist predictions are
  // populated independently). For non-festivals, unsupported styles
  // still route to the SetlistTabComingSoon placeholder.
  const showSetlistTab = isFestival
    ? true
    : !isPast && (isUnsupportedKind || isProduction)
      ? false
      : !isPast && !setlistStylePassesGate
        ? false
        : true;
  const setlistPanel = isFestival ? (
    <FestivalSetlistTab
      showId={show.id}
      isPast={isPast}
      entries={festivalLineupSetlists}
      predictionsLoading={festivalPredictionsQuery.isLoading || preferencesQuery.isLoading}
      spoilerPreference={spoilerPreference}
      hypePlaylistEnabled={hypePlaylistEnabled}
      musicEnabled={musicEnabled}
      musicPending={!access.loaded}
      badgePayload={badgeQuery.data ?? null}
      trackPreviews={previewsQuery.data?.previews ?? null}
    />
  ) : !isPast && (isUnsupportedKind || isProduction) ? (
    <SetlistTabComingSoon style={show.kind} />
  ) : !showSetlistTab ? (
    <SetlistTabComingSoon style={setlistStyle} />
  ) : (
    <SetlistTab
      showId={show.id}
      performerId={getHeadlinerId(show) ?? ""}
      isPast={isPast}
      artistName={headlinerName}
      prediction={predictionQuery.data ?? null}
      predictionLoading={predictionQuery.isLoading || preferencesQuery.isLoading}
      spoilerPreference={spoilerPreference}
      actualSongs={actualSongs}
      hypePlaylistEnabled={hypePlaylistEnabled}
      musicEnabled={musicEnabled}
      musicPending={!access.loaded}
      badgePayload={badgeQuery.data ?? null}
      trackPreviews={previewsQuery.data?.previews ?? null}
    />
  );

  const overviewPanel = (
    <OverviewTab
      showId={show.id}
      isPast={isPast}
      state={show.state}
      kind={show.kind}
      cells={cells}
      lineup={lineupEntries}
      lineupLabel={show.kind === "theatre" ? "Cast" : "Lineup"}
      onMarkWent={
        stateTransition(show)?.target === "past" ? () => markWent(show.id) : undefined
      }
      ticketUrl={show.ticketUrl}
      onEdit={handleEdit}
      onAddToCalendarHref={`/api/shows/${show.id}/ical`}
      onDelete={handleDelete}
      ticketStatus={show.ticketStatus ?? null}
      onToggleTicketStatus={handleToggleTicketStatus}
      musicLayerPlaceholder={musicLayerPlaceholder}
      passCard={
        <ShowPassCard showId={show.id} date={show.date ?? null} over={isPast || show.ticketStatus === "cancelled"} />
      }
    />
  );

  // Only concerts + festivals have rotating setlist semantics — every
  // other kind drops the tab entirely rather than routing every visit
  // to a coming-soon placeholder.
  const hiddenTabs: ShowTabKey[] =
    show.kind === "concert" || show.kind === "festival" ? [] : ["setlist"];

  const mediaPanel = (
    <MediaTab
      showId={show.id}
      isPast={isPast}
      isMusicKind={isMusicKind}
      musicEnabled={musicEnabled}
      syncedSongCount={isFestival ? festivalActualSongCount : actualSongCount}
      hypePlaylistEnabled={hypePlaylistEnabled}
      venue={{
        id: show.venue.id,
        name: show.venue.name,
        // The map leaves out shows with no date.
        hasCoords:
          show.date !== null &&
          show.venue.latitude != null && show.venue.longitude != null,
      }}
      mediaCount={mediaCount}
      mediaSection={
        <MediaSection
          scope="show"
          showId={show.id}
          lineup={mediaLineup}
          canUpload={canUploadMedia}
        />
      }
    />
  );

  const notesPanel = (
    <NotesTab
      isPast={isPast}
      notes={show.notes ?? ""}
      unsaved={unsavedNotes}
      onSave={handleSaveNotes}
      onLeave={handleLeaveWithNotes}
    />
  );

  // The ticket is the page header; the tabs and their panels follow.
  return (
    <div className="sd-page" data-testid="show-detail-page">
      <FullTrackDriverMount />
      {confirmingDelete && (
        <DeleteShowConfirmModal
          showName={headlinerName}
          deleting={deleteShow.isPending}
          onConfirm={handleConfirmDelete}
          onCancel={handleCancelDelete}
        />
      )}
      <Link
        href={isPast ? "/shows?view=past" : "/shows"}
        className="sd-back"
      >
        <ChevronLeft size={18} aria-hidden="true" />
        Shows
      </Link>
      <ShowTicketHeader show={show} showPrimingStat={isPast && isMusicKind} />
      <ShowTabs
        showId={show.id}
        badges={badges}
        panels={{
          overview: overviewPanel,
          setlist: setlistPanel,
          media: mediaPanel,
          notes: notesPanel,
        }}
        hiddenTabs={hiddenTabs}
        onTabChange={trackTabView}
      />
    </div>
  );
}

/**
 * Phase 9 — mount the Web Playback SDK driver when the connected
 * user has Spotify Premium. Lazy: the SDK script tag is only
 * appended for premium accounts, so non-premium pages never pay
 * the load cost. Renders nothing.
 */
function FullTrackDriverMount() {
  const player = usePreviewPlayer();
  const spotifyStatus = trpc.spotify.connectionStatus.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const utils = trpc.useUtils();

  useEffect(() => {
    if (!spotifyStatus.data?.connected) return;
    if (spotifyStatus.data.product !== "premium") return;

    let cancelled = false;
    let driverHandle: { stop: () => Promise<void> } | null = null;

    void initFullTrackDriver({
      // The SDK re-asks for a fresh access token whenever its
      // internal one is near expiry. `spotify.playbackToken` is a
      // server-side wrapper around `ensureFreshUserToken` that
      // re-runs the refresh hop server-side and returns the bearer.
      getAccessToken: async () => {
        const token = await utils.spotify.playbackToken.fetch(undefined);
        if (!token) {
          throw new Error("Spotify playback token unavailable");
        }
        return token.accessToken;
      },
      onFatal: () => {
        player.setFullTrackDriver(null);
      },
    }).then((driver) => {
      if (cancelled) return;
      if (driver) {
        driverHandle = driver;
        player.setFullTrackDriver(driver);
      }
    });

    return () => {
      cancelled = true;
      if (driverHandle) {
        void driverHandle.stop().catch(() => undefined);
      }
      player.setFullTrackDriver(null);
    };
  }, [player, spotifyStatus.data, utils.spotify.playbackToken]);

  return null;
}

function ShowTicketHeader({
  show,
  showPrimingStat = false,
}: {
  show: ShowDetailTabsViewProps["show"];
  showPrimingStat?: boolean;
}) {
  const isPast =
    effectiveShowState(show.state, show.endDate ?? show.date) === "past";
  const headlinerName = getHeadliner(show);
  const dateLabel = show.date
    ? formatDateRangeLong(show.date, show.endDate)
    : "Date TBD";
  const days = showDaysAway(show.date);
  const kindLabel =
    (KIND_LABELS as Record<string, string>)[show.kind] ?? show.kind;
  const stateTag = isPast ? (
    <span className="sd-ticket__tag" data-testid="went-badge">
      Went
    </span>
  ) : (
    <span className="sd-ticket__tag">
      {SHOW_STATE_LABELS[show.state]}
    </span>
  );
  const place = [
    isVenuePlaceholder(show.venue.city) ? null : show.venue.city,
    show.venue.stateRegion ?? null,
  ]
    .filter(Boolean)
    .join(", ");

  let stub: React.ReactNode;
  if (isPast) {
    stub = (
      <div className="sd-ticket__stub">
        <span className="sd-ticket__big">Went</span>
        {showPrimingStat && <PrimingStat showId={show.id} />}
      </div>
    );
  } else if (days === null) {
    stub = (
      <div className="sd-ticket__stub">
        <span className="sd-ticket__big">TBD</span>
        <span className="sd-ticket__stub-label">date to come</span>
      </div>
    );
  } else if (days === 0) {
    stub = (
      <div className="sd-ticket__stub">
        <span className="sd-ticket__big">{showDayWord()}</span>
      </div>
    );
  } else if (days < 0) {
    // A multi-night run or festival that started but hasn't ended yet.
    stub = (
      <div className="sd-ticket__stub">
        <span className="sd-ticket__big">On now</span>
        {show.endDate && (
          <span className="sd-ticket__stub-label">
            until {formatDateMedium(show.endDate)}
          </span>
        )}
      </div>
    );
  } else {
    stub = (
      <div className="sd-ticket__stub" data-testid="show-countdown">
        <span className="sd-ticket__big">{days}</span>
        <span className="sd-ticket__stub-label">
          day{days === 1 ? "" : "s"} to go
        </span>
      </div>
    );
  }

  return (
    <header data-testid="show-tabs-header">
      <Ticket stub={stub} stubWidth={220}>
        <div className="sd-ticket__tags">
          <span className="sd-ticket__tag">{kindLabel}</span>
          {stateTag}
          {show.ticketStatus ? (
            <span
              className="sd-ticket__tag"
              data-testid={`ticket-status-${show.ticketStatus}`}
            >
              {show.ticketStatus === "sold_out" ? "Sold out" : "Cancelled"}
            </span>
          ) : null}
        </div>
        <h1 className="sd-ticket__title display-title">{headlinerName}</h1>
        <div className="sd-ticket__meta">
          <div>
            <div className="sd-ticket__strong">
              {[dateLabel, formatClockTime(show.showTime)].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div>
            <Link
              href={`/venues/${show.venue.id}`}
              className="sd-ticket__link"
            >
              {show.venue.name}
            </Link>
            {place && <div className="sd-ticket__soft">{place}</div>}
          </div>
          {show.tourName && (
            <div>
              <div className="sd-ticket__strong">{show.tourName}</div>
              <div className="sd-ticket__soft">Tour</div>
            </div>
          )}
        </div>
      </Ticket>
    </header>
  );
}
