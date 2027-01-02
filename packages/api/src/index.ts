export { appRouter, type AppRouter } from './root';
export { createContext, type Session } from './trpc';
export {
  searchArtist,
  searchSetlist,
  getUserAttended,
  fetchArtistSetlists,
  SetlistFmError,
  isSetlistFmInCooldown,
} from './setlistfm';
export { fetchSetlistForPerformer, type SetlistLookupResult } from './setlist-lookup';
export type {
  ArtistSearchResult,
  SetlistResult,
  AttendedSetlist,
  AttendedPage,
  ArtistSetlistEntry,
  FetchArtistSetlistsOptions,
} from './setlistfm';

// Data-source clients & matchers
export {
  searchEvents,
  getEvent,
  TM_INTERACTIVE,
  getVenue,
  searchAttractions,
  getAttraction,
  inferKind,
  extractMusicbrainzId,
  selectBestImage,
  pickAttractionImage,
  isPrimaryEventUrl,
  pickPrimaryEventUrl,
  normalizeFestivalText,
  extractFestivalName,
  determineOnSaleStatus,
  eventTimeZone,
  parseOnSaleDate,
  readTmListing,
  type TmListing,
  type OnSaleStatus,
  type TMEvent,
  type TMVenue,
  type TMAttraction,
  TMError,
  TmDailyShareError,
  isTmRateLimited,
} from './ticketmaster';
export {
  normalizeLiveAttractionEvents,
  shapeStoredUpcoming,
  dedupeUpcomingAgainstUserShows,
  type PerformerUpcomingRow,
  type StoredAnnouncementForShaping,
  type VenueForShaping,
} from './performer-upcoming';
export { covers, getAccess, paidWork, planIncludesShow, type Access, type PaidWork } from './access-policy';
export { openApns, pushConfigured } from './push/apns';
export { deliverDuePushes, forgetOldPushes, queueNoticePush, queuePush } from './push/deliver';
export { showAlertsOn } from './show-alerts';
export { placesOf } from './show-clock';
export { getNotice, noticesSince, type Notice } from './show-notices';
export { runForTarget } from './cost-actor';
export { accessPolicyOn } from './billing/mode';
export { lastShowDaySql } from './last-show-day';
export { wasThere } from './was-there';
export { isListed, isOfShow, isOnePerformance } from './show-sales';
export { fillVenueTimeZones } from './venue-time-zone';
export { recordPerformance, type PerformanceInput } from './performances';
export { LISTING_PREFIX, type ListedChoice, type ListingSummary } from './venue-listings';
export { queueDueSaleReminders } from './sale-reminders';
export { eventsToRecheck, type EventToRecheck } from './sale-reminders';
export { recordSales, type RecordedSales, type SaleInput } from './performance-sales';
export { matchOrCreateVenue, isUniqueViolation } from './venue-matcher';
export {
  loadVenueNameOverrides,
  applyVenueNameOverrides,
  applyNestedVenueNameOverrides,
} from './venue-names';
export {
  loadPerformerNameOverrides,
  applyPerformerNameOverrides,
} from './performer-names';
export { geocodeVenue } from './geocode';
export type { GeocodeResult } from './geocode';
export { mergeTickets } from './ticket-match';
export { markSaved } from './saved-show-tickets';
export { matchOrCreatePerformer } from './performer-matcher';
export { resolvePerformerSpotifyId } from './resolve-performer-spotify-id';
export { resolvePerformerWikidataId } from './resolve-performer-wikidata-id';
export type { ResolvePerformerWikidataIdOutcome } from './resolve-performer-wikidata-id';
export {
  searchWikidataPeople,
  resolveWikidataEntity,
  commonsImageUrl,
} from './wikidata';
export type { WikidataPerson, WikidataEntityData } from './wikidata';
export {
  runSongIndexRebuild,
  type SongIndexRebuildScope,
  type SongIndexRebuildResult,
  deriveRole,
} from './song-index-rebuild';
export {
  getPlacePhotoMediaUrl,
  getPlaceDetails,
  getPlacePhoto,
  getPlacePhotoName,
  getPlaceLocation,
} from './google-places';
export { runAsUser, runAsSystem, currentCostActor, isCostExemptEmail } from './cost-actor';
export { runAsUserId, UnknownCostActorError } from './cost-actor-db';
export { canUseApp, getSubscriptionStatus, stripeIsSandbox, webBilling } from './subscription';
export { isSignedBy } from './billing/http';
export { sendRenewalReminders, type RenewalReminder } from './billing/reminders';
export { checkSubscriptions, closeBilling, completeCheckout, chargeRefunded, refreshAccount, subscriptionChanged, syncAccount } from './billing/sync';
export {
  DailyLimitError,
  isDailyLimitError,
  nextUtcMidnight,
  type DailyLimitInfo,
  type DailyLimitKind,
  PlanRequiredError,
} from './daily-limit';
export {
  chargePaidCall,
  maxUsers,
  userDailyBudgetUsd,
  systemDailyBudgetUsd,
  groqDailyBudgetUsd,
  backstopBudgetUsd,
  userDailyUsage,
  tmUserDailyShare,
  type PaidSku,
} from './spend';
export {
  needsPlacesLookup,
  venuePatchFromGeocode,
  backfillVenuePlace,
  GOOGLE_COORDS_MAX_AGE_MS,
  PLACES_LOOKUP_TTL_MS,
} from './venue-places';
export { placePhotoColumns } from './photo-credit';
export { geocodeVenueDetailed } from './geocode';
export type { GeocodeOutcome } from './geocode';
export {
  extractShowFromEmail,
  extractShowFromPdfText,
  extractFestivalLineupFromImage,
  extractFestivalLineupFromPdfText,
  generateHealthSummaryPreamble,
  pingGroq,
} from './groq';
export type {
  ExtractedTicketInfo,
  HealthSummaryPreambleInput,
  FestivalLineup,
  FestivalLineupArtist,
} from './groq';
export {
  searchMessages,
  getMessageBody,
  getAttachment,
  buildBulkScanQueries,
  GmailError,
} from './gmail';
export type { GmailAttachmentRef, GmailMessageDetail } from './gmail';
export {
  scoreEmailLikelyTicket,
  HEURISTIC_THRESHOLD,
} from './email-heuristic';
export {
  getFollowedArtists,
  SpotifyError,
  SPOTIFY_SCOPES,
  SPOTIFY_SCOPE_STRING,
  HYPE_PLAYLIST_SCOPES,
  exchangeAuthorizationCode,
  refreshSpotifyToken,
  getCurrentUser,
  searchTrack,
  searchSpotifyArtist,
  createPlaylist,
  addTracksToPlaylist,
  tracksContains,
  saveTracksToLibrary,
  getRecentlyPlayed,
  getTopTracks,
  replacePlaylistItems,
  diffScopes,
  getAppAccessToken,
  invalidateAppAccessToken,
  withAppToken,
  getArtistAlbums,
  getAlbumTracks,
} from './spotify';
export type {
  SpotifyArtist,
  SpotifyTokenSet,
  SpotifyMe,
  SpotifyTrack,
  SpotifyPlaylist,
  SpotifyRecentlyPlayedTrack,
  SpotifyTopTrack,
  SpotifyAlbum,
  SpotifyAlbumTracks,
  MissingScopesResult,
} from './spotify';
export {
  __resetSavedCacheForTests as __resetMusicLayerCacheForTests,
  fanLoyaltyForShow,
  discoveredLiveForShow,
  saveDiscoveredSong,
  primingStatForShow,
  checkTracksSavedForUser,
} from './spotify-music-layer';
export type {
  FanLoyaltyResult,
  DiscoveredLiveResult,
  DiscoveredTrack,
  PrimingStatResult,
} from './spotify-music-layer';
export {
  buildPlaylistName,
  buildPlaylistDescription,
  resolveTrackUris,
  getExistingPlaylist,
  probePlaylistScopes,
  createHypePlaylist,
  createHeardPlaylist,
} from './spotify-playlist';
export {
  lookupSpotifyTrack,
  lookupSpotifyTracks,
  isTrackByArtist,
  __resetTrackResolveCacheForTests,
} from './spotify-track-resolver';
export type {
  PlaylistKind,
  SetlistTrack,
  PlaylistMetadata,
  PlaylistResolution,
  CreatePlaylistResult,
} from './spotify-playlist';
export {
  ensureFreshUserToken,
  isSpotifyConnected,
  getConnectionStatus,
  disconnectSpotify,
  persistInitialToken,
  purgeRevokedSpotifyUsers,
} from './spotify-tokens';
export type { SpotifyConnectionStatus } from './spotify-tokens';
export {
  AppleMusicError,
  appleMusicConfigProblem,
  browserDeveloperToken,
  isAppleMusicConfigured,
  libraryPlaylistUrl,
  __resetAppleMusicForTests,
} from './apple-music';
export { persistAppleMusicToken } from './apple-music-tokens';
export {
  mintConnectClaim,
  mintConnectTicket,
  readConnectClaim,
  readConnectTicket,
} from './connect-ticket';
export { encrypt, decrypt, CryptoError } from './crypto';
export {
  scrapeConfigSchema,
  parseScrapeConfig,
  type ScrapeConfig,
} from './scrape-config';
export {
  assertPublicHttpUrl,
  assertPublicHttpUrlSync,
  isPrivateOrReservedIp,
  BlockedUrlError,
} from './url-guard';
export {
  storeLocalObject,
  readLocalObject,
  getMediaUploadUrl,
  getMediaReadUrl,
  headMediaObject,
  deleteMediaObject,
  listMediaObjects,
} from './media-storage';
export { getMediaConfig } from './media-config';
export { stripLocation, LocationStripError } from './strip-location';
export {
  uploadToR2,
  deleteFromR2,
  headFromR2,
  getR2Client,
  getPresignedUploadUrl,
  listR2Objects,
} from './r2';
export { enforceRateLimit, isRateLimited } from './rate-limit';
export { enforceLLMQuota } from './llm-quota';
export {
  withLlmRetry,
  promptTokenBound,
  LlmCallError,
  LlmEmptyResponseError,
  LlmParseError,
  LlmValidationError,
} from './llm-call';
export { parseAdminEmails, isAdminEmail } from './admin';
export {
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from './unsubscribe-token';
// `show-accessors` lives in @showbook/shared so client bundles can use
// it without dragging pg-boss / drizzle through. Imported here for
// server-side procedures that need the same helpers.
export {
  pickHeadliner,
  isProductionShow,
  hasProductionLabel,
  getHeadliner,
  getHeadlinerId,
  getSupportPerformers,
  type ShowLike,
  type ShowPerformerLike,
} from '@showbook/shared';

// Setlist intelligence — Phase 2 (badges + songs surface)
export {
  computeSongBadges,
  RARE_THRESHOLD,
  type SongBadge,
  type SongBadgesMap,
  type ComputeSongBadgesInput,
} from './song-badges';
export { rowIsUserDebut } from './routers/songs';

// Setlist intelligence — Phase 1 (predict + corpus types)
export {
  predictSetlist,
  predictedSetlistCached,
  loadCorpusForPrediction,
  coldPrediction,
  bucketTiers,
  aggregate,
  pickActiveTour,
  pickRole,
  bucketByProbability,
  computeConfidence,
  type PredictedSetlistResult,
  type PredictedSong,
  type HotPrediction,
  type ColdPrediction,
  type ColdReason,
  type SongRole,
  type TourCoverage,
  type CorpusRow,
} from './setlist-predict';

// Eval-harness pure metric helpers — Phase 4.
export {
  brierScore,
  precisionAtK,
  recallAtK,
  recallActual,
  calibrationBuckets,
  calibrationError,
  mergeCalibrationBuckets,
  emptyCalibrationCurve,
  type CalibrationBin,
  type PredictedSongLike,
} from './eval-metrics';

// Phase 4 per-show eval primitives — used by the cron in @showbook/jobs
// and by the `eval.rerunShow` tRPC mutation.
export {
  evaluateShow,
  setlistTitles,
  flattenPrediction,
  inferStyle,
  inferStyleForEval,
  loadTruncatedCorpus,
  rerunEvalForShow,
  latestRunId,
  type EvalStyle,
  type PerShowEvalRow,
} from './eval-show';

// Phase 5 — setlist-style classifier (§15b). Pure helpers used by the
// nightly refresh cron, the eval back-test bucketer, and the predicted-
// setlist surface.
export {
  inferStyle as inferSetlistStyle,
  classifyFromSignals,
  reconcileStyleTransition,
  styleSignals,
  meanPairwiseJaccard,
  uniqueSongRatio,
  meanSetlistLength,
  setlistSongSet,
  type SetlistStyle,
  type SetlistStyleOrUnknown,
  type StyleSignals,
} from './setlist-style';
export { lookupSeedStyle, allSeedEntries } from './setlist-style-seeds';

// Phase 5 — rotating-style prediction + multi-night run detection.
export {
  detectMultiNightRun,
  type RunContext,
} from './multi-night-run-detector';
export {
  predictRotating,
  type RotatingPrediction,
  type OverdueSong,
  type HotSong,
  type PositionPool,
  type PositionRole,
  type MultiNightContext,
  type RotatingPredictionResult,
} from './setlist-predict-rotating';
export {
  evaluateReleaseGate,
  type ReleaseGateResult,
  type ReleaseGateBreach,
  type ReleaseGateMetric,
  RELEASE_GATE_THRESHOLDS,
} from './setlist-release-gate';

// Phase 6 — theatrical + improvised prediction models.
export {
  predictTheatrical,
  computeTheatricalSurpriseSlotHits,
  type TheatricalPrediction,
  type TheatricalSongRow,
  type TheatricalRotatingSlot,
  type TheatricalSlotHit,
} from './setlist-predict-theatrical';
export {
  predictImprovised,
  computeShowModes,
  computeVibeSketch,
  computeImprovisedShowModeHit,
  VIBE_AXES,
  type ImprovisedPrediction,
  type ShowMode,
  type VibeSketch,
  type VibeAxis,
  type VibeDelta,
  type ImprovisedShowModeHit,
} from './setlist-predict-improvised';

// Phase 11 — shared set-count prediction shape + special-event union variant.
export {
  computeSetCount,
  setCountFromShowModes,
  setCountFromSingleCount,
  type SetCountPrediction,
} from './setlist-predict-shared';
export {
  lookupSpecialEventRule,
  type SpecialEventPrediction,
  type SpecialEventPastEvent,
  type SpecialEventRuleKind,
} from './setlist-predict-special-event';
export { synthesizeAlbumDropRows } from './album-drop-synthetic';
export {
  resolvePersonalChips,
  __resetTopTracksCacheForTests,
  type PersonalChipSet,
} from './personal-chips';

// Shared read-path normalizers for `shows.setlists`. The base
// normalizer lives in `@showbook/shared`; this module re-exports it
// alongside `resolveShowSetlistsMap`, which adds the legacy
// `shows.setlist text[]` fallback so list/detail consumers can call
// one helper.
export {
  resolveShowSetlistsMap,
  normalizePerformerSetlistsMap,
} from './queries/setlist-normalize';
export {
  dailySpendReport,
  pruneOldSpendCounters,
  SPEND_COUNTER_RETENTION_DAYS,
} from './spend-report';
export type { DailySpendReport, UserSpend } from './spend-report';
export { countersUsable } from './budget';
export { pruneCarriedLimits, restoreLimitsOfNewUser } from './limit-carryover';
export { pruneNews } from './show-news';
export { createGroqClient } from './groq-client';
export { logDailyLimitUsage, recordEmailsSent } from './limit-usage';
export type { WithdrawalJob } from './job-queue';
export { runWithdrawal, type WithdrawalEmail } from './billing/withdraw';
export {
  ACCESS_FEATURES,
  featureCounts,
  featureUserLimit,
  getUserAccess,
  isUserActive,
  userHasFeature,
} from './user-access';
export { hasAiConsent } from './ai-consent';
export type { AccessFeature, FeatureCount, UserAccess } from './user-access';
export {
  AppleCodeRejectedError,
  appleClientSecret,
  appleConfig,
  exchangeAppleAppCode,
} from './apple-auth';
export { venueGuide } from './venue-guide';
export { saveAppleToken } from './apple-tokens';
export { ensureDemoUser } from './demo';
export type { DemoUser } from './demo';
export { processInboundEmail, type InboundOutcome, type InboundResult } from './inbound-email/process';
export { InboundRetryError } from './inbound-email/extract';
export {
  forwardingAddress,
  inboundEmailConfig,
  inboundEmailMaxBytes,
  inboundEmailsPerDay,
} from './inbound-email/config';
export {
  checkInboundHeaders,
  verifyInboundSignature,
  signInboundEmail,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  RECIPIENT_HEADER,
} from './inbound-email/signature';
export { startAppMetrics } from './app-metrics';
export type { ShowPart } from './retried-save';
export { scheduleChangesOn } from './schedule/night';
export { changeSchedule, followsChanges, holdShow } from './schedule/changes';
export { applyEmailChange, type EmailChangeResult } from './schedule/email';
export { queueDueScheduleReminders } from './schedule/reminders';
export { FeedBusyError, readFeed } from './schedule/calendar';
