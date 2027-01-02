/**
 * Setlist intelligence — read-only tRPC procedures for Phases 1 + 7.
 *
 * Phase 1:
 * - `predictedSetlist({ showId })` — Bayesian prediction (cached). Resolves
 *   the headliner server-side; gates by show kind + date + headliner
 *   presence. Returns the `cold` empty state with a typed `reason` for
 *   any failing gate (per SI-03 / SI-04).
 * - `songsHeardMost({ scope, limit })` — the user's top songs by times
 *   heard live across attended shows.
 * - `setlistDiff({ showIdA, showIdB })` — symmetric diff of two attended
 *   setlists (Both / Only A / Only B).
 * - `firstTimes({ limit })` — user-scoped only (SI-17). "First time YOU
 *   heard this song live."
 *
 * Phase 7 (music layer v2):
 * - `fanLoyalty({ showId })` — donut ring source data (past shows).
 * - `discoveredLive({ showId })` — list-row rail data (past shows).
 * - `saveDiscoveredSong({ songId })` — PUT /me/tracks mutation.
 * - `primingStat({ showId })` — italic title-block line.
 *
 * Phase 9 additions:
 * - `spotifyFollowsDiff()` — Spotify-only artists for the Discover rail.
 * - `skipSpotifyArtist({ spotifyArtistId })` — × on a rail card.
 * - `trackPreviewsForShow({ showId })` — cached 30s preview URLs per
 *   row in the show's predicted/actual setlist.
 * - `resolveTrackPreview({ showId, title })` — lazy resolve a single
 *   row's preview through the iTunes Search API.
 */

import { z } from 'zod';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import {
  performers,
  predictionEvalRuns,
  setlistSongAppearances,
  shows,
  songs,
  userPerformerFollows,
  userSpotifySkippedArtists,
} from '@showbook/db';
import {
  getHeadlinerId,
  isProductionShow,
  normalizePerformerSetlistsMap,
  type ShowLike,
} from '@showbook/shared';
import { child } from '@showbook/observability';
import { protectedProcedure, publicProcedure, router } from '../trpc';
import {
  coldPrediction,
  loadCorpusForPrediction,
  predictedSetlistCached,
  type ColdPrediction,
  type HotPrediction,
} from '../setlist-predict';
import type { SetlistStyle } from '../setlist-style';
import {
  enqueueSetlistCorpusFill,
  performersWithRecentCorpusFill,
} from '../job-queue';
import { isSetlistFmInCooldown } from '../setlistfm';
import {
  evaluateReleaseGate,
  type ReleaseGateBreach,
  RELEASE_GATE_THRESHOLDS,
} from '../setlist-release-gate';
import {
  predictRotating,
  type RotatingPrediction,
} from '../setlist-predict-rotating';
import {
  predictTheatrical,
  type TheatricalPrediction,
} from '../setlist-predict-theatrical';
import {
  predictImprovised,
  type ImprovisedPrediction,
} from '../setlist-predict-improvised';
import { detectMultiNightRun } from '../multi-night-run-detector';
import {
  lookupSpecialEventRule,
  type SpecialEventPrediction,
} from '../setlist-predict-special-event';
import {
  fanLoyaltyForShow,
  discoveredLiveForShow,
  saveDiscoveredSong,
  primingStatForShow,
} from '../spotify-music-layer';
import { ensureFreshUserToken } from '../spotify-tokens';
import {
  getFollowedArtists,
  SpotifyError,
  type SpotifyArtist,
} from '../spotify';
import { ITunesError, searchTrackPreview as searchITunesPreview } from '../itunes';
import { diffSpotifyFollows } from '../spotify-follows-diff';
import { enforceRateLimit } from '../rate-limit';
import { isItunesLookupLimited } from '../budget';
import { planIncludesShow } from '../access-policy';
import { runForTarget } from '../cost-actor';
import { takeFestivalFill } from '../spend';
import { resolvePersonalChips } from '../personal-chips';
import { wasThere } from '../was-there';

const log = child({ component: 'api.setlist-intel' });

/** Corpus fills one festival view may queue. */
const MAX_FESTIVAL_FILLS_PER_VIEW = 10;

const SUPPORTED_KINDS = new Set(['concert', 'festival']);

const predictedSetlistInput = z.object({
  showId: z.string().uuid(),
});

const songsHeardMostInput = z.object({
  scope: z.union([z.literal('all'), z.string().uuid()]).default('all'),
  limit: z.number().int().min(1).max(200).default(50),
});

const setlistDiffInput = z.object({
  showIdA: z.string().uuid(),
  showIdB: z.string().uuid(),
});

const firstTimesInput = z
  .object({ limit: z.number().int().min(1).max(200).default(50) })
  .default({ limit: 50 });

const showIdOnly = z.object({ showId: z.string().uuid() });
const saveDiscoveredInput = z.object({ songId: z.string().uuid() });

interface ResolvedPerformer {
  id: string;
  name: string;
  musicbrainzId: string | null;
  setlistStyle: string | null;
  setlistStyleOverride: string | null;
}

type PredictionShortCircuit =
  | ColdPrediction
  | SpecialEventPrediction;

type PredictionGateResult =
  | { kind: 'short_circuit'; prediction: PredictionShortCircuit }
  | {
      kind: 'ok';
      perf: ResolvedPerformer;
      effectiveStyle: SetlistStyle;
      targetDate: string;
      targetVenueName: string | null;
    };

/**
 * Resolves the Phase-1 eligibility gate for `predictedSetlist`: wrong
 * kind, production show, missing date, missing headliner, no MBID, and
 * the Phase-11 §15g special-event short-circuit. Returns either a
 * short-circuit prediction the caller must return verbatim, or a
 * `GateOk` carrying the resolved headliner, classified style, and
 * target venue. Keeps the procedure body focused on dispatching to a
 * predictor.
 */
async function resolvePredictionGates(opts: {
  show: ShowLike & {
    kind: string;
    date: string | null;
    venue?: { name?: string } | null;
  };
  showId: string;
  db: typeof import('@showbook/db').db;
}): Promise<PredictionGateResult> {
  const { show, showId, db: dbi } = opts;

  if (!SUPPORTED_KINDS.has(show.kind)) {
    return { kind: 'short_circuit', prediction: coldPrediction('wrong_kind') };
  }
  if (isProductionShow(show)) {
    return { kind: 'short_circuit', prediction: coldPrediction('production_show') };
  }
  if (!show.date) {
    return { kind: 'short_circuit', prediction: coldPrediction('date_not_set') };
  }
  const headlinerId = getHeadlinerId(show);
  if (!headlinerId) {
    return { kind: 'short_circuit', prediction: coldPrediction('no_headliner') };
  }

  // No-MBID short-circuit (SI-04). The corpus-fill job is the
  // primary writer; we additionally check here so a fresh
  // performer with no corpus row yet doesn't burn a wasted query.
  // Phase 5 — also pull the persisted style + override in this
  // same select so the rotating branch below doesn't need a
  // second round-trip.
  const [perf] = await dbi
    .select({
      id: performers.id,
      name: performers.name,
      musicbrainzId: performers.musicbrainzId,
      setlistStyle: performers.setlistStyle,
      setlistStyleOverride: performers.setlistStyleOverride,
    })
    .from(performers)
    .where(eq(performers.id, headlinerId))
    .limit(1);
  if (!perf) {
    return { kind: 'short_circuit', prediction: coldPrediction('no_headliner') };
  }
  if (!perf.musicbrainzId) {
    return { kind: 'short_circuit', prediction: coldPrediction('no_mbid', perf.name) };
  }

  const targetVenueName = show.venue?.name ?? null;

  // Phase 11 §15g — special-event short-circuit. When a rule
  // matches the (performer, date, venue) tuple, we never predict
  // and the UI renders a SpecialEventCard with the rule's copy +
  // prior matching events. The lookup is a single indexed query.
  try {
    const specialEvent = await lookupSpecialEventRule({
      performerId: headlinerId,
      targetDate: show.date,
      venueName: targetVenueName,
    });
    if (specialEvent) {
      return { kind: 'short_circuit', prediction: specialEvent };
    }
  } catch (err) {
    log.error(
      { event: 'setlist.special_event.lookup_failed', err, showId },
      'special-event rule lookup failed; falling through',
    );
  }

  // Phase 5 — style classifier branch. When the performer is
  // rotating/theatrical/improvised-style, we dispatch to the matching
  // predictor; anything else falls back to 'stable'.
  const rawStyle =
    perf.setlistStyleOverride ?? perf.setlistStyle ?? 'stable';
  const effectiveStyle: SetlistStyle =
    rawStyle === 'rotating' || rawStyle === 'theatrical' || rawStyle === 'improvised'
      ? rawStyle
      : 'stable';

  return {
    kind: 'ok',
    perf,
    effectiveStyle,
    targetDate: show.date,
    targetVenueName,
  };
}

/**
 * Stable-style branch of `predictedSetlist`. Wraps `predictedSetlistCached`
 * with the Phase-11 §15e generalized multi-night anti-repeat detector
 * (gated by a venue match) so residencies (Adele Caesars Palace,
 * Bruno Mars Sphere) can penalize songs already played earlier in the
 * run.
 */
async function runStablePrediction(opts: {
  perf: ResolvedPerformer;
  targetDate: string;
  targetVenueName: string | null;
  userId: string;
  showId: string;
  showKind: string;
}): Promise<HotPrediction | ColdPrediction> {
  const { perf, targetDate, targetVenueName, userId, showId, showKind } = opts;
  try {
    let stableRunContext: NonNullable<
      Parameters<typeof predictedSetlistCached>[0]['runContext']
    > | null = null;
    if (targetVenueName) {
      try {
        const { setlists } = await loadCorpusForPrediction({
          performerId: perf.id,
          targetDate,
        });
        const runContext = detectMultiNightRun({
          targetDate,
          targetVenue: targetVenueName,
          corpus: setlists,
        });
        if (runContext && runContext.priorNights >= 1) {
          stableRunContext = {
            venue: runContext.venue,
            priorNights: runContext.priorNights,
            songsAlreadyPlayed: runContext.songsAlreadyPlayed,
            runStartDate: runContext.runStartDate,
          };
          log.info(
            {
              event: 'setlist.run_detection.matched',
              performerId: perf.id,
              showId,
              venue: runContext.venue,
              runIndex: runContext.runIndex,
              priorNights: runContext.priorNights,
              style: 'stable',
            },
            'multi-night run detected (stable)',
          );
        }
      } catch (err) {
        log.error(
          {
            event: 'setlist.run_detection.failed',
            err,
            showId,
            style: 'stable',
          },
          'multi-night detection failed; falling through to stable predictor',
        );
      }
    }
    return await predictedSetlistCached({
      performerId: perf.id,
      targetDate,
      snapshotContext: { userId, showId },
      runContext: stableRunContext,
      // Phase 11 §15r — when the target show is a festival
      // appearance, prefer the artist's festival-corpus (shorter
      // sets) over their headline-corpus.
      prefer: showKind === 'festival' ? 'festival' : undefined,
    });
  } catch (err) {
    log.error(
      { event: 'setlist.predict.failed', err, showId, performerId: perf.id },
      'predicted-setlist failed',
    );
    return coldPrediction('no_corpus', perf.name);
  }
}

/** Fan loyalty and the discovered rail: one Spotify search per setlist song. */
const LIBRARY_LIMIT = { max: 30, windowMs: 60_000 };

const NO_PREVIEW = { previewUrl: null, storeUrl: null, spotifyTrackId: null };

/** How long "iTunes has no clip" is believed before asking again. */
const PREVIEW_MISS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Whether the headliner's recorded setlist for this show has the title. */
function isInSetlist(
  show: Pick<typeof shows.$inferSelect, 'setlists' | 'setlist'>,
  headlinerId: string,
  titleLower: string,
): boolean {
  const recorded = normalizePerformerSetlistsMap(show.setlists)[headlinerId];
  const titles =
    recorded?.sections.flatMap((s) => s.songs.map((song) => song.title)) ??
    show.setlist ??
    [];
  return titles.some((title) => title.toLowerCase() === titleLower);
}

export const setlistIntelRouter = router({
  /**
   * Predicted setlist for an attended/upcoming show. Eligibility gate
   * runs server-side per SI-03 — the client always calls this and the
   * procedure decides cold vs hot.
   */
  predictedSetlist: protectedProcedure
    .input(predictedSetlistInput)
    .query(async ({ ctx, input }): Promise<
      | HotPrediction
      | ColdPrediction
      | RotatingPrediction
      | TheatricalPrediction
      | ImprovisedPrediction
      | SpecialEventPrediction
    > => {
      const userId = ctx.session.user.id;
      const show = await ctx.db.query.shows.findFirst({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: {
          showPerformers: { with: { performer: true } },
        },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const gate = await resolvePredictionGates({
        show,
        showId: input.showId,
        db: ctx.db,
      });
      if (gate.kind === 'short_circuit') {
        return gate.prediction;
      }

      const { perf, effectiveStyle, targetDate, targetVenueName } = gate;
      if (!(await planIncludesShow(ctx.db, userId, input.showId))) {
        return coldPrediction('needs_pro', perf.name);
      }

      if (effectiveStyle === 'stable') {
        return runStablePrediction({
          perf,
          targetDate,
          targetVenueName,
          userId,
          showId: input.showId,
          showKind: show.kind,
        });
      }

      // Dynamic styles (rotating / theatrical / improvised) share a
      // corpus load and the same `no_corpus` short-circuit. Each one
      // calls its own predictor; only rotating consumes the
      // multi-night run context (residency anti-repeat is the
      // stable-style story, handled above).
      try {
        const { setlists } = await loadCorpusForPrediction({
          performerId: perf.id,
          targetDate,
        });
        if (setlists.length === 0) {
          return coldPrediction('no_corpus', perf.name);
        }

        switch (effectiveStyle) {
          case 'rotating': {
            // Venue match for multi-night-run detection — corpus rows
            // carry `venueNameRaw` from setlist.fm; we compare the
            // show's saved venue name against that. Fuzzy matching is
            // future work; v1 uses exact string match.
            const runContext = detectMultiNightRun({
              targetDate,
              targetVenue: targetVenueName,
              corpus: setlists,
            });
            const prediction = predictRotating({
              performerId: perf.id,
              targetDate,
              corpus: setlists,
              multiNightRun: runContext,
            });
            if (runContext) {
              log.info(
                {
                  event: 'setlist.run_detection.matched',
                  performerId: perf.id,
                  showId: input.showId,
                  venue: runContext.venue,
                  runIndex: runContext.runIndex,
                  priorNights: runContext.priorNights,
                },
                'multi-night run detected',
              );
            } else {
              log.info(
                {
                  event: 'setlist.run_detection.not_found',
                  performerId: perf.id,
                  showId: input.showId,
                  targetVenue: targetVenueName,
                },
                'no multi-night run detected',
              );
            }
            log.info(
              {
                event: 'setlist.predict.served',
                performerId: perf.id,
                targetDate,
                style: prediction.style,
                confidence: prediction.confidence,
                sampleSize: prediction.sampleSize,
                cache: 'bypass',
              },
              'predicted-setlist served (rotating)',
            );
            return prediction;
          }
          case 'theatrical': {
            const prediction = predictTheatrical({
              performerId: perf.id,
              targetDate,
              corpus: setlists,
            });
            log.info(
              {
                event: 'setlist.predict.served',
                performerId: perf.id,
                targetDate,
                style: prediction.style,
                confidence: prediction.confidence,
                sampleSize: prediction.sampleSize,
                rotatingSlotCount: prediction.rotatingSlots.length,
                deterministicCount: prediction.deterministicSetlist.length,
                cache: 'bypass',
              },
              'predicted-setlist served (theatrical)',
            );
            return prediction;
          }
          case 'improvised': {
            const prediction = predictImprovised({
              performerId: perf.id,
              targetDate,
              corpus: setlists,
            });
            log.info(
              {
                event: 'setlist.predict.served',
                performerId: perf.id,
                targetDate,
                style: prediction.style,
                confidence: prediction.confidence,
                sampleSize: prediction.sampleSize,
                showModeCount: prediction.showModes.length,
                topShowMode: prediction.showModes[0]?.label ?? null,
                cache: 'bypass',
              },
              'predicted-setlist served (improvised)',
            );
            return prediction;
          }
        }
      } catch (err) {
        log.error(
          {
            event: 'setlist.predict.failed',
            err,
            showId: input.showId,
            performerId: perf.id,
            style: effectiveStyle,
          },
          `${effectiveStyle} predicted-setlist failed`,
        );
        return coldPrediction('no_corpus', perf.name);
      }
    }),

  /**
   * Per-artist predicted setlists for a festival lineup. Walks every
   * `showPerformer` (headliner + supports), runs the same Phase-5
   * style dispatch as the headliner-only `predictedSetlist`, and
   * returns one `AnyPrediction` per artist. Per-artist failures bubble
   * up as cold-state entries so one missing artist doesn't blank the
   * tab.
   *
   * The corpus loader always runs with `prefer: 'festival'` (≤16-song
   * filter, falls back to full corpus when fewer than 3 festival-shaped
   * rows exist) so each artist's prediction reflects their typical
   * festival set length rather than a headlining run.
   *
   * Special-event lookup and multi-night-run detection are skipped:
   * festival appearances are one-off slots, not residencies, and the
   * special-event rules table targets (performer, date, venue) tuples
   * that wouldn't apply to a festival circuit.
   */
  predictedFestivalSetlists: protectedProcedure
    .input(predictedSetlistInput)
    .query(async ({ ctx, input }): Promise<{
      entries: Array<{
        performerId: string;
        performerName: string;
        role: string;
        sortOrder: number;
        prediction:
          | HotPrediction
          | ColdPrediction
          | RotatingPrediction
          | TheatricalPrediction
          | ImprovisedPrediction;
      }>;
    }> => {
      const userId = ctx.session.user.id;
      const show = await ctx.db.query.shows.findFirst({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: {
          showPerformers: { with: { performer: true } },
        },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      if (show.kind !== 'festival') {
        // Caller mis-routing — non-festivals belong to predictedSetlist.
        return { entries: [] };
      }
      if (!show.date) {
        return { entries: [] };
      }

      const lineup = [...show.showPerformers]
        .filter((sp) => sp.role === 'headliner' || sp.role === 'support')
        .sort((a, b) => {
          // Headliner first (sortOrder 0), then supports by sortOrder.
          if (a.role !== b.role) {
            return a.role === 'headliner' ? -1 : 1;
          }
          return a.sortOrder - b.sortOrder;
        });
      if (lineup.length === 0) {
        return { entries: [] };
      }

      const targetDate = show.date;
      const showId = input.showId;
      const included = await planIncludesShow(ctx.db, userId, showId);

      const entries = await Promise.all(
        lineup.map(async (sp) => {
          const baseEntry = {
            performerId: sp.performer.id,
            performerName: sp.performer.name,
            role: sp.role,
            sortOrder: sp.sortOrder,
          };

          try {
            const [perf] = await ctx.db
              .select({
                id: performers.id,
                name: performers.name,
                musicbrainzId: performers.musicbrainzId,
                setlistStyle: performers.setlistStyle,
                setlistStyleOverride: performers.setlistStyleOverride,
              })
              .from(performers)
              .where(eq(performers.id, sp.performer.id))
              .limit(1);

            if (!perf) {
              return {
                ...baseEntry,
                prediction: coldPrediction('no_headliner'),
              };
            }
            if (!perf.musicbrainzId) {
              return {
                ...baseEntry,
                prediction: coldPrediction('no_mbid', perf.name),
              };
            }
            if (!included) {
              return { ...baseEntry, prediction: coldPrediction('needs_pro', perf.name) };
            }

            const effectiveStyle =
              perf.setlistStyleOverride ?? perf.setlistStyle ?? 'stable';

            if (effectiveStyle === 'rotating') {
              const { setlists } = await loadCorpusForPrediction({
                performerId: perf.id,
                targetDate,
                prefer: 'festival',
              });
              if (setlists.length === 0) {
                return {
                  ...baseEntry,
                  prediction: coldPrediction('no_corpus', perf.name),
                };
              }
              const prediction = predictRotating({
                performerId: perf.id,
                targetDate,
                corpus: setlists,
                multiNightRun: null,
              });
              return { ...baseEntry, prediction };
            }

            if (effectiveStyle === 'theatrical') {
              const { setlists } = await loadCorpusForPrediction({
                performerId: perf.id,
                targetDate,
                prefer: 'festival',
              });
              if (setlists.length === 0) {
                return {
                  ...baseEntry,
                  prediction: coldPrediction('no_corpus', perf.name),
                };
              }
              const prediction = predictTheatrical({
                performerId: perf.id,
                targetDate,
                corpus: setlists,
              });
              return { ...baseEntry, prediction };
            }

            if (effectiveStyle === 'improvised') {
              const { setlists } = await loadCorpusForPrediction({
                performerId: perf.id,
                targetDate,
                prefer: 'festival',
              });
              if (setlists.length === 0) {
                return {
                  ...baseEntry,
                  prediction: coldPrediction('no_corpus', perf.name),
                };
              }
              const prediction = predictImprovised({
                performerId: perf.id,
                targetDate,
                corpus: setlists,
              });
              return { ...baseEntry, prediction };
            }

            const prediction = await predictedSetlistCached({
              performerId: perf.id,
              targetDate,
              snapshotContext: { userId, showId },
              prefer: 'festival',
            });
            return { ...baseEntry, prediction };
          } catch (err) {
            log.error(
              {
                event: 'setlist.predict.failed',
                err,
                showId,
                performerId: sp.performer.id,
                style: 'festival',
              },
              'festival per-artist prediction failed',
            );
            return {
              ...baseEntry,
              prediction: coldPrediction('no_corpus', sp.performer.name),
            };
          }
        }),
      );

      // Festival-set predictions inherit confidence from the headline
      // corpus when the artist's festival-shaped corpus is < 3 rows
      // (`loadCorpusForPrediction` falls back to full corpus in that
      // case). The headline confidence overstates certainty for a
      // festival appearance: the artist plays a SUBSET of their tour
      // songs in a shorter slot, so even a 100% Jaccard tour leaves
      // real uncertainty about which subset shows up tonight. Cap each
      // hot prediction at 0.7 so the chip rail and the banner read as
      // "strong signal, not a sure thing" — matches what the user can
      // verify against the predicted song list below.
      const FESTIVAL_CONFIDENCE_CAP = 0.7;
      for (const entry of entries) {
        const p = entry.prediction as {
          style: string;
          confidence?: number;
          confidenceNote?: string | null;
        };
        if (p.style !== 'cold' && typeof p.confidence === 'number') {
          const before = p.confidence;
          p.confidence = Math.min(p.confidence, FESTIVAL_CONFIDENCE_CAP);
          // When the cap actually clipped the score, overwrite the
          // headliner-flavored confidenceNote with the festival-specific
          // reason so the banner doesn't say "active tour" while the
          // chip shows a depressed percentage.
          if (p.confidence < before) {
            p.confidenceNote =
              'Festival sets are usually shorter than tour shows — we know the songs, less so the exact subset they\'ll pick.';
          }
        }
      }

      // Lazy corpus-fill for any lineup artist who landed on `no_corpus`
      // cold-state. The daily refresh cron (`setlist-corpus-fill-refresh`)
      // only walks headliners with upcoming watching/ticketed shows + the
      // top followed performers, so festival supports stuck on
      // "We're pulling recent setlists" never had a corpus-fill trigger.
      //
      // This fan-out is debounced. `predictedFestivalSetlists` isn't
      // cached at the procedure level, so without a guard every festival
      // page open re-enqueues a 3-page `predict` fill for every cold
      // lineup artist — and it self-amplifies, because while setlist.fm
      // is rate-limited the corpus stays empty so the same artists keep
      // coming back `no_corpus`. On 2026-05-21 that put ~480 fills onto
      // the 1440/day setlist.fm budget in one morning. Two backstops:
      // skip the whole fan-out while setlist.fm is in a 429 cooldown, and
      // skip any performer already enqueued in the last 6h.
      const noCorpusEntries = entries.filter(
        (e) =>
          e.prediction.style === 'cold' &&
          (e.prediction as ColdPrediction).reason === 'no_corpus',
      );
      let enqueuedCount = 0;
      // A past festival has nothing left to predict. The mobile offline sync
      // still opens every one in the logbook. Yesterday, not today: it can
      // still be festival day west of UTC.
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const isOver = (show.endDate ?? targetDate) < yesterday;
      if (isOver) {
        // No fills.
      } else if (noCorpusEntries.length > 0 && isSetlistFmInCooldown()) {
        log.info(
          {
            event: 'setlist.predict_festival.corpus_fill_skipped',
            showId,
            reason: 'setlistfm_cooldown',
            candidates: noCorpusEntries.length,
          },
          'festival corpus-fill fan-out skipped — setlist.fm in cooldown',
        );
      } else if (noCorpusEntries.length > 0) {
        const recentlyFilled = await performersWithRecentCorpusFill(
          noCorpusEntries.map((e) => e.performerId),
        );
        // The fills are charged to the viewer's setlist.fm share. A few per
        // view, in lineup order, and a small number per user per day
        // (`takeFestivalFill`), so festival pages can't use the share up; the
        // next view picks up where this one stopped. A fill that was queued
        // and then refused would count as recent above and block other
        // people's views of that artist.
        const candidates = noCorpusEntries
          .filter((e) => !recentlyFilled.has(e.performerId))
          .slice(0, MAX_FESTIVAL_FILLS_PER_VIEW);
        const toEnqueue: typeof candidates = [];
        for (const e of candidates) {
          if (!(await runForTarget({ showId }, takeFestivalFill))) break;
          toEnqueue.push(e);
        }
        enqueuedCount = toEnqueue.length;
        await Promise.all(
          toEnqueue.map(async (e) => {
            try {
              await enqueueSetlistCorpusFill(e.performerId, 'predict', { userId, showId });
            } catch (err) {
              log.warn(
                {
                  event: 'setlist.predict_festival.corpus_fill_enqueue_failed',
                  err,
                  showId,
                  performerId: e.performerId,
                },
                'festival support corpus-fill enqueue failed (non-blocking)',
              );
            }
          }),
        );
      }

      log.info(
        {
          event: 'setlist.predict_festival.served',
          showId,
          lineupSize: lineup.length,
          coldCount: entries.filter((e) => e.prediction.style === 'cold').length,
          coldCorpusCandidates: noCorpusEntries.length,
          coldCorpusFillsEnqueued: enqueuedCount,
        },
        'festival per-artist predictions served',
      );

      return { entries };
    }),

  /**
   * Phase 11 §15j — personal-weight chip data for a predicted setlist.
   * Returns three lower-cased title sets: songs the user has 💛 saved,
   * 🎯 never heard live before, and ⭐ in their Spotify top 50.
   *
   * Top-tracks data is NOT persisted to the DB — it's cached in-memory
   * server-side (24h TTL) and on the client via React Query. Saved
   * tracks use the existing Phase 7 `/me/tracks/contains` cache.
   *
   * Returns empty sets when the user hasn't connected Spotify (the
   * 🎯 first-time chip still flows because it's local-DB-only).
   */
  personalChips: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        titles: z.array(z.string().min(1).max(200)).max(120),
      }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const show = await ctx.db.query.shows.findFirst({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: { showPerformers: { with: { performer: true } } },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      const headlinerId = getHeadlinerId(show as ShowLike);
      if (!headlinerId) {
        return { saved: [], firstTime: [], topTrack: [] };
      }
      const chips = await resolvePersonalChips({
        userId,
        performerId: headlinerId,
        predictedTitles: input.titles,
      });
      return {
        saved: Array.from(chips.saved),
        firstTime: Array.from(chips.firstTime),
        topTrack: Array.from(chips.topTrack),
      };
    }),

  /**
   * The user's top songs by times-heard. `scope` is either `'all'` for
   * across every attended performer, or a specific `performerId`. Reads
   * the denormalized `setlist_song_appearances` index built by Phase 1's
   * indexer.
   */
  songsHeardMost: protectedProcedure
    .input(songsHeardMostInput)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const filters = [eq(shows.userId, userId), wasThere()];
      if (input.scope !== 'all') {
        filters.push(eq(setlistSongAppearances.performerId, input.scope));
      }
      const rows = await ctx.db
        .select({
          songId: setlistSongAppearances.songId,
          performerId: setlistSongAppearances.performerId,
          timesHeard: sql<number>`COUNT(*)::int`,
          firstHeard: sql<string>`MIN(${setlistSongAppearances.performanceDate})`,
          lastHeard: sql<string>`MAX(${setlistSongAppearances.performanceDate})`,
          title: songs.title,
          performerName: performers.name,
        })
        .from(setlistSongAppearances)
        .innerJoin(shows, eq(shows.id, setlistSongAppearances.showId))
        .innerJoin(songs, eq(songs.id, setlistSongAppearances.songId))
        .innerJoin(performers, eq(performers.id, setlistSongAppearances.performerId))
        .where(and(...filters))
        .groupBy(
          setlistSongAppearances.songId,
          setlistSongAppearances.performerId,
          songs.title,
          performers.name,
        )
        .orderBy(desc(sql`COUNT(*)`), asc(songs.title))
        .limit(input.limit);
      return rows;
    }),

  /**
   * Symmetric diff of two attended shows. Each section returns titles
   * in the order they first appeared in the source setlist.
   */
  setlistDiff: protectedProcedure
    .input(setlistDiffInput)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const showRows = await ctx.db
        .select({
          showId: setlistSongAppearances.showId,
          songId: setlistSongAppearances.songId,
          songIndex: setlistSongAppearances.songIndex,
          sectionIndex: setlistSongAppearances.sectionIndex,
          title: songs.title,
          performerName: performers.name,
        })
        .from(setlistSongAppearances)
        .innerJoin(shows, eq(shows.id, setlistSongAppearances.showId))
        .innerJoin(songs, eq(songs.id, setlistSongAppearances.songId))
        .innerJoin(performers, eq(performers.id, setlistSongAppearances.performerId))
        .where(
          and(
            eq(shows.userId, userId),
            inArray(setlistSongAppearances.showId, [input.showIdA, input.showIdB]),
          ),
        )
        .orderBy(
          asc(setlistSongAppearances.sectionIndex),
          asc(setlistSongAppearances.songIndex),
        );

      const titlesByShow = new Map<string, { title: string; songId: string }[]>();
      for (const row of showRows) {
        if (!row.showId) continue;
        const list = titlesByShow.get(row.showId) ?? [];
        list.push({ title: row.title, songId: row.songId });
        titlesByShow.set(row.showId, list);
      }
      const aList = titlesByShow.get(input.showIdA) ?? [];
      const bList = titlesByShow.get(input.showIdB) ?? [];
      const aTitles = new Set(aList.map((s) => s.title.toLowerCase()));
      const bTitles = new Set(bList.map((s) => s.title.toLowerCase()));

      const both: { title: string; songId: string }[] = [];
      const onlyA: { title: string; songId: string }[] = [];
      const onlyB: { title: string; songId: string }[] = [];
      const seen = new Set<string>();
      for (const item of aList) {
        const lower = item.title.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        if (bTitles.has(lower)) both.push(item);
        else onlyA.push(item);
      }
      const seenB = new Set<string>();
      for (const item of bList) {
        const lower = item.title.toLowerCase();
        if (seenB.has(lower)) continue;
        seenB.add(lower);
        if (!aTitles.has(lower) && !seen.has(lower)) onlyB.push(item);
      }
      return { both, onlyA, onlyB };
    }),

  /**
   * "First time YOU heard this song live." User-scoped only per SI-17.
   * The global "tour debut you caught" rail was dropped from the plan
   * because it required honesty caveats about corpus completeness.
   */
  firstTimes: protectedProcedure
    .input(firstTimesInput)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const result = await ctx.db.execute<{
        song_id: string;
        performer_id: string;
        first_date: string;
        show_id: string;
        title: string;
        performer_name: string;
      }>(sql`
        SELECT
          first_appearances.song_id,
          first_appearances.performer_id,
          first_appearances.first_date,
          first_appearances.show_id,
          songs.title,
          performers.name AS performer_name
        FROM (
          SELECT DISTINCT ON (a.song_id)
            a.song_id,
            a.performer_id,
            a.performance_date AS first_date,
            a.show_id
          FROM setlist_song_appearances a
          JOIN shows s ON s.id = a.show_id
          WHERE s.user_id = ${userId} AND s.attendance IS NULL AND s.ticket_status IS DISTINCT FROM 'cancelled' -- wasThere()
          ORDER BY a.song_id, a.performance_date ASC
        ) first_appearances
        JOIN songs ON songs.id = first_appearances.song_id
        JOIN performers ON performers.id = first_appearances.performer_id
        ORDER BY first_appearances.first_date DESC
        LIMIT ${input.limit}
      `);

      const rows = Array.isArray(result) ? result : (result as { rows?: unknown }).rows;
      if (!Array.isArray(rows)) return [];
      return rows.map((r) => {
        const row = r as {
          song_id: string;
          performer_id: string;
          first_date: string;
          show_id: string;
          title: string;
          performer_name: string;
        };
        return {
          songId: row.song_id,
          performerId: row.performer_id,
          firstDate: row.first_date,
          showId: row.show_id,
          title: row.title,
          performerName: row.performer_name,
        };
      });
    }),

  // ─────────────────────────────────────────────────────────────────
  // Phase 9 — Spotify-follow rail (Discover)
  // ─────────────────────────────────────────────────────────────────

  /**
   * Spotify artists the user follows on Spotify but NOT on Showbook,
   * minus any explicitly skipped via the rail's × button. Returns an
   * empty list (and `connected: false`) when the user hasn't
   * connected Spotify so the rail can hide itself without a separate
   * status hop.
   */
  spotifyFollowsDiff: protectedProcedure.query(
    async ({ ctx }): Promise<{
      connected: boolean;
      artists: SpotifyArtist[];
    }> => {
      const userId = ctx.session.user.id;
      const accessToken = await ensureFreshUserToken(userId);
      if (!accessToken) {
        return { connected: false, artists: [] };
      }
      enforceRateLimit(`setlist-intel.follow-diff:${userId}`, {
        max: 30,
        windowMs: 60_000,
      });

      let spotifyArtists: SpotifyArtist[];
      try {
        spotifyArtists = await getFollowedArtists(accessToken);
      } catch (err) {
        if (err instanceof SpotifyError && err.status === 401) {
          // ensureFreshUserToken handled the refresh; this hop was
          // still rejected. Surface as a disconnected state so the
          // rail collapses; the next page load picks up the connect
          // modal via the global hook.
          return { connected: false, artists: [] };
        }
        log.error(
          { err, event: 'spotify.follow_diff.failed', userId },
          'Spotify follow-diff failed',
        );
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'spotify_follow_diff_failed',
        });
      }

      // Showbook-followed performers (lowercase name match — see
      // diffSpotifyFollows for the trade-off note).
      const followedNames = await ctx.db
        .select({ name: performers.name })
        .from(userPerformerFollows)
        .innerJoin(
          performers,
          eq(performers.id, userPerformerFollows.performerId),
        )
        .where(eq(userPerformerFollows.userId, userId));
      const followedSet = new Set(
        followedNames.map((r) => r.name.toLowerCase()),
      );

      const skipped = await ctx.db
        .select({ id: userSpotifySkippedArtists.spotifyArtistId })
        .from(userSpotifySkippedArtists)
        .where(eq(userSpotifySkippedArtists.userId, userId));
      const skippedSet = new Set(skipped.map((r) => r.id));

      const artists = diffSpotifyFollows({
        spotifyArtists,
        showbookFollowedNames: followedSet,
        skippedSpotifyArtistIds: skippedSet,
      });

      if (artists.length === 0) {
        log.info(
          { event: 'spotify.follow_diff.empty', userId, total: spotifyArtists.length },
          'follow-diff empty',
        );
      } else {
        log.info(
          {
            event: 'spotify.follow_diff.served',
            userId,
            served: artists.length,
            spotifyTotal: spotifyArtists.length,
            followedTotal: followedSet.size,
            skippedTotal: skippedSet.size,
          },
          'follow-diff served',
        );
      }

      return { connected: true, artists };
    },
  ),

  /**
   * Dismiss a Spotify artist from the rail. Writes to
   * `user_spotify_skipped_artists` so the same card never re-surfaces.
   * Idempotent — duplicate (userId, spotifyArtistId) is a no-op via
   * the primary-key constraint.
   */
  skipSpotifyArtist: protectedProcedure
    .input(z.object({ spotifyArtistId: z.string().min(1).max(120) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await ctx.db
        .insert(userSpotifySkippedArtists)
        .values({
          userId,
          spotifyArtistId: input.spotifyArtistId,
        })
        .onConflictDoNothing();
      return { ok: true as const };
    }),

  // ─────────────────────────────────────────────────────────────────
  // Phase 9 — Track previews (30s clips from iTunes)
  // ─────────────────────────────────────────────────────────────────

  /**
   * Cached preview map for every title in the show's predicted or actual
   * setlist, so the row-play button can start without a lookup.
   *
   * Returns a record keyed by lower(title). `previewUrl` is null when
   * nobody has looked the song up yet or iTunes has no clip.
   * `spotifyTrackId` is always null: previews are Apple content and carry
   * no Spotify data. The field stays because installed mobile builds
   * read it.
   */
  trackPreviewsForShow: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }): Promise<{
      previews: Record<
        string,
        { previewUrl: string | null; storeUrl: string | null; spotifyTrackId: string | null }
      >;
    }> => {
      const userId = ctx.session.user.id;
      const show = await ctx.db.query.shows.findFirst({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: { showPerformers: { with: { performer: true } } },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // Festivals expose per-artist setlists, so the row UI needs
      // preview data for every lineup artist's songs — not just the
      // headliner. For everything else, fall back to the headliner.
      const performerIds: string[] =
        show.kind === 'festival'
          ? show.showPerformers
              .filter(
                (sp) => sp.role === 'headliner' || sp.role === 'support',
              )
              .map((sp) => sp.performer.id)
          : (() => {
              const headlinerId = getHeadlinerId(show as ShowLike);
              return headlinerId ? [headlinerId] : [];
            })();
      if (performerIds.length === 0) return { previews: {} };

      const rows = await ctx.db
        .select({
          title: songs.title,
          previewUrl: songs.previewUrl,
          storeUrl: songs.previewStoreUrl,
        })
        .from(songs)
        .where(inArray(songs.performerId, performerIds));

      const previews: Record<
        string,
        { previewUrl: string | null; storeUrl: string | null; spotifyTrackId: string | null }
      > = {};
      for (const row of rows) {
        previews[row.title.toLowerCase()] = {
          // Without its store link a clip may not be played. Null sends the
          // tap to `resolveTrackPreview`, which finds the link.
          previewUrl: row.storeUrl ? row.previewUrl : null,
          storeUrl: row.storeUrl,
          spotifyTrackId: null,
        };
      }
      return { previews };
    }),

  /**
   * Look up one setlist row's 30-second preview on tap, through Apple's
   * iTunes Search API. Works for every user: no Spotify or Apple Music
   * account is involved, and no Spotify data is mixed in (its terms bar
   * combining its content with another service's).
   *
   * The result is stored on the song with `preview_checked_at`, so the
   * next tap can tell "iTunes has no clip" from "we never asked". A "no
   * clip" is asked again after 30 days. A title that is neither a known
   * song nor in the show's own setlist is answered but not stored, so
   * callers can't add rows to the shared catalog.
   *
   * Limits: 60 taps a minute per user, of which 10 may reach iTunes, and a
   * deployment-wide guard on the iTunes call (Apple throttles per IP). When either Apple or the guard
   * refuses, or the request fails, the row stays unresolved so a later tap
   * retries.
   */
  resolveTrackPreview: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        title: z.string().min(1).max(300),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<{
      previewUrl: string | null;
      storeUrl: string | null;
      spotifyTrackId: string | null;
    }> => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`setlist-intel.resolve-preview:${userId}`, {
        max: 60,
        windowMs: 60_000,
      });
      const show = await ctx.db.query.shows.findFirst({
        where: and(eq(shows.id, input.showId), eq(shows.userId, userId)),
        with: { showPerformers: { with: { performer: true } } },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      const headlinerId = getHeadlinerId(show as ShowLike);
      if (!headlinerId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'no_headliner',
        });
      }
      const headlinerName =
        show.showPerformers.find((sp) => sp.performer.id === headlinerId)
          ?.performer.name ?? '';

      const titleLower = input.title.toLowerCase();
      const [cached] = await ctx.db
        .select({
          id: songs.id,
          previewUrl: songs.previewUrl,
          storeUrl: songs.previewStoreUrl,
          previewCheckedAt: songs.previewCheckedAt,
        })
        .from(songs)
        .where(
          and(
            eq(songs.performerId, headlinerId),
            sql`LOWER(${songs.title}) = ${titleLower}`,
          ),
        )
        .limit(1);

      const checkedRecently =
        !!cached?.previewCheckedAt &&
        Date.now() - cached.previewCheckedAt.getTime() < PREVIEW_MISS_TTL_MS;
      if (cached?.previewUrl && cached.storeUrl) {
        return { previewUrl: cached.previewUrl, storeUrl: cached.storeUrl, spotifyTrackId: null };
      }
      // A clip stored before we kept store links is looked up again.
      if (cached && !cached.previewUrl && checkedRecently) return NO_PREVIEW;

      // One user may take half of the deployment's iTunes budget, no more.
      enforceRateLimit(`setlist-intel.itunes-lookup:${userId}`, {
        max: 10,
        windowMs: 60_000,
      });

      // Apple's ~20/min limit is per IP, and this deployment is one IP, so
      // the guard is deployment-wide.
      if (await isItunesLookupLimited()) {
        log.warn(
          { event: 'itunes.preview.user_rate_limited', userId, title: input.title },
          'iTunes preview lookup skipped — deployment-wide rate limit',
        );
        return NO_PREVIEW;
      }

      let preview: Awaited<ReturnType<typeof searchITunesPreview>>;
      try {
        preview = await searchITunesPreview(headlinerName, input.title);
      } catch (err) {
        // The client has already logged its own failures.
        if (!(err instanceof ITunesError)) {
          log.warn(
            { err, event: 'itunes.preview.failed', userId, title: input.title },
            'iTunes preview lookup threw',
          );
        }
        return NO_PREVIEW;
      }

      const resolved = {
        previewUrl: preview?.previewUrl ?? null,
        previewStoreUrl: preview?.storeUrl ?? null,
        previewCheckedAt: new Date(),
        ...(preview?.durationMs != null && { durationMs: preview.durationMs }),
      };
      if (cached) {
        await ctx.db.update(songs).set(resolved).where(eq(songs.id, cached.id));
      } else if (isInSetlist(show, headlinerId, titleLower)) {
        await ctx.db
          .insert(songs)
          .values({ performerId: headlinerId, title: input.title, ...resolved })
          .onConflictDoNothing();
      }

      log.info(
        {
          event: 'itunes.preview.resolved',
          userId,
          title: input.title,
          hasPreview: !!preview,
        },
        'Track preview resolved',
      );
      return {
        previewUrl: resolved.previewUrl,
        storeUrl: resolved.previewStoreUrl,
        spotifyTrackId: null,
      };
    }),

  /**
   * Phase 5 release-gate check. Reads the most-recent
   * `prediction_eval_runs` row (the cron's nightly back-test output)
   * and evaluates the three thresholds from the spec:
   *
   *   - stable-style mean Brier ≤ 0.15
   *   - rotating-style recall-at-15 ≥ 0.55
   *   - no calibration bin with |delta| > 0.20
   *
   * Public so the client can short-circuit the rotating-display FF
   * without needing admin access to the eval surface. Returns
   * `{ passes, reasons }` plus the latest run's id + ranAt for
   * audit traceability.
   *
   * Emits `setlist.release_gate.{passed,failed}` so Axiom keeps a
   * daily trail of the verdict.
   */
  releaseGate: publicProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select({
        id: predictionEvalRuns.id,
        ranAt: predictionEvalRuns.ranAt,
        byStyle: predictionEvalRuns.byStyle,
        calibrationCurve: predictionEvalRuns.calibrationCurve,
      })
      .from(predictionEvalRuns)
      .orderBy(desc(predictionEvalRuns.ranAt))
      .limit(1);
    if (!row) {
      log.warn(
        { event: 'setlist.release_gate.failed', reason: 'no_runs' },
        'release-gate failed — no eval run on disk yet',
      );
      return {
        passes: false,
        reasons: [
          {
            metric: 'rotating_recall_top15' as const,
            value: 0,
            threshold: RELEASE_GATE_THRESHOLDS.rotatingRecallTop15Min,
            style: 'rotating' as const,
          },
        ] satisfies ReleaseGateBreach[],
        rotatingEvaluable: false,
        stableEvaluable: false,
        theatricalEvaluable: false,
        improvisedEvaluable: false,
        latestRunId: null,
        latestRunAt: null,
      };
    }
    const result = evaluateReleaseGate({
      byStyle: (row.byStyle as Array<{
        style: string;
        brier: number;
        recallTop15: number;
        predictions: number;
        showModeCalibrationDelta?: number | null;
      }>) ?? [],
      calibrationCurve: (row.calibrationCurve as Array<{
        lower: number;
        upper: number;
        predictions: number;
        meanProbability: number;
        empiricalRate: number;
        delta: number;
      }>) ?? [],
    });
    for (const breach of result.reasons) {
      log.warn(
        {
          event: 'setlist.release_gate.failed',
          metric: breach.metric,
          value: breach.value,
          threshold: breach.threshold,
          style: breach.style,
          binLower: breach.binLower,
          binUpper: breach.binUpper,
          runId: row.id,
        },
        'release-gate breach',
      );
    }
    if (result.passes) {
      log.info(
        { event: 'setlist.release_gate.passed', runId: row.id },
        'release-gate passed',
      );
    }
    return {
      ...result,
      latestRunId: row.id,
      latestRunAt: row.ranAt,
    };
  }),

  // ───────────────────────────────────────────────────────────────────
  // Phase 7 — music layer v2
  // ───────────────────────────────────────────────────────────────────

  /**
   * Fan-loyalty ring source data — past shows only. Walks the actual
   * setlist, asks Spotify which of those tracks the user has saved,
   * and returns the rolled-up count/percentage. Computed on demand;
   * never persisted (SI-12).
   */
  fanLoyalty: protectedProcedure
    .input(showIdOnly)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`setlist-intel.library:${userId}`, LIBRARY_LIMIT);
      try {
        return await fanLoyaltyForShow({
          db: ctx.db,
          userId,
          showId: input.showId,
        });
      } catch (err) {
        log.error(
          {
            event: 'setlistIntel.fan_loyalty.failed',
            err,
            userId,
            showId: input.showId,
          },
          'Fan loyalty computation failed',
        );
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'fan_loyalty_failed',
        });
      }
    }),

  /**
   * Discovered-live rail — songs played at this show that the user
   * does NOT have saved on Spotify. List-row layout per the design
   * handoff. The companion `saveDiscoveredSong` mutation flips
   * individual rows.
   */
  discoveredLive: protectedProcedure
    .input(showIdOnly)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`setlist-intel.library:${userId}`, LIBRARY_LIMIT);
      try {
        return await discoveredLiveForShow({
          db: ctx.db,
          userId,
          showId: input.showId,
        });
      } catch (err) {
        log.error(
          {
            event: 'setlistIntel.discovered_live.failed',
            err,
            userId,
            showId: input.showId,
          },
          'Discovered-live computation failed',
        );
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'discovered_live_failed',
        });
      }
    }),

  /**
   * Save a single track to the user's Spotify library. The mutation
   * patches the in-process saved-cache so the next ring/rail render
   * reflects the new state without waiting for the 60s TTL.
   */
  saveDiscoveredSong: protectedProcedure
    .input(saveDiscoveredInput)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const result = await saveDiscoveredSong({
        db: ctx.db,
        userId,
        songId: input.songId,
      });
      if (!result.ok) {
        if (result.reason === 'not_connected') {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'spotify_not_connected',
          });
        }
        if (result.reason === 'no_spotify_id') {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'no_spotify_id',
          });
        }
        if (result.reason === 'not_in_user_history') {
          // The discovered-live rail only surfaces songs the caller has
          // heard live. A songId that doesn't appear in any of their
          // attended setlists isn't a configuration error — it's an
          // attempt to bypass the UI's authorization model. Respond
          // with NOT_FOUND so the client treats it like "rail item is
          // stale, refresh" rather than surfacing a connect prompt.
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'song_not_in_history',
          });
        }
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'save_discovered_failed',
        });
      }
      return { ok: true as const };
    }),

  /**
   * Priming stat — italic line on the show title block. Reads the
   * pre/post counts populated by the nightly recently-played job.
   * Returns nulls when the job hasn't yet filled the show.
   */
  primingStat: protectedProcedure
    .input(showIdOnly)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      return primingStatForShow({
        db: ctx.db,
        userId,
        showId: input.showId,
      });
    }),
});

export type SetlistIntelRouter = typeof setlistIntelRouter;
