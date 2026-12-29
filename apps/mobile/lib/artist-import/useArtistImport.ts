/**
 * Follow artists from a music service: list, pick, import. Spotify gives the
 * artists the user follows there; Apple gives apps no such list, so for Apple
 * Music it is the artists in their library. The screen owns connecting.
 *
 * Mirror of `apps/web/components/preferences/use{Spotify,AppleMusic}Import.ts`.
 *
 * Phases:
 *   idle      — nothing started, or after a `reset`
 *   loading   — the list is being fetched
 *   picking   — list resolved, user is checking artists
 *   importing — import in flight
 *   done      — import succeeded; importedCount is set
 */

import { useCallback, useMemo, useState } from 'react';
import { featureErrorText, type MusicService } from '../account-access';
import { trpc } from '../trpc';

export interface ImportableArtist {
  id: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
  tmMatch: {
    tmAttractionId: string;
    name: string;
    imageUrl: string | null;
    musicbrainzId: string | null;
  } | null;
  alreadyFollowed: boolean;
}

export type ArtistImportPhase = 'idle' | 'loading' | 'picking' | 'importing' | 'done';

export interface UseArtistImportOptions {
  onImported?: (result: { count: number; performerIds: string[] }) => void;
}

function importErrorText(err: unknown, service: MusicService): string {
  const message = err instanceof Error ? err.message : '';
  if (message.includes('apple_music_not_connected')) {
    return 'Your Apple Music connection has expired. Connect it again.';
  }
  if (message.includes('apple_music_unavailable')) {
    return "Apple Music isn't answering right now. Try again in a moment.";
  }
  if (message.includes('apple_music_retry')) return 'Try again in a moment.';
  if (message.includes('subscription_required')) {
    return 'Apple Music needs an active subscription.';
  }
  return featureErrorText(err, service);
}

export function useArtistImport(service: MusicService, opts: UseArtistImportOptions = {}) {
  const utils = trpc.useUtils();
  const [error, setError] = useState<string | null>(null);
  const [artists, setArtists] = useState<ImportableArtist[] | null>(null);
  const [meta, setMeta] = useState<{
    total: number;
    resolved: number;
    truncated: boolean;
  } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importedCount, setImportedCount] = useState<number | null>(null);

  const onListed = (
    listed: ImportableArtist[],
    data: { totalCount: number; resolvedCount: number; truncated: boolean },
  ): void => {
    setArtists(listed);
    setMeta({
      total: data.totalCount,
      resolved: data.resolvedCount,
      truncated: data.truncated,
    });
    // Someone chose the artists they follow on Spotify, so those start
    // ticked. A library holds far more than they'd want, so it starts empty.
    setSelected(
      new Set(
        service === 'spotify'
          ? listed.filter((a) => a.tmMatch && !a.alreadyFollowed).map((a) => a.id)
          : [],
      ),
    );
    setError(null);
  };
  const onImported = (data: { imported: { performerId: string }[] }): void => {
    setImportedCount(data.imported.length);
    setArtists(null);
    setSelected(new Set());
    // The same cache slots the web hooks touch, so the new performers show up
    // in Artists and Discover.
    void utils.performers.followed.invalidate();
    void utils.performers.list.invalidate();
    void utils.performers.count.invalidate();
    void utils.discover.followedFeed.invalidate();
    void utils.discover.followedArtistsFeed.invalidate();
    void utils.discover.ingestStatus.invalidate();
    opts.onImported?.({
      count: data.imported.length,
      performerIds: data.imported.map((i) => i.performerId),
    });
  };
  const onError = (err: unknown): void => {
    setError(importErrorText(err, service));
    // The server drops an Apple connection that no longer works.
    if (service === 'appleMusic') void utils.appleMusic.connectionStatus.invalidate();
  };

  const spotifyList = trpc.spotifyImport.listFollowed.useMutation({
    onSuccess: (data) =>
      onListed(
        data.artists.map(({ spotifyId, ...rest }) => ({ id: spotifyId, ...rest })),
        data,
      ),
    onError,
  });
  const appleList = trpc.appleMusic.listArtists.useMutation({
    onSuccess: (data) =>
      onListed(
        data.artists.map(({ externalId, ...rest }) => ({ id: externalId, ...rest })),
        data,
      ),
    onError,
  });
  const spotifyImport = trpc.spotifyImport.importSelected.useMutation({
    onSuccess: onImported,
    onError,
  });
  const appleImport = trpc.appleMusic.importArtists.useMutation({
    onSuccess: onImported,
    onError,
  });

  const loadArtists = useCallback(() => {
    setError(null);
    setImportedCount(null);
    if (service === 'spotify') spotifyList.mutate({});
    else appleList.mutate();
  }, [appleList, service, spotifyList]);

  const toggle = useCallback((id: string, importable: boolean) => {
    if (!importable) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    if (!artists) return;
    const importable = artists.filter((a) => a.tmMatch && !a.alreadyFollowed);
    setSelected((prev) =>
      prev.size === importable.length
        ? new Set()
        : new Set(importable.map((a) => a.id)),
    );
  }, [artists]);

  const selectAll = useCallback(() => {
    if (!artists) return;
    const importable = artists.filter((a) => a.tmMatch && !a.alreadyFollowed);
    setSelected(new Set(importable.map((a) => a.id)));
  }, [artists]);

  const deselectAll = useCallback(() => {
    setSelected(new Set());
  }, []);

  const submitImport = useCallback(() => {
    if (!artists) return;
    const byId = new Map(artists.map((a) => [a.id, a]));
    const payload = Array.from(selected)
      .map((id) => byId.get(id))
      .filter((a): a is ImportableArtist => Boolean(a?.tmMatch))
      .map((a) => ({
        tmAttractionId: a.tmMatch!.tmAttractionId,
        name: a.tmMatch!.name,
        imageUrl: a.tmMatch!.imageUrl ?? undefined,
        musicbrainzId: a.tmMatch!.musicbrainzId ?? undefined,
        spotifyArtistId: a.id,
      }));
    if (payload.length === 0) return;
    if (service === 'spotify') {
      spotifyImport.mutate({ artists: payload });
    } else if (payload.length > 500) {
      setError('Pick up to 500 artists at a time.');
    } else {
      setError(null);
      appleImport.mutate({
        artists: payload.map(({ spotifyArtistId: _id, ...artist }) => artist),
      });
    }
  }, [appleImport, artists, selected, service, spotifyImport]);

  const reset = useCallback(() => {
    setArtists(null);
    setSelected(new Set());
    setMeta(null);
    setError(null);
    setImportedCount(null);
  }, []);

  // Counts for the footer chrome. `importable` excludes
  // already-followed + no-tm-match rows so the "X of Y" reads correctly.
  const counts = useMemo(() => {
    if (!artists) return { selected: 0, importable: 0, matched: 0, total: 0 };
    let importable = 0;
    let matched = 0;
    for (const a of artists) {
      if (a.tmMatch) matched += 1;
      if (a.tmMatch && !a.alreadyFollowed) importable += 1;
    }
    return {
      selected: selected.size,
      importable,
      matched,
      total: artists.length,
    };
  }, [artists, selected]);

  let phase: ArtistImportPhase = 'idle';
  if (spotifyImport.isPending || appleImport.isPending) phase = 'importing';
  else if (importedCount !== null && !artists) phase = 'done';
  else if (artists) phase = 'picking';
  else if (spotifyList.isPending || appleList.isPending) phase = 'loading';

  return {
    service,
    phase,
    artists,
    meta,
    selected,
    counts,
    error,
    importedCount,
    loadArtists,
    toggle,
    toggleAll,
    selectAll,
    deselectAll,
    submitImport,
    reset,
  };
}

export type ArtistImportFlow = ReturnType<typeof useArtistImport>;
