/**
 * Upload route — `/show/[id]/upload`.
 *
 * Picks photos / videos from the device library, uploads them through the
 * `lib/media/upload.ts` pipeline, and streams progress per file. When any
 * file hits over-quota, redirect to `/over-quota` and stop the rest of the
 * batch (consistent with the server's all-or-nothing quota check).
 *
 * Captions can be edited inline on each row before the per-file upload
 * starts. Once a row has progressed past `queued` its caption is locked
 * (the server already received it as part of `createUploadIntent`).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AlertCircle, Camera, Image as ImageIcon } from 'lucide-react-native';

import { EditorHeader } from '../../../components/show-tabs/EditorHeader';
import { ContentColumn } from '../../../components/design-system/ContentColumn';
import { EmptyState } from '../../../components/EmptyState';
import { Uploader, type UploaderRow } from '../../../components/Uploader';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';
import {
  pickMediaFromLibrary,
  captureMediaFromCamera,
  uploadFile,
  OverQuotaError,
  UploadCancelledError,
  MAX_SELECTION,
  classifyPickedFiles,
  summarizeShowCapacity,
  summarizeBlocked,
  type ClassifiedRow,
  type SelectedFile,
  type UploadServer,
} from '@/lib/media';
import { finishUploadBatch, whileMounted } from '@/lib/media/upload-screen';

function makeUploadServer(
  client: ReturnType<typeof trpc.useUtils>['client'],
): UploadServer {
  // The mobile tRPC client returns the server's DTOs directly, so we wrap
  // the procedures into the small `UploadServer` interface our pipeline
  // talks to. Errors propagate as-is — `mapServerError` in `upload.ts`
  // handles BAD_REQUEST quota messages and HTTP-status edge cases.
  return {
    createUploadIntent: (input) => client.media.createUploadIntent.mutate(input),
    completeUpload: (input) =>
      client.media.completeUpload.mutate(input).then((dto) => ({
        id: dto.id,
        showId: dto.showId,
        mediaType: dto.mediaType,
        status: dto.status,
        caption: dto.caption,
        bytes: dto.bytes,
        performerIds: dto.performerIds,
        urls: dto.urls,
      })),
  };
}

export default function UploadScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { showToast } = useFeedback();
  const params = useLocalSearchParams<{ id: string }>();
  const showId = typeof params.id === 'string' ? params.id : '';

  const utils = trpc.useUtils();
  const auth = useAuth();
  // tRPC attaches the Bearer JWT via its httpBatchLink headers callback,
  // but the upload pipeline talks to `/api/media/upload` directly via
  // expo-file-system's native upload task — bypassing tRPC — so we have
  // to plumb the token through to the PUT explicitly. Reading it via a
  // ref so a refresh that happens mid-upload is picked up on the next
  // attempt.
  const authRef = useRef(auth);
  authRef.current = auth;
  const [rows, setRows] = useState<UploaderRow[]>([]);
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // Leaving the screen any way other than Close (swipe back, Android back,
  // a deep link replacing it) unmounts it without calling `cancel()`, and
  // the batch is left to finish off-screen: aborting it would strand
  // pending media rows that hold quota until the nightly prune. The loop
  // checks this ref so it stops touching screen state and never redirects
  // a user who has already left (see lib/media/upload-screen.ts).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The capacity gate: how many photo / video slots are left on THIS
  // show. The picker can return up to MAX_SELECTION files; we slot
  // them into the remaining capacity in input order and mark the rest
  // `blocked` rather than letting the server reject them later.
  const quotaQuery = trpc.media.getQuota.useQuery(
    { showId },
    { enabled: !!showId, staleTime: 5_000 },
  );
  const capacity = summarizeShowCapacity(quotaQuery.data);
  // Account for rows already in the sheet — picking the same file
  // twice still de-dupes by URI, but a user who picked 2, then picks 3
  // more on a 28/30 show should still hit the cap on the 3rd
  // increment, not the 5th.
  const queuedNow = rows.filter(
    (r) => r.status === 'queued' || r.status === 'uploading',
  );
  const photosRemainingForNextPick = Math.max(
    0,
    capacity.photosRemaining -
      queuedNow.filter((r) => r.file.mediaType === 'photo').length,
  );
  const videosRemainingForNextPick = Math.max(
    0,
    capacity.videosRemaining -
      queuedNow.filter((r) => r.file.mediaType === 'video').length,
  );

  // Auto-pick on mount UNLESS the show is at cap (no slot for any
  // file). Opening the system picker just to immediately blocked-
  // banner everything they pick is worse UX than rendering the
  // at-cap state up front.
  useEffect(() => {
    if (capacity.atCap) return;
    void runPicker();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capacity.atCap]);

  const runPicker = useCallback(async () => {
    setPicking(true);
    try {
      const res = await pickMediaFromLibrary();
      if (res.permissionDenied) {
        showToast({
          kind: 'error',
          text: 'Showbook needs photo library access to upload.',
        });
        return;
      }
      if (res.cancelled) return;
      setRows((prev) =>
        mergeFiles(
          prev,
          res.files,
          photosRemainingForNextPick,
          videosRemainingForNextPick,
          capacity.photoLimit,
          capacity.videoLimit,
        ),
      );
    } finally {
      setPicking(false);
    }
  }, [
    showToast,
    photosRemainingForNextPick,
    videosRemainingForNextPick,
    capacity.photoLimit,
    capacity.videoLimit,
  ]);

  const runCamera = useCallback(async () => {
    setPicking(true);
    try {
      const res = await captureMediaFromCamera();
      if (res.permissionDenied) {
        showToast({
          kind: 'error',
          text: 'Showbook needs camera access to capture media.',
        });
        return;
      }
      if (res.cancelled) return;
      setRows((prev) =>
        mergeFiles(
          prev,
          res.files,
          photosRemainingForNextPick,
          videosRemainingForNextPick,
          capacity.photoLimit,
          capacity.videoLimit,
        ),
      );
    } finally {
      setPicking(false);
    }
  }, [
    showToast,
    photosRemainingForNextPick,
    videosRemainingForNextPick,
    capacity.photoLimit,
    capacity.videoLimit,
  ]);

  const onCaptionChange = useCallback((rowId: string, caption: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.id === rowId ? { ...r, file: { ...r.file, caption } } : r,
      ),
    );
  }, []);

  const onRemove = useCallback((rowId: string) => {
    setRows((prev) => prev.filter((r) => r.id !== rowId));
  }, []);

  const startUpload = useCallback(async () => {
    if (rows.length === 0 || uploading) return;
    setUploading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const server = makeUploadServer(utils.client);
    // Row updates from a batch that outlives the screen are dropped.
    const updateRows = whileMounted(mountedRef, setRows);

    let overQuotaHit = false;
    for (const row of rows) {
      if (row.status !== 'queued') continue;
      if (controller.signal.aborted) break;

      updateRows((prev) =>
        prev.map((r) =>
          r.id === row.id ? { ...r, status: 'uploading', progress: 0 } : r,
        ),
      );
      try {
        await uploadFile(row.file, {
          server,
          showId,
          signal: controller.signal,
          getAuthToken: () => authRef.current.token,
          onProgress: (fraction) => {
            updateRows((prev) =>
              prev.map((r) =>
                r.id === row.id ? { ...r, progress: fraction } : r,
              ),
            );
          },
        });
        updateRows((prev) =>
          prev.map((r) =>
            r.id === row.id ? { ...r, status: 'success', progress: 1 } : r,
          ),
        );
      } catch (err) {
        if (err instanceof OverQuotaError) {
          overQuotaHit = true;
          updateRows((prev) =>
            prev.map((r) =>
              r.id === row.id
                ? { ...r, status: 'failed', errorMessage: err.message }
                : r,
            ),
          );
          break;
        }
        if (err instanceof UploadCancelledError) {
          updateRows((prev) =>
            prev.map((r) =>
              r.id === row.id ? { ...r, status: 'cancelled' } : r,
            ),
          );
          break;
        }
        const message = err instanceof Error ? err.message : 'Upload failed';
        updateRows((prev) =>
          prev.map((r) =>
            r.id === row.id ? { ...r, status: 'failed', errorMessage: message } : r,
          ),
        );
      }
    }

    const finish = finishUploadBatch({ mounted: mountedRef.current, overQuotaHit });
    // Show detail sits under this screen with its media list cached; refresh
    // it whether or not the user is still here (`utils` outlives the screen).
    if (finish.invalidateMediaList) void utils.media.listForShow.invalidate({ showId });
    if (finish.resetScreen) {
      setUploading(false);
      abortRef.current = null;
    }
    if (finish.redirectTo) router.replace(finish.redirectTo);
  }, [rows, uploading, utils, showId, router]);

  const onRetry = useCallback(
    (rowId: string) => {
      setRows((prev) =>
        prev.map((r) =>
          r.id === rowId ? { ...r, status: 'queued', progress: 0, errorMessage: undefined } : r,
        ),
      );
      // Kick off another pass; queued rows will resume.
      void startUpload();
    },
    [startUpload],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    if (router.canGoBack()) router.back();
    else router.replace(`/show/${showId}`);
  }, [router, showId]);

  const queuedCount = rows.filter((r) => r.status === 'queued').length;
  // The reason is implied by the file type: the only count cap that
  // applies to photos is `showMaxPhotos`, ditto videos. We don't need
  // to store it separately on the row.
  const blockedSummary = summarizeBlocked(
    rows.map((r) =>
      r.status === 'blocked'
        ? {
            file: r.file,
            status: 'blocked',
            reason: r.file.mediaType === 'video' ? 'video_cap' : 'photo_cap',
          }
        : { file: r.file, status: 'queued' },
    ),
  );
  // Banner copy when the user picked more than the show can hold.
  // We always show this when there's at least one blocked row so the
  // experience of "I picked 5, only 2 went" is loud.
  const blockedBanner = (() => {
    if (blockedSummary.totalBlocked === 0) return null;
    const parts: string[] = [];
    if (blockedSummary.blockedPhotos > 0) {
      parts.push(
        `${blockedSummary.blockedPhotos} ${blockedSummary.blockedPhotos === 1 ? 'photo' : 'photos'}`,
      );
    }
    if (blockedSummary.blockedVideos > 0) {
      parts.push(
        `${blockedSummary.blockedVideos} ${blockedSummary.blockedVideos === 1 ? 'video' : 'videos'}`,
      );
    }
    const total = rows.length;
    const willUpload = blockedSummary.queuedCount;
    const photoLimitCopy = Number.isFinite(capacity.photoLimit)
      ? `Limit is ${capacity.photoLimit} photos per show`
      : 'Per-show photo limit reached';
    return {
      headline: `${willUpload} of ${total} will upload — ${parts.join(' + ')} won't`,
      detail: `${photoLimitCopy} (you have ${capacity.photoUsed} on this show).`,
    };
  })();

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <EditorHeader title="Add media" onBack={cancel} backLabel="Close" />

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 96 }}
      >
        <ContentColumn kind="form">
        {capacity.atCap ? (
          // No remaining photo OR video capacity. The picker isn't
          // auto-opened (gated by the useEffect above) and we render
          // a dedicated empty state instead of the "pick or shoot"
          // chooser. The CTA bounces back to show detail where the
          // user can remove existing media.
          <View style={styles.center}>
            <EmptyState
              title="Photo limit reached"
              subtitle={`You've added the maximum ${
                Number.isFinite(capacity.photoLimit) ? capacity.photoLimit : 30
              } photos and ${
                Number.isFinite(capacity.videoLimit) ? capacity.videoLimit : 2
              } videos to this show. Remove a few to make room.`}
              cta={{ label: 'Back to show', onPress: cancel }}
            />
          </View>
        ) : rows.length === 0 ? (
          picking ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.muted} />
            </View>
          ) : (
            <View style={styles.center}>
              <EmptyState
                title="Add a photo or video"
                subtitle={`Snap a new one or pick up to ${MAX_SELECTION} from your library.`}
              />
              <View style={styles.chooserRow}>
                <Pressable
                  onPress={() => void runPicker()}
                  accessibilityRole="button"
                  accessibilityLabel="Pick photos from library"
                  style={({ pressed }) => [
                    styles.sourceCard,
                    { backgroundColor: pressed ? colors.surfaceHover : colors.surface },
                  ]}
                >
                  <View style={[styles.sourceDisc, { backgroundColor: colors.accent }]}>
                    <ImageIcon size={22} color={colors.accentText} strokeWidth={2} />
                  </View>
                  <Text style={[styles.chooserLabel, { color: colors.ink }]}>
                    Photo library
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void runCamera()}
                  accessibilityRole="button"
                  accessibilityLabel="Take photo with camera"
                  style={({ pressed }) => [
                    styles.sourceCard,
                    { backgroundColor: pressed ? colors.surfaceHover : colors.surface },
                  ]}
                >
                  <View style={[styles.sourceDisc, { backgroundColor: colors.surfaceRaised }]}>
                    <Camera size={22} color={colors.ink} strokeWidth={2} />
                  </View>
                  <Text style={[styles.chooserLabel, { color: colors.ink }]}>
                    Take photo
                  </Text>
                </Pressable>
              </View>
            </View>
          )
        ) : (
          <>
            {blockedBanner ? (
              <View
                style={[
                  styles.blockedBanner,
                  {
                    backgroundColor: colors.surface,
                  },
                ]}
                accessibilityRole="alert"
                accessibilityLabel={`${blockedBanner.headline}. ${blockedBanner.detail}`}
              >
                <View style={styles.blockedBannerIcon}>
                  <AlertCircle size={16} color={colors.danger} strokeWidth={2} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.blockedBannerHeadline, { color: colors.ink }]}>
                    {blockedBanner.headline}
                  </Text>
                  <Text style={[styles.blockedBannerDetail, { color: colors.muted }]}>
                    {blockedBanner.detail}
                  </Text>
                </View>
              </View>
            ) : null}
            <Uploader
              rows={rows}
              onCaptionChange={onCaptionChange}
              onRemove={onRemove}
              onRetry={onRetry}
              captionsEditable={!uploading}
            />
            {!uploading && rows.length < MAX_SELECTION ? (
              <View style={styles.addMoreRow}>
                <Pressable
                  onPress={() => void runCamera()}
                  accessibilityRole="button"
                  accessibilityLabel="Take another photo"
                  style={({ pressed }) => [
                    styles.addMoreBtn,
                    { backgroundColor: colors.surfaceRaised, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Camera size={16} color={colors.ink} strokeWidth={2} />
                  <Text style={[styles.addMoreLabel, { color: colors.ink }]}>
                    Take photo
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void runPicker()}
                  accessibilityRole="button"
                  accessibilityLabel="Add from photo library"
                  style={({ pressed }) => [
                    styles.addMoreBtn,
                    { backgroundColor: colors.surfaceRaised, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <ImageIcon size={16} color={colors.ink} strokeWidth={2} />
                  <Text style={[styles.addMoreLabel, { color: colors.ink }]}>
                    From library
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </>
        )}
        </ContentColumn>
      </ScrollView>

      {rows.length > 0 ? (
        <View
          style={[
            styles.footer,
            {
              paddingBottom: 12 + insets.bottom,
              backgroundColor: colors.bg,
            },
          ]}
        >
          <Pressable
            disabled={uploading || queuedCount === 0}
            onPress={() => void startUpload()}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor:
                  queuedCount === 0 ? colors.surfaceRaised : colors.accent,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            {uploading ? (
              <ActivityIndicator color={colors.accentText} />
            ) : (
              <Text style={[styles.primaryLabel, { color: colors.accentText }]}>
                {queuedCount === 0
                  ? 'Done'
                  : blockedSummary.totalBlocked > 0
                    ? `Upload ${queuedCount} of ${rows.length}`
                    : `Upload ${queuedCount}${queuedCount === 1 ? ' file' : ' files'}`}
              </Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function mergeFiles(
  prev: UploaderRow[],
  files: SelectedFile[],
  photosRemaining: number,
  videosRemaining: number,
  photoLimit: number,
  videoLimit: number,
): UploaderRow[] {
  // De-dupe by URI so re-picking the same asset doesn't enqueue twice.
  const existingUris = new Set(prev.map((r) => r.file.uri));
  const newFiles = files.filter((f) => !existingUris.has(f.uri));
  // Honour the absolute selection cap (MAX_SELECTION = 12) BEFORE
  // classifying — capacity-blocking the 13th file would be confusing
  // since the picker shouldn't have returned that many in the first
  // place, but iOS occasionally over-returns.
  const headroom = Math.max(0, MAX_SELECTION - prev.length);
  const trimmed = newFiles.slice(0, headroom);
  const classified: ClassifiedRow[] = classifyPickedFiles({
    files: trimmed,
    photosRemaining,
    videosRemaining,
  });
  const next = [...prev];
  for (const c of classified) {
    const id = `${c.file.uri}#${next.length}`;
    if (c.status === 'queued') {
      next.push({ id, file: c.file, status: 'queued', progress: 0 });
    } else {
      next.push({
        id,
        file: c.file,
        status: 'blocked',
        progress: 0,
        // The errorMessage shows up in the row's status line — keep
        // it specific so the user understands which cap (and at what
        // number) is blocking the upload.
        errorMessage:
          c.reason === 'photo_cap'
            ? Number.isFinite(photoLimit)
              ? `Show is at the ${photoLimit}-photo limit`
              : 'Show is at the photo limit'
            : Number.isFinite(videoLimit)
              ? `Show is at the ${videoLimit}-video limit`
              : 'Show is at the video limit',
      });
    }
  }
  return next;
}

const styles = StyleSheet.create({
  center: {
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    paddingTop: 12,
    paddingHorizontal: 16,
  },
  primaryBtn: {
    minHeight: 52,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: {
    fontFamily: 'Geist Sans 700',
    fontSize: 16,
  },
  chooserRow: {
    marginTop: 16,
    flexDirection: 'row',
    gap: 12,
    alignSelf: 'stretch',
  },
  sourceCard: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 12,
    minHeight: 120,
    padding: 16,
    borderRadius: RADII.lg,
  },
  sourceDisc: {
    width: 48,
    height: 48,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chooserLabel: {
    fontFamily: 'Geist Sans 700',
    fontSize: 16,
  },
  addMoreRow: {
    marginTop: 12,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
  },
  addMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
  },
  addMoreLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
  },
  blockedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 16,
    marginBottom: 12,
    borderRadius: RADII.lg,
  },
  blockedBannerIcon: {
    paddingTop: 1,
  },
  blockedBannerHeadline: {
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
    lineHeight: 18,
  },
  blockedBannerDetail: {
    marginTop: 2,
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
    lineHeight: 16,
  },
});
