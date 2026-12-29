"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import { Button } from "@/components/design-system/Button";
import { ARTIST_SOURCE, type ArtistImportFlow } from "./artist-import";
import type { MusicService } from "@/lib/account-access";
import "./settings.css";

const LOADING_STAGES = [
  "Fetching your artists",
  "Matching with Ticketmaster",
  "Almost ready",
];

interface ArtistImportPickerProps {
  flow: ArtistImportFlow;
  /** Render a compact body (max-height shrinks). Defaults to false. */
  compact?: boolean;
}

export function ArtistImportPicker({
  flow,
  compact,
}: ArtistImportPickerProps) {
  const [query, setQuery] = useState("");
  const trimmedQuery = query.trim().toLowerCase();
  const filteredArtists = useMemo(() => {
    if (!flow.artists) return [];
    if (!trimmedQuery) return flow.artists;
    return flow.artists.filter((a) =>
      a.name.toLowerCase().includes(trimmedQuery),
    );
  }, [flow.artists, trimmedQuery]);

  if (flow.phase === "loading") {
    return <ArtistImportLoading service={flow.service} compact={compact} />;
  }

  if (!flow.artists) return null;

  const matchableIds = filteredArtists
    .filter((a) => a.tmMatch && !a.alreadyFollowed)
    .map((a) => a.id);
  const stats = {
    matchable: matchableIds.length,
    alreadyFollowed: filteredArtists.filter((a) => a.alreadyFollowed).length,
    noMatch: filteredArtists.filter((a) => !a.tmMatch).length,
  };

  const allMatchableSelected =
    matchableIds.length > 0 &&
    matchableIds.every((id) => flow.selected.has(id));
  const anySelected = matchableIds.some((id) => flow.selected.has(id));

  const handleSelectAll = () => {
    matchableIds.forEach((id) => {
      if (!flow.selected.has(id)) flow.toggle(id, true);
    });
  };

  const handleDeselectAll = () => {
    matchableIds.forEach((id) => {
      if (flow.selected.has(id)) flow.toggle(id, true);
    });
  };

  const importDisabled = flow.selected.size === 0 || flow.isImporting;

  return (
    <div className={`set-picker${compact ? " set-picker--compact" : ""}`}>
      <div className="set-picker__bar">
        <div className="set-search set-picker__search">
          <Search size={20} aria-hidden="true" />
          <input
            className="set-search__input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter artists..."
            aria-label="Filter artists"
          />
          {query && (
            <button
              type="button"
              className="set-link"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
            >
              Clear
            </button>
          )}
        </div>
        <div className="set-picker__stats">
          <span className="set-picker__stat">
            <strong>{stats.matchable}</strong> importable
          </span>
          <span className="set-picker__stat">
            {stats.alreadyFollowed} already followed
          </span>
          <span className="set-picker__stat">{stats.noMatch} no match</span>
          {flow.meta?.truncated ? (
            <span className="set-picker__stat">
              checked {flow.meta.resolved} of {flow.meta.total}
            </span>
          ) : null}
        </div>
        {matchableIds.length > 0 && (
          <div className="set-actions">
            {!allMatchableSelected && (
              <button
                type="button"
                className="set-link"
                onClick={handleSelectAll}
                aria-label="Select all artists"
              >
                Select all
              </button>
            )}
            {anySelected && (
              <button
                type="button"
                className="set-link"
                onClick={handleDeselectAll}
                aria-label="Deselect all artists"
              >
                Deselect all
              </button>
            )}
          </div>
        )}
      </div>

      <div className="set-picker__list">
        {filteredArtists.length === 0 && (
          <p className="set-hint">
            {trimmedQuery ? "No artists match your filter." : flow.meta?.truncated
                ? "Couldn't check your artists on Ticketmaster yet. Try again later."
                : "No artists."}
          </p>
        )}
        {filteredArtists.map((artist) => {
          const importable = Boolean(artist.tmMatch) && !artist.alreadyFollowed;
          const isSelected = flow.selected.has(artist.id);
          const checked = artist.alreadyFollowed || (isSelected && importable);
          const status = artist.alreadyFollowed
            ? "already followed"
            : artist.tmMatch
              ? null
              : "no events on Ticketmaster";

          return (
            <button
              key={artist.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={!importable}
              className="set-pick"
              onClick={() => flow.toggle(artist.id, importable)}
            >
              <span
                className={`set-pick__box${checked ? " set-pick__box--on" : ""}`}
                aria-hidden="true"
              >
                {checked && <Check size={14} strokeWidth={3} />}
              </span>
              {artist.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={artist.imageUrl}
                  alt=""
                  width={40}
                  height={40}
                  className="set-pick__img"
                />
              ) : (
                <span className="set-pick__img" aria-hidden="true" />
              )}
              <span className="set-pick__text">
                <span className="set-pick__name">{artist.name}</span>
                {status && <span className="set-pick__status">{status}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="set-picker__foot">
        <span>
          {flow.selected.size > 0 ? (
            <>
              <strong>{flow.selected.size}</strong> selected
            </>
          ) : (
            "None selected"
          )}
        </span>
        {flow.error && <span className="set-error">{flow.error}</span>}
        <Button
          variant="ink"
          size="sm"
          onClick={flow.submitImport}
          disabled={importDisabled}
        >
          {flow.isImporting
            ? "Importing…"
            : `Import ${flow.selected.size || ""} ${flow.selected.size === 1 ? "artist" : "artists"}`.replace(/\s+/g, " ").trim()}
        </Button>
      </div>
    </div>
  );
}

function ArtistImportLoading({
  service,
  compact,
}: {
  service: MusicService;
  compact?: boolean;
}) {
  const [stageIndex, setStageIndex] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setStageIndex((i) => Math.min(i + 1, LOADING_STAGES.length - 1));
    }, 1800);
    return () => window.clearInterval(id);
  }, []);

  const rowCount = compact ? 5 : 6;

  return (
    <div className={`set-picker${compact ? " set-picker--compact" : ""}`}>
      <div className="set-loadbar" aria-hidden="true" />
      <div
        role="status"
        aria-live="polite"
        aria-label={`Loading ${ARTIST_SOURCE[service]}`}
      >
        {Array.from({ length: rowCount }).map((_, i) => (
          <div key={i} className="set-skel">
            <span className="set-skel__block" style={{ width: 22, height: 22 }} />
            <span className="set-skel__block" style={{ width: 40, height: 40 }} />
            <span
              className="set-skel__block"
              style={{ height: 12, width: `${45 + ((i * 13) % 35)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="set-picker__caption">
        <span className="set-spinner" aria-hidden="true" />
        <span>{LOADING_STAGES[stageIndex]}…</span>
      </div>
    </div>
  );
}
