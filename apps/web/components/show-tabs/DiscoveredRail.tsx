"use client";

import { useCallback, useState } from "react";
import { trpc } from "@/lib/trpc";
import { MUSIC_SERVICE_NAME, type MusicService } from "@/lib/account-access";
import { useAccountAccess } from "@/lib/useAccountAccess";
import { SectionFrame } from "./SectionFrame";
import "./show-tabs.css";

interface RailTrack {
  songId: string;
  title: string;
  artistName: string;
  year: number | null;
  saved: boolean;
}

/**
 * "Songs you discovered live" on the Setlist tab of a past show: the songs
 * missing from the user's library, each with a save button. One rail per
 * connected music service; nothing for a service that isn't connected (the
 * Overview tab's ring carries the connect prompt) or has none of the songs.
 */
export function DiscoveredRails({ showId }: { showId: string }) {
  const access = useAccountAccess();
  const spotify = trpc.spotify.connectionStatus.useQuery(undefined, {
    enabled: access.spotify,
    staleTime: 60_000,
  });
  const apple = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    enabled: access.appleMusic,
    staleTime: 60_000,
  });
  const onSpotify = access.spotify && spotify.data?.connected === true;
  const onApple = access.appleMusic && apple.data?.connected === true;
  const named = onSpotify && onApple;
  return (
    <>
      {onSpotify && <SpotifyRail showId={showId} named={named} />}
      {onApple && <AppleMusicRail showId={showId} named={named} />}
    </>
  );
}

function SpotifyRail({ showId, named }: { showId: string; named: boolean }) {
  const utils = trpc.useUtils();
  const query = trpc.setlistIntel.discoveredLive.useQuery({ showId }, { staleTime: 60_000 });
  const save = trpc.setlistIntel.saveDiscoveredSong.useMutation({
    onSuccess: () => {
      void utils.setlistIntel.discoveredLive.invalidate({ showId });
    },
  });
  if (!query.data?.connected || query.data.noData) return null;
  return (
    <DiscoveredRail
      service="spotify"
      named={named}
      tracks={query.data.tracks}
      save={(songId) => save.mutateAsync({ songId })}
      savingId={save.isPending ? save.variables.songId : null}
    />
  );
}

function AppleMusicRail({ showId, named }: { showId: string; named: boolean }) {
  const utils = trpc.useUtils();
  const query = trpc.appleMusic.setlistInLibrary.useQuery(
    { showId },
    { staleTime: 60_000, retry: false },
  );
  const save = trpc.appleMusic.saveSong.useMutation({
    onSuccess: () => void utils.appleMusic.setlistInLibrary.invalidate({ showId }),
  });
  if (!query.data) return null;
  return (
    <DiscoveredRail
      service="appleMusic"
      named={named}
      tracks={query.data.tracks}
      save={(songId) => save.mutateAsync({ songId })}
      savingId={save.isPending ? save.variables.songId : null}
    />
  );
}

function DiscoveredRail({
  service,
  named,
  tracks,
  save,
  savingId,
}: {
  service: MusicService;
  named: boolean;
  tracks: readonly RailTrack[];
  save: (songId: string) => Promise<unknown>;
  savingId: string | null;
}) {
  const name = MUSIC_SERVICE_NAME[service];
  const heading = named ? `Songs you discovered live · ${name}` : "Songs you discovered live";
  const [optimisticallySaved, setOptimisticallySaved] = useState<Set<string>>(
    () => new Set(),
  );
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});

  const handleSave = useCallback(
    async (songId: string) => {
      setErrorMap((prev) => {
        const next = { ...prev };
        delete next[songId];
        return next;
      });
      setOptimisticallySaved((prev) => new Set(prev).add(songId));
      try {
        await save(songId);
      } catch (err) {
        setOptimisticallySaved((prev) => {
          const next = new Set(prev);
          next.delete(songId);
          return next;
        });
        const msg = err instanceof Error ? err.message : "Failed";
        setErrorMap((prev) => ({ ...prev, [songId]: msg }));
      }
    },
    [save],
  );

  if (tracks.length === 0) return null;

  const unsaved = tracks.filter(
    (t) => !t.saved && !optimisticallySaved.has(t.songId),
  );
  const saved = tracks.filter(
    (t) => t.saved || optimisticallySaved.has(t.songId),
  );

  // Spotify's policy bars counting how much of a show the user had saved, so
  // its rail only lists the songs still to save.
  const showCounts = service !== "spotify";
  if (unsaved.length === 0) {
    if (!showCounts) return null;
    return (
      <SectionFrame title={heading}>
        <div className="discovered-rail__empty" data-testid="discovered-rail-empty">
          You walked in knowing every track we could match on {name}.
          {saved.length > 0 && (
            <span className="discovered-rail__empty-sub">
              {" "}({saved.length} song{saved.length === 1 ? "" : "s"} already saved)
            </span>
          )}
        </div>
      </SectionFrame>
    );
  }

  return (
    <SectionFrame title={heading}>
    <div className="discovered-rail" data-testid="discovered-rail">
      {unsaved.map((track) => {
        const isSaving = savingId === track.songId;
        const errorMsg = errorMap[track.songId];
        return (
          <div
            key={track.songId}
            className="discovered-row"
            data-testid="discovered-row"
          >
            <span
              className="discovered-row__preview"
              aria-hidden="true"
              title="Inline preview ships in Phase 9"
            />
            <div className="discovered-row__title-block">
              <div className="discovered-row__title">{track.title}</div>
              <div className="discovered-row__meta">
                {track.artistName}
                {track.year ? ` · ${track.year}` : ""}
              </div>
              {errorMsg && (
                <div
                  className="discovered-row__error"
                  data-testid={`discovered-row-error-${track.songId}`}
                >
                  Couldn&rsquo;t save — try again
                </div>
              )}
            </div>
            <button
              type="button"
              className="discovered-row__save"
              onClick={() => void handleSave(track.songId)}
              disabled={isSaving}
              data-testid={`discovered-row-save-${track.songId}`}
              aria-label={`Save ${track.title} to your ${name} library`}
            >
              {isSaving ? "Saving…" : "+ save"}
            </button>
          </div>
        );
      })}
      {showCounts && saved.length > 0 && (
        <div
          className="discovered-rail__footer"
          data-testid="discovered-rail-saved-summary"
        >
          {saved.length} song{saved.length === 1 ? "" : "s"} already in your library
        </div>
      )}
    </div>
    </SectionFrame>
  );
}
