"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { Button } from "@/components/design-system/Button";
import "./follow-artist-search.css";

interface FollowArtistSearchProps {
  /** Initial expanded state. Empty-state CTAs default to expanded. */
  defaultOpen?: boolean;
  /** Render the collapsed trigger as a soft button (Following panel) or an
   *  ink button (empty state). */
  variant?: "rail" | "cta";
  onFollowed?: (performerId: string) => void;
  /** When true the user is at the followed-artist cap: the trigger is
   *  disabled and `capHint` is shown, mirroring the region rail. */
  atCap?: boolean;
  capHint?: string;
}

export function FollowArtistSearch({
  defaultOpen = false,
  variant = "rail",
  onFollowed,
  atCap = false,
  capHint,
}: FollowArtistSearchProps) {
  const [open, setOpen] = useState(defaultOpen && !atCap);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const debounced = useDebouncedValue(query.length >= 2 ? query : "", 350);

  const results = trpc.discover.searchArtists.useQuery(
    { keyword: debounced },
    { enabled: debounced.length >= 2 },
  );

  const followAttraction = trpc.performers.followAttraction.useMutation({
    onSuccess: (data) => {
      utils.discover.followedArtistsFeed.invalidate();
      utils.performers.followed.invalidate();
      utils.performers.list.invalidate();
      utils.discover.ingestStatus.invalidate();
      setOpen(false);
      setQuery("");
      onFollowed?.(data.performerId);
    },
  });

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!open) {
    if (variant === "cta") {
      return (
        <Button
          variant="ink"
          icon={<Plus aria-hidden="true" />}
          onClick={() => setOpen(true)}
          disabled={atCap}
          title={atCap ? capHint : undefined}
        >
          Follow an Artist
        </Button>
      );
    }
    return (
      <>
        <Button
          variant="soft"
          className="discover-rail__follow-link"
          icon={<Plus aria-hidden="true" />}
          onClick={() => setOpen(true)}
          disabled={atCap}
          title={atCap ? capHint : undefined}
        >
          Follow another artist
        </Button>
        {atCap && capHint && (
          <div className="discover-rail__follow-hint">{capHint}</div>
        )}
      </>
    );
  }

  const searching = debounced.length >= 2;

  return (
    <div className={`fas fas--${variant}`}>
      <div className="fas__field">
        <Search className="fas__icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              // Close the search, not the panel around it.
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              setOpen(false);
              setQuery("");
            }
          }}
          placeholder="Search artists..."
          aria-label="Search artists to follow"
          className="fas__input"
        />
        <button
          type="button"
          className="fas__cancel"
          aria-label="Cancel artist search"
          onClick={() => {
            setOpen(false);
            setQuery("");
          }}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {searching && (
        <div className="fas__results" aria-live="polite">
          {results.isLoading && <div className="fas__note">Searching...</div>}
          {results.data?.map((a) => (
            <button
              key={a.id}
              type="button"
              className="fas__result"
              onClick={() =>
                followAttraction.mutate({
                  tmAttractionId: a.id,
                  name: a.name,
                  imageUrl: a.imageUrl ?? undefined,
                  musicbrainzId: a.mbid ?? undefined,
                })
              }
              disabled={followAttraction.isPending}
            >
              <span className="fas__result-name">{a.name}</span>
              <span className="fas__result-action">Follow</span>
            </button>
          ))}
          {!results.isLoading && (results.data?.length ?? 0) === 0 && (
            <div className="fas__note">No artists found</div>
          )}
        </div>
      )}
    </div>
  );
}
