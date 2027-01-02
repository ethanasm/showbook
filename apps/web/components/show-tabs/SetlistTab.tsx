"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { SectionFrame } from "./SectionFrame";
import { SpoilerCurtain } from "./SpoilerCurtain";
import { HypePlaylistCardPlaceholder } from "./HypePlaylistCardPlaceholder";
import { HypePlaylistCard } from "./HypePlaylistCard";
import { PredictedSetlistRow } from "./PredictedSetlistRow";
import { EncoreDivider } from "./EncoreDivider";
import { DiscoveredRails } from "./DiscoveredRail";
import { RotatingSetlistView } from "./RotatingSetlistView";
import { TheatricalSetlistView } from "./TheatricalSetlistView";
import { ImprovisedSetlistView } from "./ImprovisedSetlistView";
import type {
  ImprovisedPrediction,
  PredictedSetlistResult,
  RotatingPrediction,
  SongBadge,
  SongBadgesMap,
  SpecialEventPrediction,
  TheatricalPrediction,
} from "@showbook/api";
import { PRO } from "@/components/pro-parts";
import { SetCountStrip } from "./SetCountStrip";
import { SpecialEventCard } from "./SpecialEventCard";
import { formatSetlistNote, PLAN_WORDS, type ActualSong } from "@showbook/shared";
import "./show-tabs.css";

const SPOILER_KEY_PREFIX = "showbook:setlist-tab:spoiler-shown:";

/** Hide every predicted set, none, or (the default) the ones the prediction asks to. */
export type SpoilerPreference = "style_default" | "always_blur" | "never_blur";

export interface SetlistTabBadgePayload {
  badges: SongBadgesMap;
  /** Lowercase-title → songId map for resolving badges to titles. */
  titleToSongId: Record<string, string>;
}

/**
 * Phase 9 — cached preview/URI map for the rows. Keyed by
 * lower(title) so each row's TrackPreview can flip to "ready" with
 * a single lookup. Values may carry null fields (no preview /
 * no Spotify match); the row's button degrades to disabled state.
 */
export type SetlistTrackPreviewMap = Record<
  string,
  { previewUrl: string | null; storeUrl: string | null; spotifyTrackId: string | null }
>;

interface SetlistTabProps {
  showId: string;
  /** Performer the tab is rendering — the show's headliner for
   *  single-artist concerts, the picked lineup artist on festivals. */
  performerId: string;
  isPast: boolean;
  artistName: string;
  /** Predicted-setlist tRPC response. Null while loading. */
  prediction:
    | PredictedSetlistResult
    | RotatingPrediction
    | TheatricalPrediction
    | ImprovisedPrediction
    | SpecialEventPrediction
    | null;
  /** When true, the predicted-setlist query is in-flight. */
  predictionLoading: boolean;
  /** Actual setlist (post-show). Each entry is `{ title, isEncore }`. */
  actualSongs?: ActualSong[];
  /** Phase 2 — song-badge data for the actual setlist's rows. The
   *  Predicted tab (pre-show) doesn't render badges, since the songs
   *  haven't been played yet. */
  badgePayload?: SetlistTabBadgePayload | null;
  /** `preferences.setlistSpoilers`; left out means `style_default`. */
  spoilerPreference?: SpoilerPreference;
  /**
   * Phase 3 — when true, render the real `HypePlaylistCard`
   * in the top slot; otherwise fall back to the P1 placeholder.
   * Resolved at the page level via `isHypePlaylistVisible`.
   */
  hypePlaylistEnabled?: boolean;
  /**
   * Whether the account has any music service on (`account.access`). When
   * false, nothing that offers a playlist export renders, the placeholder card included.
   * The page passes it; left out, the placeholder keeps rendering.
   */
  musicEnabled?: boolean;
  /**
   * True while `account.access` has not answered. The two-column layout is
   * kept with the playlist column empty, so the page does not collapse to
   * one column and re-expand. Nothing in it renders (and no music-service
   * query runs) until the answer is in.
   */
  musicPending?: boolean;
  /** Phase 9 — cached preview/URI map for the row play buttons. */
  trackPreviews?: SetlistTrackPreviewMap | null;
}

/** Resolve a row's title to (songId, badge) for the past variant. */
function resolveBadge(
  title: string,
  payload: SetlistTabBadgePayload | null | undefined,
): { songId: string | null; badge: SongBadge | undefined } {
  if (!payload) return { songId: null, badge: undefined };
  const songId = payload.titleToSongId[title.toLowerCase()] ?? null;
  const badge = songId ? payload.badges[songId] : undefined;
  return { songId, badge };
}

/** Phase 9 — resolve a row's title to its cached preview/URI pair. */
function resolvePreview(
  title: string,
  previews: SetlistTrackPreviewMap | null | undefined,
): { previewUrl: string | null; storeUrl: string | null; spotifyTrackId: string | null } {
  const hit = previews?.[title.toLowerCase()];
  return {
    // Without its store link (an entry cached by an older version) a clip may
    // not be played; null sends the tap to the server, which finds the link.
    previewUrl: hit?.storeUrl ? hit.previewUrl : null,
    storeUrl: hit?.storeUrl ?? null,
    spotifyTrackId: hit?.spotifyTrackId ?? null,
  };
}

export type { ActualSong };

export function SetlistTab(props: SetlistTabProps) {
  if (props.isPast) {
    return <SetlistTabPast {...props} />;
  }
  return <SetlistTabUpcoming {...props} />;
}

// ─────────────────────────────────────────────────────────────────────
// Upcoming variant
// ─────────────────────────────────────────────────────────────────────

function SetlistTabUpcoming(props: SetlistTabProps) {
  const {
    prediction,
    predictionLoading,
    artistName,
    hypePlaylistEnabled,
    trackPreviews,
  } = props;
  const musicPending = props.musicPending === true;
  const musicOff = props.musicEnabled === false && !musicPending;
  const [spoilerShown, setSpoilerShown] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem(`${SPOILER_KEY_PREFIX}${props.showId}`) === "1";
    } catch {
      return false;
    }
  });
  const reveal = useCallback(() => {
    setSpoilerShown(true);
    try {
      localStorage.setItem(`${SPOILER_KEY_PREFIX}${props.showId}`, "1");
    } catch {
      // localStorage can be blocked (private mode / SSR): the curtain
      // simply re-shows next visit, which is benign.
    }
  }, [props.showId]);

  if (predictionLoading) {
    return <SetlistTabLoadingState data-state="loading" />;
  }
  if (!prediction) {
    return <SetlistTabColdState reason="no_corpus" artistName={artistName} />;
  }
  if (prediction.style === "cold") {
    return (
      <SetlistTabColdState
        reason={prediction.reason}
        artistName={prediction.performerName ?? artistName}
        showId={props.showId}
      />
    );
  }
  // Phase 11 §15g — special-event short-circuit. When the router
  // matches a special-event rule, the prediction is intentionally
  // suppressed and we render the operator-curated explainer copy
  // plus a list of prior matching events.
  if (prediction.style === "special_event") {
    return (
      <SpecialEventCard
        copy={prediction.copy}
        pastEvents={prediction.pastEvents}
      />
    );
  }
  const spoilerPreference = props.spoilerPreference ?? "style_default";
  const curtain = (
    <SectionFrame title="Likely setlist">
      <SpoilerCurtain artistName={artistName} onReveal={reveal} />
    </SectionFrame>
  );
  if (prediction.style !== "stable" && spoilerPreference === "always_blur" && !spoilerShown) {
    return <div className="sd-stack">{curtain}</div>;
  }
  if (prediction.style === "rotating") {
    // Per SI-05: HypePlaylistCard is hidden for rotating performers —
    // a 25-song hype playlist is low-relevance when the model can't
    // pick the next 25 songs confidently.
    return <RotatingSetlistView prediction={prediction} />;
  }

  if (prediction.style === "theatrical") {
    // Theatrical KEEPS the hype playlist — the deterministic setlist
    // is hype-worthy and ordering-stable per Phase 6 §1.
    const totalCount =
      prediction.deterministicSetlist.length +
      prediction.rotatingSlots.length;
    const approxMinutes = totalCount > 0 ? Math.round(totalCount * 4) : null;
    return (
      <div className={hypePlaylistEnabled ? "sd-cols" : "sd-stack"}>
        <TheatricalSetlistView prediction={prediction} />
        {hypePlaylistEnabled && (
          <SectionFrame title="Hype playlist" bare>
            <HypePlaylistCard
              showId={props.showId}
              performerId={props.performerId}
              kind="hype"
              artist={artistName}
              trackCount={totalCount}
              approxMinutes={approxMinutes}
            />
          </SectionFrame>
        )}
      </div>
    );
  }

  if (prediction.style === "improvised") {
    // Per SI-05: HypePlaylistCard is HIDDEN for improvised — same
    // reasoning as rotating, the model can't pick the next 25 songs.
    return <ImprovisedSetlistView prediction={prediction} />;
  }

  // Render core + likely together so the "Likely setlist" surfaces a
  // full predicted set rather than only the ≥0.65 core. With a small
  // corpus (e.g. 6 setlists) the Bayesian smoothing keeps most songs
  // under 0.65, so showing only `core` would clip the prediction to
  // the few near-certain songs. The evidence string ("N of last M
  // shows") already differentiates strength to the reader.
  const allLikely = [...prediction.core, ...(prediction.likely ?? [])];
  const encore = allLikely.filter(
    (s) => s.role === "encore_open" || s.role === "encore_close",
  );
  const mainSet = allLikely.filter(
    (s) => s.role !== "encore_open" && s.role !== "encore_close",
  );
  const totalCount = mainSet.length + encore.length;
  // Hype playlist track count stays scoped to `core` so the
  // displayed count matches what the playlist actually gets (the
  // playlist builder reads `prediction.core` only — see
  // `packages/api/src/playlist-source.ts`).
  const hypeTotalCount = prediction.core.length;
  const hypeApproxMinutes =
    hypeTotalCount > 0 ? Math.round(hypeTotalCount * 4) : null;

  // Phase 11 §15f — set-count strip rendered above the predicted
  // setlist whenever the algorithm produced a non-null payload. Stable
  // predictions surface "1 set · ~22 songs"; rotating "2 sets · ~19
  // songs · ~165 min" once duration data arrives.
  const setCountPrediction =
    "setCountPrediction" in prediction ? prediction.setCountPrediction : null;

  const hidden =
    !spoilerShown &&
    (spoilerPreference === "always_blur" ||
      (spoilerPreference === "style_default" && prediction.spoilerBlurDefault));

  const rows = (
    <div className="predicted-grid" data-testid="predicted-setlist-grid">
      {mainSet.map((song, idx) => {
        const preview = resolvePreview(song.title, trackPreviews);
        return (
          <PredictedSetlistRow
            key={`main-${idx}-${song.title}`}
            position={idx + 1}
            title={song.title}
            artist={artistName}
            evidence={song.evidence}
            showId={props.showId}
            previewUrl={preview.previewUrl}
            storeUrl={preview.storeUrl}
            spotifyTrackId={preview.spotifyTrackId}
          />
        );
      })}
      {encore.length > 0 && (
        <>
          <EncoreDivider />
          {encore.map((song, idx) => {
            const preview = resolvePreview(song.title, trackPreviews);
            return (
              <PredictedSetlistRow
                key={`encore-${idx}-${song.title}`}
                position={idx + 1}
                title={song.title}
                artist={artistName}
                evidence={song.evidence}
                showId={props.showId}
                previewUrl={preview.previewUrl}
                storeUrl={preview.storeUrl}
                spotifyTrackId={preview.spotifyTrackId}
              />
            );
          })}
        </>
      )}
    </div>
  );

  return (
    <div className={musicOff ? "sd-stack" : "sd-cols"}>
      <div className="sd-stack">
        <ConfidenceBanner
          confidence={prediction.confidence}
          sampleSize={prediction.sampleSize}
          tourName={prediction.tourName}
          confidenceNote={
            'confidenceNote' in prediction ? prediction.confidenceNote : null
          }
        />
        <SetCountStrip prediction={setCountPrediction} />

        <SectionFrame title="Likely setlist" count={totalCount}>
          {hidden ? (
            <SpoilerCurtain artistName={artistName} onReveal={reveal} />
          ) : (
            <>
              {rows}
              {totalCount === 0 && <ThinPredictionEmpty />}
            </>
          )}
        </SectionFrame>

        {!hidden && totalCount > 0 && <PreviewCredit />}

        <p className="sd-footnote">
          {props.musicEnabled === false
            ? "The setlist locks in after the show. We\u2019ll pull the actual songs from setlist.fm."
            : "The setlist locks in after the show. We\u2019ll pull the actual songs from setlist.fm and offer to save tonight as a playlist."}
        </p>
      </div>

      {musicPending && <div className="sd-stack" data-testid="setlist-music-pending" />}
      {!musicOff && !musicPending && (
        <SectionFrame title="Hype playlist" bare>
          {hypePlaylistEnabled ? (
            <HypePlaylistCard
              showId={props.showId}
              performerId={props.performerId}
              kind="hype"
              artist={artistName}
              trackCount={hypeTotalCount}
              approxMinutes={hypeApproxMinutes}
            />
          ) : (
            <HypePlaylistCardPlaceholder
              artist={prediction.tourName ?? artistName}
              trackCount={hypeTotalCount}
              approxMinutes={hypeApproxMinutes}
            />
          )}
        </SectionFrame>
      )}
    </div>
  );
}

/** Apple asks for this credit wherever its preview clips play. */
function PreviewCredit() {
  return (
    <p className="sd-footnote" data-testid="preview-credit">
      Song previews provided courtesy of iTunes.
    </p>
  );
}

function ConfidenceBanner({
  confidence,
  sampleSize,
  tourName,
  confidenceNote,
}: {
  confidence: number;
  sampleSize: number;
  tourName: string | null;
  confidenceNote?: string | null;
}) {
  const pct = Math.round(confidence * 100);
  return (
    <div className="setlist-banner" data-testid="setlist-confidence-banner">
      <div className="setlist-banner__lead">
        <div className="setlist-banner__number setlist-banner__number--accent">
          {pct}
          <span className="setlist-banner__pct">%</span>
        </div>
        <div className="setlist-banner__label-block">
          <div className="setlist-banner__small-label">Confidence</div>
          <div className="setlist-banner__small-value">Steady set</div>
        </div>
      </div>
      <div className="setlist-banner__source">
        <div className="setlist-banner__source-label">Predicted from</div>
        <div className="setlist-banner__source-line">
          {tourName ? `${tourName} · ` : ""}
          {sampleSize} recent setlists
        </div>
        <div className="setlist-banner__source-sub">
          {confidenceNote
            ? confidenceNote
            : "From setlist.fm and your attended shows, recalibrated nightly"}
        </div>
      </div>
    </div>
  );
}

function ThinPredictionEmpty() {
  return (
    <p className="show-section__note">
      Not enough confidence in the predicted set to name specific songs
      yet. We&rsquo;ll fill it in as more recent setlists land.
    </p>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Cold + loading variants
// ─────────────────────────────────────────────────────────────────────

function SetlistTabColdState({
  reason,
  artistName,
  showId,
}: {
  reason: string;
  artistName: string;
  showId?: string;
}) {
  const copy = coldReasonCopy(reason, artistName);
  return (
    <div data-testid={`setlist-tab-cold-${reason}`} className="sd-state">
      <h2 className="sd-state__title">{copy.title}</h2>
      <p className="sd-state__body">{copy.body}</p>
      {reason === "needs_pro" && (
        <div className="pro">
          <Link href={showId ? `${PRO}?show=${showId}` : PRO} className="pro-link">{PLAN_WORDS.predictionLink}</Link>
        </div>
      )}
    </div>
  );
}

function SetlistTabLoadingState(props: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      data-testid="setlist-tab-loading"
      className="sd-skeleton"
      role="status"
      aria-busy="true"
      aria-label="Loading the setlist"
    >
      {Array.from({ length: 8 }).map((_, i) => (
         
        <div key={i} />
      ))}
    </div>
  );
}

function coldReasonCopy(
  reason: string,
  artistName: string,
): { title: string; body: string } {
  switch (reason) {
    case "needs_pro":
      return { title: PLAN_WORDS.predictionTitle, body: PLAN_WORDS.prediction };
    case "no_mbid":
      return {
        title: "We can't pull recent setlists for this performer yet",
        body: `We haven't matched ${artistName} to a MusicBrainz artist yet — that's the ID we use to fetch recent setlists. The nightly performer-MBID backfill runs at 04:30 ET against setlist.fm; the prediction will populate the next morning if a match exists. If ${artistName} truly isn't on MusicBrainz, this tab will stay empty.`,
      };
    case "no_corpus":
      return {
        title: "We're pulling recent setlists",
        body: `Hang tight while we fetch ${artistName}'s recent shows from setlist.fm. Check back in a few hours.`,
      };
    case "date_not_set":
      return {
        title: "Pick a night",
        body: "Once you commit to a date for this run, we'll show the predicted setlist for that specific night.",
      };
    case "wrong_kind":
      return {
        title: "Predicted setlists are for concerts + festivals",
        body: "Comedy and theatre shows don't have rotating setlist semantics — we skip the prediction for these.",
      };
    case "production_show":
      return {
        title: "Production show — no rotating setlist",
        body: "Theatre and festival production runs follow a script rather than a setlist. The Setlist tab is for performer-anchored predictions.",
      };
    case "no_headliner":
      return {
        title: "No headliner on this show",
        body: "We can't predict a setlist without a headliner performer. Try adding one from the Edit show panel.",
      };
    default:
      return {
        title: "Not enough data yet",
        body: "The prediction will populate once we have a recent setlist for this artist.",
      };
  }
}

// ─────────────────────────────────────────────────────────────────────
// Past variant — actual setlist
// ─────────────────────────────────────────────────────────────────────

function SetlistTabPast({
  artistName,
  actualSongs = [],
  hypePlaylistEnabled,
  showId,
  performerId,
  badgePayload,
  trackPreviews,
  musicEnabled,
  musicPending = false,
}: SetlistTabProps) {
  // Without a music service the second column (playlist export and the
  // save-to-library rail) has nothing to show, so the setlist takes the row.
  const musicOff = musicEnabled === false && !musicPending;
  const mainSet = actualSongs.filter((s) => !s.isEncore);
  const encore = actualSongs.filter((s) => s.isEncore);
  const total = actualSongs.length;
  const approxMinutes = total > 0 ? Math.round(total * 4) : null;
  if (total === 0) {
    return (
      <div data-testid="setlist-tab-past-empty" className="sd-state">
        <h2 className="sd-state__title">Setlist not in yet</h2>
        <p className="sd-state__body">
          We&rsquo;ll import {artistName}&rsquo;s setlist from setlist.fm
          during the next nightly run. You can also paste it in from Edit
          show.
        </p>
      </div>
    );
  }
  return (
    <div className={musicOff ? "sd-stack" : "sd-cols"}>
      <div className="sd-stack">
        <ActualBanner total={total} />
        <SectionFrame title="Setlist" count={total}>
          <div className="predicted-grid" data-testid="actual-setlist-grid">
            {mainSet.map((song, idx) => {
              const resolved = resolveBadge(song.title, badgePayload);
              const preview = resolvePreview(song.title, trackPreviews);
              return (
                <PredictedSetlistRow
                  key={`main-${idx}-${song.title}`}
                  position={idx + 1}
                  title={song.title}
                  artist={artistName}
                  evidence={formatSetlistNote(song.note)}
                  badge={resolved.badge}
                  songId={resolved.songId}
                  showId={showId}
                  previewUrl={preview.previewUrl}
                  storeUrl={preview.storeUrl}
                  spotifyTrackId={preview.spotifyTrackId}
                />
              );
            })}
            {encore.length > 0 && (
              <>
                <EncoreDivider />
                {encore.map((song, idx) => {
                  const resolved = resolveBadge(song.title, badgePayload);
                  const preview = resolvePreview(song.title, trackPreviews);
                  return (
                    <PredictedSetlistRow
                      key={`encore-${idx}-${song.title}`}
                      position={idx + 1}
                      title={song.title}
                      artist={artistName}
                      evidence={formatSetlistNote(song.note)}
                      badge={resolved.badge}
                      songId={resolved.songId}
                      showId={showId}
                      previewUrl={preview.previewUrl}
                      storeUrl={preview.storeUrl}
                      spotifyTrackId={preview.spotifyTrackId}
                    />
                  );
                })}
              </>
            )}
          </div>
        </SectionFrame>
        <PreviewCredit />
      </div>
      {musicPending && <div className="sd-stack" data-testid="setlist-music-pending" />}
      {!musicOff && !musicPending && (
        <div className="sd-stack">
          {hypePlaylistEnabled && (
            <SectionFrame title={`I Heard ${artistName}`} bare>
              <HypePlaylistCard
                showId={showId}
                performerId={performerId}
                kind="heard"
                artist={artistName}
                trackCount={total}
                approxMinutes={approxMinutes}
              />
            </SectionFrame>
          )}
          <DiscoveredRails showId={showId} />
        </div>
      )}
    </div>
  );
}

function ActualBanner({ total }: { total: number }) {
  return (
    <div
      className="setlist-banner"
      data-testid="setlist-actual-banner"
    >
      <div className="setlist-banner__lead">
        <div className="setlist-banner__number setlist-banner__number--ink">
          {total}
        </div>
        <div className="setlist-banner__label-block">
          <div className="setlist-banner__small-label">Songs played</div>
          <div className="setlist-banner__small-value">Confirmed</div>
        </div>
      </div>
      <div className="setlist-banner__source">
        <div className="setlist-banner__source-label">Source of truth</div>
        <div className="setlist-banner__source-line">
          setlist.fm + your edits
        </div>
        <div className="setlist-banner__source-sub">
          Amend the setlist any time from Edit show
        </div>
      </div>
    </div>
  );
}

/**
 * Phase-1 "coming soon" placeholder when the prediction style is not
 * `stable`. Phase 5 fills this in with the rotating-style display.
 */
export function SetlistTabComingSoon({ style }: { style: string }) {
  return (
    <div data-testid="setlist-tab-coming-soon" className="sd-state">
      <h2 className="sd-state__title">
        {style === "rotating"
          ? "Rotating-style display coming in Phase 5"
          : "Predicted-setlist display coming soon"}
      </h2>
      <p className="sd-state__body">
        Stable-style predictions ship first (major pop tours). Rotating,
        theatrical and improvised variants follow; until then we hold the
        slot.
      </p>
    </div>
  );
}

// Re-export for the page-level useEffect.
export { SetlistTabLoadingState };
