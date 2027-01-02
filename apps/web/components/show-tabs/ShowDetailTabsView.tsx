"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useShowSchedule } from "@/components/schedule";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import {
  PreviewPlayerProvider,
  usePreviewPlayer,
} from "@/lib/preview-player";
import { initFullTrackDriver } from "@/lib/spotify-playback";
import { useMarkWent } from "@/lib/useMarkWent";
import { useAccountAccess } from "@/lib/useAccountAccess";
import { useNow, type CopyState } from "@showbook/shared/hooks";
import {
  type Attendance,
  getHeadliner,
  getHeadlinerId,
  isProductionShow,
  resolveShowSetlistsMap,
  SHOW_STATE_ACTIONS,
  showDayArrived,
  showNight,
  savedCopyLine,
  type PerformerSetlistsMap,
  type ShowClock,
  type StagePlace,
  type ShowLike,
  countsAsSeen,
  runRange,
} from "@showbook/shared";
import {
  buildActualSongsFromSetlist,
  buildFestivalLineupEntries,
  countFestivalActualSongs,
  getHeadlinerImageUrl,
} from "@/lib/show-accessors";
import { MediaSection } from "@/components/media";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, MoreHorizontal, RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/components/design-system";
import { AttendanceModal, PlanModal, ShowHero, ShowMenu, TicketModal, type ShowEvening } from "@/components/show-page";
import { ShowTabs } from "./ShowTabs";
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
import { isHypePlaylistVisible, type ShowTabKey } from "./types";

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
    attendance?: Attendance | null;
    date: string | null;
    endDate: string | null;
    clock: ShowClock | null;
    schedule?: "postponed" | "cancelled" | null;
    plan: ShowEvening["plan"];
    listing: ShowEvening["listing"];
    venueInfo: ShowEvening["venueInfo"];
    news: ShowEvening["news"];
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
    place?: StagePlace | null;
    venue: {
      id: string;
      name: string;
      city: string;
      stateRegion?: string | null;
      latitude?: number | null;
      longitude?: number | null;
      googlePlaceId?: string | null;
      outdoorSource?: string | null;
    };
    showPerformers: Array<{
      role: "headliner" | "support" | "cast";
      sortOrder: number;
      characterName?: string | null;
      performer: { id: string; name: string; imageUrl?: string | null };
    }>;
  };
  /** When this copy came from the server. */
  savedAt?: number;
  /** Whether it may be out of date (`useCatchUp`). */
  copy?: CopyState;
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

function ShowDetailTabsViewInner({ show, savedAt, copy = "current" }: ShowDetailTabsViewProps) {
  // The playlist cards and library stats need a music service.
  const access = useAccountAccess();
  const router = useRouter();
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const now = useNow();
  const schedule = useShowSchedule(show.id)?.status ?? show.schedule;
  const night = showNight({ ...show, schedule }, now);
  const undated = trpc.sales.undated.useQuery({ showId: show.id }, { enabled: !show.date }).data;
  // A ticketed show reads as past once its night is over, without waiting for
  // the nightly job. Uploads open earlier: all day from the first day.
  const isPast = night.phase === "past";
  // Nothing was heard at a show they weren't at.
  const musicEnabled = (access.spotify || access.appleMusic) && (!isPast || countsAsSeen(show));
  const dayArrived = showDayArrived(show, now);
  const canUploadMedia = isPast || dayArrived;
  const [open, setOpen] = useState<"menu" | "plan" | "ticket" | "attendance" | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  // A dialog opened from the menu hands focus back to a row that has gone.
  const refocus = useCallback(() => {
    setTimeout(() => {
      if (document.activeElement === document.body) moreRef.current?.focus();
    });
  }, []);
  const close = useCallback(() => {
    setOpen(null);
    refocus();
  }, [refocus]);
  const isFestival = show.kind === "festival";

  // Drives the delete-confirmation popup. Replaces the old
  // `window.confirm()` so the destructive action gets a styled,
  // dismissable Delete / Cancel prompt.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Same key <MediaSection> uses, so React Query shares one request
  // and the tab count stays in step with uploads and deletes.
  const mediaQuery = trpc.media.listForShow.useQuery({ showId: show.id });
  const mediaCount = mediaQuery.data?.length ?? 0;
  const firstPhoto = mediaQuery.data?.find((m) => m.mediaType === "photo") ?? null;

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
      // A cancelled show counts in no list, total, artist or venue.
      utils.shows.invalidate();
      utils.performers.invalidate();
      utils.venues.invalidate();
      utils.songs.invalidate();
      invalidateSidebarCounts();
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
      refocus();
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

  const headlinerName = getHeadliner(show);
  const trackTabView = useTrackTabView({ showId: show.id, isPast });

  const { markWent } = useMarkWent();
  const handleDelete = useCallback(() => {
    setConfirmingDelete(true);
  }, []);
  const handleConfirmDelete = useCallback(() => {
    deleteShow.mutate({ showId: show.id });
  }, [deleteShow, show.id]);
  const handleCancelDelete = useCallback(() => {
    setConfirmingDelete(false);
    refocus();
  }, [refocus]);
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

  // Comedy, theatre and film have no song setlists, so no fan loyalty either.
  const isMusicKind = show.kind === "concert" || show.kind === "festival";
  const music =
    isPast && musicEnabled && isMusicKind ? (
      <>
        <PrimingStat showId={show.id} />
        <FanLoyaltyRings showId={show.id} />
      </>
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

  const headlinerId = getHeadlinerId(show);
  const artistHref = !isProduction && !isFestival && headlinerId ? `/artists/${headlinerId}` : undefined;
  const overviewPanel = (
    <OverviewTab
      show={show}
      night={night}
      now={now}
      note={(unsavedNotes ?? show.notes ?? "").trim()}
      lineup={lineupEntries.length === 1 && artistHref ? [] : lineupEntries}
      songs={isMusicKind ? actualSongs.map((song) => song.title) : []}
      music={music}
      photo={firstPhoto}
      onEditAttendance={() => setOpen("attendance")}
      onEditTicket={() => setOpen("ticket")}
      onEditPlan={() => setOpen("plan")}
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
        presents: Boolean(show.place),
        // The map leaves out shows with no date, and its pin is the
        // venue's own building, which another stage isn't in.
        hasCoords:
          show.date !== null &&
          !show.place &&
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

  const went = show.state === "ticketed" && dayArrived && night.phase !== "postponed" ? () => markWent(show.id) : undefined;
  const upcoming = show.state === "ticketed" && (night.phase === "ahead" || night.look === "night");

  // The one thing to do next, on the ticket's stub.
  const stubAction =
    night.phase === "wrap" ? (
      <Button onClick={went}>{SHOW_STATE_ACTIONS.past}</Button>
    ) : !upcoming ? null : show.ticketUrl ? (
      <Button href={show.ticketUrl} target="_blank" rel="noopener noreferrer" data-testid="action-open-tickets">
        Open tickets
        <ArrowUpRight size={18} aria-hidden="true" />
      </Button>
    ) : !show.seat ? (
      <Button onClick={() => setOpen("ticket")} data-testid="action-add-ticket-details">
        Add ticket details
      </Button>
    ) : null;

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
      {open === "plan" && <PlanModal show={show} onClose={close} />}
      {open === "attendance" && <AttendanceModal show={show} onClose={close} />}
      {open === "ticket" && <TicketModal show={show} onClose={close} />}
      {open === "menu" && (
        <ShowMenu
          show={show}
          artist={artistHref ? { href: artistHref, name: headlinerName } : null}
          over={isPast}
          onClose={close}
          onPlan={show.date && !isPast ? () => setOpen("plan") : undefined}
          onTicket={show.state === "watching" ? () => setOpen("ticket") : undefined}
          onWent={went}
          // A seller can be wrong about a cancellation, so that can still be taken back.
          onTicketStatus={isPast && show.ticketStatus !== "cancelled" ? undefined : handleToggleTicketStatus}
          onDelete={handleDelete}
        />
      )}
      <div className="sp-top">
        <Link href={isPast ? "/shows?view=past" : "/shows"} className="sd-back">
          <ArrowLeft size={18} aria-hidden="true" />
          Shows
        </Link>
        <button
          type="button"
          className="sp-more"
          ref={moreRef}
          aria-label="Show options"
          aria-haspopup="dialog"
          onClick={() => setOpen("menu")}
          data-testid="show-actions-more"
        >
          <MoreHorizontal size={20} aria-hidden="true" />
        </button>
      </div>
      {copy !== "current" && (
        <div className="sp-strip" role="status" data-testid="offline-strip">
          {copy === "offline" ? <WifiOff size={18} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
          <b>{savedCopyLine(savedAt, copy, show, now)}</b>
        </div>
      )}
      <header data-testid="show-tabs-header">
        <ShowHero
          show={show}
          night={night}
          title={headlinerName}
          titleHref={artistHref}
          run={undated && runRange(undated.runStart, undated.runEnd)}
          photo={getHeadlinerImageUrl(show)}
          offline={copy === "offline"}
          action={stubAction}
        />
      </header>
      <ShowTabs
        showId={show.id}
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
