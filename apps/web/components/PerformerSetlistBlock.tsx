"use client";

import {
  flattenSetlistTitles,
  setlistTotalSongs,
  singleMainSet,
  type PerformerSetlist,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import "@/components/add/add.css";

interface PerformerSetlistBlockProps {
  performerName: string;
  setlist: PerformerSetlist | null;
  loading: boolean;
  fetchingFor: Record<string, boolean>;
  onFetch: () => Promise<void>;
  /**
   * Called when the user types in the textarea. Receives a single-main-set
   * setlist built from the textarea lines. Encore + per-song notes are
   * preserved when the data came from setlist.fm but cannot be edited from
   * this block — that lives on the show detail page.
   */
  onChange: (next: PerformerSetlist) => void;
}

export function PerformerSetlistBlock({
  performerName,
  setlist,
  loading,
  fetchingFor,
  onFetch,
  onChange,
}: PerformerSetlistBlockProps) {
  const isFetching = fetchingFor[performerName] ?? loading;
  const songCount = setlist ? setlistTotalSongs(setlist) : 0;
  const hasSongs = songCount > 0;
  const flatTitles = setlist ? flattenSetlistTitles(setlist) : [];

  const slug = performerName.replace(/\s+/g, "-").toLowerCase();

  return (
    <div data-testid={`setlist-block-${slug}`} className="add-setlist">
      <div className="add-setlist__head">
        <span className="add-setlist__name">{performerName}</span>
        <Button
          variant="soft"
          size="sm"
          data-testid={`search-setlist-${slug}`}
          onClick={onFetch}
          disabled={isFetching}
        >
          {isFetching ? "fetching..." : "Search setlist.fm"}
        </Button>
      </div>
      {hasSongs && setlist && (
        <>
          {setlist.sections.map((section, sIdx) => {
            const isEncore = section.kind === "encore";
            return (
              <div key={`${section.kind}-${sIdx}`} className="add-setlist__section">
                {isEncore && (
                  <span data-testid="setlist-block-encore-marker" className="add-setlist__encore">
                    Encore
                  </span>
                )}
                <div className="add-setlist__songs">
                  {section.songs.map((song, i) => (
                    <span
                      key={`${sIdx}-${i}`}
                      title={song.note}
                      className={`add-setlist__song${isEncore ? " add-setlist__song--encore" : ""}`}
                    >
                      {song.title}
                      {song.note && <span> · {song.note}</span>}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}
      {!hasSongs && !isFetching && (
        <div className="add-in add-in--area add-in--on-surface">
          <textarea
            aria-label={`Setlist for ${performerName}`}
            className="add-in__control"
            placeholder="Enter songs one per line..."
            value={flatTitles.join("\n")}
            onChange={(e) => {
              const lines = e.target.value
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean);
              onChange(singleMainSet(lines));
            }}
            rows={3}
          />
        </div>
      )}
    </div>
  );
}
