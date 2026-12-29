"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { useAppleMusicConnection } from "@/components/music/useAppleMusicConnection";
import type { ArtistImportFlow, ListedArtist } from "./artist-import";
import type { UseSpotifyImportOptions } from "./useSpotifyImport";

function errorText(message: string): string {
  if (message.includes("_not_connected")) {
    return "Your Apple Music connection has expired. Connect it again.";
  }
  if (message.includes("apple_music_unavailable")) {
    return "Apple Music isn't answering right now. Try again in a moment.";
  }
  if (message.includes("apple_music_retry")) return "Try again in a moment.";
  if (message.includes("subscription_required")) {
    return "Apple Music needs an active subscription.";
  }
  return message;
}

/**
 * Follow the artists in the user's Apple Music library. The same steps as
 * `useSpotifyImport`; Apple gives apps no list of followed artists.
 */
export function useAppleMusicImport(
  opts: UseSpotifyImportOptions = {},
): ArtistImportFlow {
  const utils = trpc.useUtils();
  const router = useRouter();
  const connection = useAppleMusicConnection();
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importedCount, setImportedCount] = useState<number | null>(null);

  const list = trpc.appleMusic.listArtists.useMutation({
    meta: { errorToast: false },
    // Nothing is ticked to start with: a library holds far more artists than
    // the ones someone would choose to follow.
    onSuccess: () => setSelected(new Set()),
    onError: (err) => {
      setError(errorText(err.message));
      void utils.appleMusic.connectionStatus.invalidate();
    },
  });
  const importArtists = trpc.appleMusic.importArtists.useMutation({
    meta: { errorToast: false },
    onSuccess: (data) => {
      setImportedCount(data.imported.length);
      list.reset();
      void utils.performers.invalidate();
      void utils.discover.invalidate();
      void utils.appleMusic.artistsToFollow.invalidate();
      opts.onImported?.({
        count: data.imported.length,
        performerIds: data.imported.map((i) => i.performerId),
      });
      router.push("/discover?tab=artists");
    },
    onError: (err) => setError(errorText(err.message)),
  });

  const artists: ListedArtist[] | null =
    list.data?.artists.map(({ externalId, ...rest }) => ({ id: externalId, ...rest })) ??
    null;

  const loadArtists = useCallback(() => {
    setError(null);
    setImportedCount(null);
    list.mutate();
  }, [list]);

  return {
    service: "appleMusic",
    phase: importArtists.isPending
      ? "importing"
      : list.isPending
        ? "loading"
        : artists
          ? "picking"
          : importedCount !== null
            ? "done"
            : "idle",
    artists,
    meta: list.data
      ? {
          total: list.data.totalCount,
          resolved: list.data.resolvedCount,
          truncated: list.data.truncated,
        }
      : null,
    selected,
    error: error ?? connection.error,
    importedCount,
    isImporting: importArtists.isPending,
    startConnect: () => {
      setError(null);
      setImportedCount(null);
      connection.connectThen(loadArtists);
    },
    loadArtists,
    toggle: (id, importable) => {
      if (!importable) return;
      setSelected((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
    submitImport: () => {
      const picked = (artists ?? []).flatMap((a) =>
        a.tmMatch && selected.has(a.id) ? [a.tmMatch] : [],
      );
      if (picked.length === 0) return;
      if (picked.length > 500) {
        setError("Pick up to 500 artists at a time.");
        return;
      }
      setError(null);
      importArtists.mutate({
        artists: picked.map((match) => ({
          tmAttractionId: match.tmAttractionId,
          name: match.name,
          imageUrl: match.imageUrl ?? undefined,
          musicbrainzId: match.musicbrainzId ?? undefined,
        })),
      });
    },
    reset: () => {
      list.reset();
      setSelected(new Set());
      setError(null);
      setImportedCount(null);
    },
  };
}
