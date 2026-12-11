"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Modal } from "@/components/design-system/Modal";
import "./settings.css";

interface ArtistFollowModalProps {
  onClose: () => void;
  onFollowed: () => void;
}

/** Search Ticketmaster attractions and follow one. */
export function ArtistFollowModal({ onClose, onFollowed }: ArtistFollowModalProps) {
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const searchResults = trpc.discover.searchArtists.useQuery(
    { keyword: trimmed },
    { enabled: trimmed.length >= 2, retry: false },
  );
  const followMutation = trpc.performers.followAttraction.useMutation({
    onSuccess: () => { setQuery(""); onFollowed(); },
  });

  const results = searchResults.data ?? [];
  const isPending = followMutation.isPending;

  return (
    <Modal title="Follow an artist" onClose={onClose}>
      <div className="set-modal">
        <label className="set-search">
          <Search size={20} aria-hidden="true" />
          <input
            className="set-search__input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search artists..."
            aria-label="Search artists"
            autoFocus
          />
        </label>
        <p className="sr-only" role="status">
          {trimmed.length >= 2 && !searchResults.isLoading
            ? `${results.length} ${results.length === 1 ? "artist" : "artists"} found`
            : ""}
        </p>
        <div className="set-results">
          {trimmed.length < 2 && <p className="set-hint">Type at least 2 characters</p>}
          {searchResults.isLoading && <p className="set-hint">Searching...</p>}
          {followMutation.isError && <p className="set-error" role="alert">Failed to follow artist</p>}
          {results.map((a) => (
            <button
              key={a.id}
              type="button"
              className="set-result"
              disabled={isPending}
              onClick={() =>
                followMutation.mutate({
                  tmAttractionId: a.id,
                  name: a.name,
                  imageUrl: a.imageUrl ?? undefined,
                })
              }
            >
              <span className="set-item__name">{a.name}</span>
            </button>
          ))}
          {trimmed.length >= 2 && !searchResults.isLoading && results.length === 0 && (
            <p className="set-hint">No artists found</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
