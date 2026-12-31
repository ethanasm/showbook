"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Tag, Upload, Video, X, ImagePlus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { uploadPhotoForShow, uploadVideoForShow } from "./uploadHelpers";
import { MediaPhoto } from "./MediaPhoto";
import { PhotoLightbox } from "./PhotoLightbox";
import "./media.css";

// Photo links are signed for 10 minutes (MEDIA_READ_URL_TTL in the API). A
// link that fails when it is newer than this has another problem, and asking
// again wouldn't help.
const LINK_FRESH_MS = 9 * 60_000;

// Inline structural styles. media.css used to be the only source of these
// rules; when its chunk failed to apply (FOUC, bad cache, partial CSS
// load, etc.) the section dropped to unstyled HTML — file inputs visible,
// no card backgrounds, no typographic hierarchy. So the structure stays
// inline, in Datebook tokens; media.css adds hover, focus and the
// width-class rules.
const S: Record<string, CSSProperties> = {
  section: {
    display: "flex",
    flexDirection: "column",
    gap: 14,
  },
  sectionHeader: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "4px 18px",
  },
  eyebrow: {
    margin: 0,
    fontSize: "var(--fs-section)",
    fontWeight: 800,
    letterSpacing: "-0.02em",
    color: "var(--ink)",
  },
  count: {
    marginLeft: 8,
    fontWeight: 500,
    color: "var(--muted)",
  },
  note: {
    fontSize: "var(--fs-body)",
    color: "var(--muted)",
  },
  uploader: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    gap: 18,
    alignItems: "center",
    padding: 22,
    background: "var(--surface)",
    borderRadius: "var(--r-lg)",
  },
  uploaderTitle: {
    fontSize: "var(--fs-row)",
    fontWeight: 800,
    color: "var(--ink)",
  },
  uploaderMeta: {
    marginTop: 4,
    fontSize: "var(--fs-body)",
    color: "var(--muted)",
    lineHeight: 1.5,
  },
  uploaderActions: {
    display: "flex",
    gap: 8,
    flexWrap: "wrap",
    justifyContent: "flex-end",
  },
  button: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 44,
    padding: "0 20px",
    border: 0,
    borderRadius: "var(--r-pill)",
    background: "var(--bg)",
    color: "var(--ink)",
    font: "inherit",
    fontSize: "var(--fs-body)",
    fontWeight: 700,
    cursor: "pointer",
  },
  buttonPrimary: {
    background: "var(--ink)",
    color: "var(--bg)",
  },
  buttonDisabled: {
    cursor: "default",
    opacity: 0.45,
  },
  quota: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    gap: 12,
    alignItems: "center",
    padding: "12px 16px",
    background: "var(--surface)",
    borderRadius: "var(--r-md)",
  },
  quotaTrack: {
    height: 8,
    borderRadius: "var(--r-pill)",
    background: "var(--surface3)",
    overflow: "hidden",
  },
  quotaBar: {
    height: "100%",
    borderRadius: "var(--r-pill)",
    background: "var(--ink)",
  },
  quotaCopy: {
    fontSize: "var(--fs-meta)",
    color: "var(--muted)",
    whiteSpace: "nowrap",
    fontFeatureSettings: '"tnum"',
  },
  status: {
    padding: "12px 16px",
    borderRadius: "var(--r-md)",
    background: "var(--surface)",
    fontSize: "var(--fs-body)",
    color: "var(--muted)",
  },
  statusError: {
    fontWeight: 600,
    color: "var(--danger)",
  },
  empty: {
    display: "grid",
    placeItems: "center",
    minHeight: 150,
    padding: "24px 16px",
    background: "var(--surface)",
    borderRadius: "var(--r-lg)",
    textAlign: "center",
  },
  emptyTitle: {
    fontSize: "var(--fs-row)",
    color: "var(--ink)",
    fontWeight: 800,
  },
  emptyBody: {
    marginTop: 4,
    maxWidth: 420,
    fontSize: "var(--fs-body)",
    lineHeight: 1.5,
    color: "var(--muted)",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
    gap: 12,
  },
  card: {
    position: "relative",
    minWidth: 0,
    background: "var(--surface)",
    borderRadius: "var(--r-md)",
  },
  cardFrame: {
    aspectRatio: "4 / 3",
    overflow: "hidden",
    borderRadius: "var(--r-md) var(--r-md) 0 0",
    background: "var(--surface2)",
  },
  cardTrigger: {
    display: "block",
    width: "100%",
    height: "100%",
    padding: 0,
    border: 0,
    background: "transparent",
    cursor: "zoom-in",
  },
  cardMedia: {
    width: "100%",
    height: "100%",
    display: "block",
    objectFit: "cover",
  },
  cardMeta: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    minHeight: 44,
    padding: "6px 8px 6px 14px",
  },
  cardLabel: {
    minWidth: 0,
    fontSize: "var(--fs-meta)",
    color: "var(--muted)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  cardDelete: {
    flex: "0 0 auto",
    minHeight: 36,
    padding: "0 12px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    border: 0,
    borderRadius: "var(--r-pill)",
    background: "transparent",
    color: "var(--danger)",
    font: "inherit",
    fontSize: "var(--fs-body)",
    fontWeight: 600,
    cursor: "pointer",
  },
};

type MediaScope = "show" | "venue" | "performer";

export type MediaPerformer = { id: string; name: string };

type MediaAsset = {
  id: string;
  mediaType: "photo" | "video";
  bytes: number;
  durationMs?: number | null;
  urls: Record<string, string>;
  performerIds?: string[];
  sourceShow?: {
    id: string;
    title: string;
    date: string | null;
    venue: { id: string; name: string } | null;
  } | null;
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatDate(date: string | null | undefined): string {
  if (!date) return "date tbd";
  const parsed = new Date(`${date}T00:00:00`);
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function MediaSection({
  scope,
  showId,
  venueId,
  performerId,
  lineup = [],
  canUpload = true,
}: {
  scope: MediaScope;
  showId?: string;
  venueId?: string;
  performerId?: string;
  lineup?: MediaPerformer[];
  // Only meaningful for scope === "show". When false, the upload UI is
  // hidden — the server also rejects uploads for shows that haven't
  // started yet (see hasShowDayArrived).
  canUpload?: boolean;
}) {
  const utils = trpc.useUtils();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openTagPickerFor, setOpenTagPickerFor] = useState<string | null>(null);
  const [viewingPhotoId, setViewingPhotoId] = useState<string | null>(null);

  // Auto-tag rule: a photo uploaded from a single-performer show gets
  // tagged with that performer. Multi-performer shows leave new uploads
  // untagged so the user can pick per asset.
  const defaultPerformerIds = useMemo(
    () => (lineup.length === 1 && lineup[0] ? [lineup[0].id] : []),
    [lineup],
  );

  const showMedia = trpc.media.listForShow.useQuery(
    { showId: showId ?? "" },
    { enabled: scope === "show" && Boolean(showId) },
  );
  const venueMedia = trpc.media.listForVenue.useQuery(
    { venueId: venueId ?? "" },
    { enabled: scope === "venue" && Boolean(venueId) },
  );
  const performerMedia = trpc.media.listForPerformer.useQuery(
    { performerId: performerId ?? "" },
    { enabled: scope === "performer" && Boolean(performerId) },
  );
  const quota = trpc.media.getQuota.useQuery(
    { showId: showId ?? "" },
    { enabled: scope === "show" && Boolean(showId) },
  );

  const createIntent = trpc.media.createUploadIntent.useMutation();
  const completeUpload = trpc.media.completeUpload.useMutation();
  const deleteMedia = trpc.media.delete.useMutation({
    onSuccess: () => invalidateMedia(),
  });
  // Optimistic update so a click on the X button reflects in the UI
  // immediately. Without this, a user who removes a tag right after
  // adding it can race the in-flight refetch — the new asset prop hasn't
  // landed yet, so the click fires against stale `performerIds` and the
  // tag silently stays.
  const setPerformersMutation = trpc.media.setPerformers.useMutation({
    onMutate: async ({ assetId, performerIds: nextIds }) => {
      const snapshots: {
        listForShow?: ReturnType<typeof utils.media.listForShow.getData>;
        listForVenue?: ReturnType<typeof utils.media.listForVenue.getData>;
        listForPerformer?: ReturnType<typeof utils.media.listForPerformer.getData>;
      } = {};
      if (showId) {
        await utils.media.listForShow.cancel({ showId });
        snapshots.listForShow = utils.media.listForShow.getData({ showId });
        utils.media.listForShow.setData({ showId }, (old) =>
          old
            ? old.map((a) =>
                a.id === assetId ? { ...a, performerIds: nextIds } : a,
              )
            : old,
        );
      }
      if (venueId) {
        await utils.media.listForVenue.cancel({ venueId });
        snapshots.listForVenue = utils.media.listForVenue.getData({ venueId });
        utils.media.listForVenue.setData({ venueId }, (old) =>
          old
            ? old.map((a) =>
                a.id === assetId ? { ...a, performerIds: nextIds } : a,
              )
            : old,
        );
      }
      if (performerId) {
        await utils.media.listForPerformer.cancel({ performerId });
        snapshots.listForPerformer = utils.media.listForPerformer.getData({
          performerId,
        });
        utils.media.listForPerformer.setData({ performerId }, (old) =>
          old
            ? old.map((a) =>
                a.id === assetId ? { ...a, performerIds: nextIds } : a,
              )
            : old,
        );
      }
      return snapshots;
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      if (showId && context.listForShow !== undefined) {
        utils.media.listForShow.setData({ showId }, context.listForShow);
      }
      if (venueId && context.listForVenue !== undefined) {
        utils.media.listForVenue.setData({ venueId }, context.listForVenue);
      }
      if (performerId && context.listForPerformer !== undefined) {
        utils.media.listForPerformer.setData(
          { performerId },
          context.listForPerformer,
        );
      }
    },
    onSettled: () => {
      invalidateMedia();
      // setPerformers may auto-add a performer to the show's lineup
      // (showPerformers row), so refresh the show detail too.
      if (showId) utils.shows.detail.invalidate({ showId });
    },
  });

  // Local cache of performer name → id learned from search results, so
  // chips can render the right label even before listForShow refetches.
  const [knownNames, setKnownNames] = useState<Record<string, string>>({});
  function rememberName(id: string, name: string) {
    setKnownNames((prev) => (prev[id] === name ? prev : { ...prev, [id]: name }));
  }

  async function setAssetPerformers(asset: MediaAsset, performerIds: string[]) {
    try {
      await setPerformersMutation.mutateAsync({
        assetId: asset.id,
        performerIds,
      });
    } catch {
      // Handled by mutation onError / global MutationCache toast.
    }
  }

  const assets = useMemo(() => {
    if (scope === "show") return (showMedia.data ?? []) as MediaAsset[];
    if (scope === "venue") return (venueMedia.data ?? []) as MediaAsset[];
    return (performerMedia.data ?? []) as MediaAsset[];
  }, [performerMedia.data, scope, showMedia.data, venueMedia.data]);

  const isLoading =
    showMedia.isLoading || venueMedia.isLoading || performerMedia.isLoading;
  const isUploading = createIntent.isPending || completeUpload.isPending || Boolean(status);
  const quotaData = quota.data;
  const userUsed = quotaData?.used.userBytes ?? 0;
  const userLimit = quotaData?.limits.userBytes ?? 1;
  const showUsed = quotaData?.used.showBytes ?? 0;
  const showLimit = quotaData?.limits.showBytes ?? 1;
  const quotaPct = Math.min(100, Math.round((showUsed / showLimit) * 100));
  const uploadBlocked =
    scope === "show" &&
    quotaData &&
    (quotaData.used.showBytes >= quotaData.limits.showBytes ||
      quotaData.used.showPhotos >= quotaData.limits.showMaxPhotos ||
      quotaData.used.showVideos >= quotaData.limits.showMaxVideos);

  function invalidateMedia() {
    if (showId) {
      utils.media.listForShow.invalidate({ showId });
      utils.media.getQuota.invalidate({ showId });
    }
    if (venueId) utils.media.listForVenue.invalidate({ venueId });
    if (performerId) utils.media.listForPerformer.invalidate({ performerId });
  }

  async function handlePhoto(file: File) {
    if (!showId) return;
    setError(null);
    try {
      await uploadPhotoForShow({
        showId,
        file,
        performerIds: defaultPerformerIds,
        createIntent: (input) => createIntent.mutateAsync(input),
        completeUpload: (input) => completeUpload.mutateAsync(input),
        onStatus: setStatus,
      });
      invalidateMedia();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photo upload failed");
    } finally {
      setStatus(null);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  }

  async function handleVideo(file: File) {
    if (!showId) return;
    setError(null);
    try {
      await uploadVideoForShow({
        showId,
        file,
        performerIds: defaultPerformerIds,
        createIntent: (input) => createIntent.mutateAsync(input),
        completeUpload: (input) => completeUpload.mutateAsync(input),
        onStatus: setStatus,
      });
      invalidateMedia();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Video upload failed");
    } finally {
      setStatus(null);
      if (videoInputRef.current) videoInputRef.current.value = "";
    }
  }

  function sourceLabel(asset: MediaAsset): string {
    if (scope === "show") {
      return asset.mediaType === "photo" ? formatBytes(asset.bytes) : `video · ${formatBytes(asset.bytes)}`;
    }
    const show = asset.sourceShow;
    if (!show) return formatBytes(asset.bytes);
    const place = show.venue?.name ? ` · ${show.venue.name}` : "";
    return `${show.title} · ${formatDate(show.date)}${scope === "performer" ? place : ""}`;
  }

  const photoDisabled = Boolean(uploadBlocked) || isUploading;
  const videoDisabled = Boolean(uploadBlocked) || isUploading;

  const lightboxPhotos = useMemo(
    () =>
      assets
        .filter((a) => a.mediaType === "photo")
        .map((a) => ({
          id: a.id,
          urls: a.urls,
          label: scope === "show" ? undefined : sourceLabel(a),
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets, scope],
  );
  const mediaQuery =
    scope === "show" ? showMedia : scope === "venue" ? venueMedia : performerMedia;
  function refreshExpiredLinks() {
    if (Date.now() - mediaQuery.dataUpdatedAt > LINK_FRESH_MS) void mediaQuery.refetch();
  }

  const viewingPhotoIndex = viewingPhotoId
    ? lightboxPhotos.findIndex((p) => p.id === viewingPhotoId)
    : -1;

  return (
    <section className="media-section" style={S.section} data-testid="media-section">
      <div className="media-section__header" style={S.sectionHeader}>
        <h2 className="media-section__eyebrow" style={S.eyebrow}>
          {scope === "show" ? "Photos and videos" : "Media from your shows"}
          <span className="sr-only">, </span>
          <span style={S.count}>{assets.length}</span>
        </h2>
        <div className="media-section__note" style={S.note}>
          Photos and short MP4 clips, stored in Showbook
        </div>
      </div>

      {scope === "show" && canUpload && (
        <>
          <div className="media-uploader" style={S.uploader}>
            <div>
              <div className="media-uploader__title" style={S.uploaderTitle}>Add event media</div>
              <div className="media-uploader__meta" style={S.uploaderMeta}>
                Up to {quotaData?.limits.showMaxPhotos ?? 30} photos and{" "}
                {quotaData?.limits.showMaxVideos ?? 2} videos for this show. Videos must be MP4.
              </div>
            </div>
            <div className="media-uploader__actions" style={S.uploaderActions}>
              <button
                type="button"
                className="media-button media-button--primary"
                style={{
                  ...S.button,
                  ...S.buttonPrimary,
                  ...(photoDisabled ? S.buttonDisabled : {}),
                }}
                disabled={photoDisabled}
                onClick={() => photoInputRef.current?.click()}
              >
                <ImagePlus size={18} aria-hidden="true" /> Photo
              </button>
              <button
                type="button"
                className="media-button"
                style={{
                  ...S.button,
                  ...(videoDisabled ? S.buttonDisabled : {}),
                }}
                disabled={videoDisabled}
                onClick={() => videoInputRef.current?.click()}
              >
                <Video size={18} aria-hidden="true" /> Video
              </button>
              <input
                ref={photoInputRef}
                className="media-file-input"
                data-testid="media-photo-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                hidden
                style={{ display: "none" }}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handlePhoto(file);
                }}
              />
              <input
                ref={videoInputRef}
                className="media-file-input"
                data-testid="media-video-input"
                type="file"
                accept="video/mp4"
                hidden
                style={{ display: "none" }}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleVideo(file);
                }}
              />
            </div>
          </div>

          {quotaData && (
            <div className="media-quota" style={S.quota} data-testid="media-quota">
              <div className="media-quota__track" style={S.quotaTrack} aria-hidden="true">
                <div className="media-quota__bar" style={{ ...S.quotaBar, width: `${quotaPct}%` }} />
              </div>
              <div className="media-quota__copy" style={S.quotaCopy}>
                {formatBytes(showUsed)} / {formatBytes(showLimit)} show ·{" "}
                {formatBytes(userUsed)} / {formatBytes(userLimit)} user
              </div>
            </div>
          )}
        </>
      )}

      {status && (
        <div className="media-status" style={S.status} data-testid="media-upload-status">
          <Upload size={14} aria-hidden="true" style={{ verticalAlign: -2, marginRight: 6 }} />
          {status}…
        </div>
      )}
      {error && (
        <div
          className="media-status media-status--error"
          style={{ ...S.status, ...S.statusError }}
          data-testid="media-upload-error"
        >
          {error}
        </div>
      )}
      {uploadBlocked && (
        <div
          className="media-status media-status--error"
          style={{ ...S.status, ...S.statusError }}
          data-testid="media-quota-blocked"
        >
          This show has reached its media limit.
        </div>
      )}

      {isLoading ? (
        <div className="media-empty" style={S.empty}>
          <div>
            <div className="media-empty__title" style={S.emptyTitle}>Loading media</div>
            <div className="media-empty__body" style={S.emptyBody}>Collecting photos and videos for this view.</div>
          </div>
        </div>
      ) : assets.length === 0 ? (
        // When the uploader card is already showing for an empty show, the
        // standalone "No media yet" card is redundant noise — the uploader
        // itself conveys the empty state. For venue/performer scopes (no
        // uploader) we still need this card to fill the section.
        scope === "show" && canUpload ? null : (
          <div className="media-empty" style={S.empty}>
            <div>
              <div className="media-empty__title" style={S.emptyTitle}>No media yet</div>
              <div className="media-empty__body" style={S.emptyBody}>
                {scope === "show"
                  ? canUpload
                    ? "Add a few photos or a short video from the night."
                    : "You can add photos and videos from the day of the show."
                  : "Media uploaded to matching shows will collect here automatically."}
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="media-grid" style={S.grid} data-testid="media-gallery">
          {assets.map((asset) => {
            const showTagPicker = scope === "show";
            const isPickerOpen = openTagPickerFor === asset.id;
            return (
              <article className="media-card" style={S.card} key={asset.id}>
                <div className="media-card__frame" style={S.cardFrame}>
                  {asset.mediaType === "photo" ? (
                    <button
                      type="button"
                      className="media-card__trigger"
                      style={S.cardTrigger}
                      aria-label={
                        scope === "show"
                          ? `View photo ${lightboxPhotos.findIndex((p) => p.id === asset.id) + 1} full size`
                          : `View photo (${sourceLabel(asset)}) full size`
                      }
                      data-testid="media-photo-trigger"
                      onClick={() => setViewingPhotoId(asset.id)}
                    >
                      <MediaPhoto assetId={asset.id} urls={asset.urls} style={S.cardMedia} />
                    </button>
                  ) : (
                    <video
                      src={asset.urls.source}
                      controls
                      preload="metadata"
                      style={{ ...S.cardMedia, background: "var(--accent-text)" }}
                    />
                  )}
                </div>
                <div className="media-card__meta" style={S.cardMeta}>
                  <div className="media-card__label" style={S.cardLabel} title={sourceLabel(asset)}>
                    {sourceLabel(asset)}
                  </div>
                  {scope === "show" && (
                    <button
                      type="button"
                      className="media-card__delete"
                      style={S.cardDelete}
                      aria-label="Delete media"
                      onClick={() => deleteMedia.mutate({ assetId: asset.id })}
                    >
                      Delete
                    </button>
                  )}
                </div>
                {showTagPicker && (
                  <TagEditor
                    asset={asset}
                    lineup={lineup}
                    knownNames={knownNames}
                    rememberName={rememberName}
                    isOpen={isPickerOpen}
                    onToggleOpen={() =>
                      setOpenTagPickerFor(isPickerOpen ? null : asset.id)
                    }
                    onCommit={(ids) => setAssetPerformers(asset, ids)}
                    isPending={setPerformersMutation.isPending}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}

      {viewingPhotoIndex >= 0 && (
        <PhotoLightbox
          photos={lightboxPhotos}
          activeIndex={viewingPhotoIndex}
          onChangeIndex={(nextIdx) => {
            const target = lightboxPhotos[nextIdx];
            if (target) setViewingPhotoId(target.id);
          }}
          onClose={() => setViewingPhotoId(null)}
          refreshing={mediaQuery.isFetching}
          onLoadError={refreshExpiredLinks}
        />
      )}
    </section>
  );
}

function TagEditor({
  asset,
  lineup,
  knownNames,
  rememberName,
  isOpen,
  onToggleOpen,
  onCommit,
  isPending,
}: {
  asset: MediaAsset;
  lineup: MediaPerformer[];
  knownNames: Record<string, string>;
  rememberName: (id: string, name: string) => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  onCommit: (performerIds: string[]) => Promise<void>;
  isPending: boolean;
}) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      setDebouncedQuery("");
    }
  }, [isOpen]);

  const search = trpc.performers.search.useQuery(
    { query: debouncedQuery },
    { enabled: isOpen && debouncedQuery.length >= 1 },
  );

  const performerIds = asset.performerIds ?? [];
  const nameFor = (id: string): string => {
    const fromLineup = lineup.find((p) => p.id === id)?.name;
    if (fromLineup) return fromLineup;
    return knownNames[id] ?? "Unknown performer";
  };
  const tagged = performerIds.map((id) => ({ id, name: nameFor(id) }));

  async function addPerformer(p: { id: string; name: string }) {
    rememberName(p.id, p.name);
    if (performerIds.includes(p.id)) return;
    await onCommit([...performerIds, p.id]);
    setQuery("");
  }

  async function removePerformer(id: string) {
    await onCommit(performerIds.filter((existing) => existing !== id));
  }

  const results = (search.data ?? []).filter(
    (row) => !performerIds.includes(row.id),
  );

  return (
    <div className="media-card__tags" data-testid="media-card-tags">
      {tagged.map((p) => (
        <span key={p.id} className="media-tag">
          {p.name}
          <button
            type="button"
            className="media-tag__remove"
            aria-label={`Remove ${p.name}`}
            disabled={isPending}
            onClick={() => removePerformer(p.id)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </span>
      ))}
      <button
        type="button"
        className="media-tag media-tag--button"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        data-testid="media-tag-edit"
      >
        <Tag size={14} aria-hidden="true" />
        {tagged.length === 0 ? "Tag performers" : "Add"}
      </button>
      {isOpen && (
        <div className="media-tag-picker" data-testid="media-tag-picker">
          <input
            type="text"
            className="media-tag-picker__search"
            placeholder="Search performers…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            data-testid="media-tag-search"
          />
          <div className="media-tag-picker__results">
            {debouncedQuery.length === 0 ? (
              <div className="media-tag-picker__hint">
                Type a performer name. Selecting one not yet on this show
                will add them to the lineup.
              </div>
            ) : search.isLoading ? (
              <div className="media-tag-picker__hint">Searching…</div>
            ) : results.length === 0 ? (
              <div className="media-tag-picker__hint">No matches.</div>
            ) : (
              results.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="media-tag-picker__row"
                  disabled={isPending}
                  onClick={() => addPerformer({ id: row.id, name: row.name })}
                >
                  {row.name}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

