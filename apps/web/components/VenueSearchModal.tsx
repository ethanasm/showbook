"use client";

import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { usePlaceSearch } from "@/lib/usePlaceSearch";
import { getDailyLimit } from "@/lib/daily-limit";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { Modal } from "@/components/design-system/Modal";
import "@/components/catalog/catalog.css";
import "./VenueSearchModal.css";

interface VenueSearchModalProps {
  onClose: () => void;
  onFollowed: (venueId: string) => void;
}

/**
 * Follow a venue: searches your venues and Google Places. A full-height
 * sheet under 600 wide and a centred dialog above (the `Modal` primitive).
 */
export function VenueSearchModal({ onClose, onFollowed }: VenueSearchModalProps) {
  const [query, setQuery] = useState("");

  const searchResults = trpc.venues.search.useQuery(
    { query },
    { enabled: query.length >= 2 },
  );

  const placesSearch = usePlaceSearch(query, { types: "venue" });

  const followMutation = trpc.venues.follow.useMutation({
    meta: { successToast: "Following venue" },
    onSuccess: (_data, variables) => {
      onFollowed(variables.venueId);
      onClose();
    },
  });

  const createAndFollow = trpc.venues.createFromPlace.useMutation({
    // A daily-limit refusal shows inline below, not as a toast.
    meta: { dailyLimitToast: false },
    onSuccess: (venue) => {
      followMutation.mutate({ venueId: venue.id });
    },
  });
  // Venue search at its limit: your own venues still match and can be
  // followed, so the notice sits in the list instead of replacing it.
  const dailyLimit = placesSearch.dailyLimit ?? getDailyLimit(createAndFollow.error);

  const localVenues = searchResults.data ?? [];
  const localIds = new Set(localVenues.map((v) => v.googlePlaceId).filter(Boolean));
  const filteredPlaces = placesSearch.results.filter((p) => !localIds.has(p.placeId));
  const isPending = followMutation.isPending || createAndFollow.isPending;
  const resultCount = localVenues.length + filteredPlaces.length;

  return (
    <Modal title="Follow a venue" onClose={onClose}>
      <label className="cat-search vsm-search">
        <Search size={20} aria-hidden="true" />
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search venues..."
          aria-label="Search venues"
        />
      </label>

      {/* One short status line is announced, not the whole result list. */}
      <p className="cat-sr" role="status">
        {query.length >= 2 && !searchResults.isLoading && !placesSearch.isSearching
          ? resultCount === 0
            ? dailyLimit
              ? ""
              : "No venues found"
            : `${resultCount} ${resultCount === 1 ? "venue" : "venues"} found`
          : ""}
      </p>
      <div className="vsm-results">
        {query.length < 2 && (
          <p className="vsm-hint">Type at least 2 characters to search</p>
        )}
        {query.length >= 2 && searchResults.isLoading && (
          <p className="vsm-hint">Searching...</p>
        )}
        {localVenues.map((venue) => (
          <button
            key={venue.id}
            type="button"
            className="vsm-result"
            onClick={() => followMutation.mutate({ venueId: venue.id })}
            disabled={isPending}
          >
            <span className="vsm-result__body">
              <span className="vsm-result__name">{venue.name}</span>
              <span className="vsm-result__meta">
                {[venue.city, venue.stateRegion].filter(Boolean).join(", ")}
              </span>
            </span>
            <span className="vsm-result__action">
              <Plus size={16} aria-hidden="true" />
              Follow
            </span>
          </button>
        ))}
        {filteredPlaces.length > 0 && localVenues.length > 0 && (
          <p className="vsm-hint vsm-hint--group">From Google Places</p>
        )}
        {filteredPlaces.map((place) => (
          <button
            key={place.placeId}
            type="button"
            className="vsm-result"
            onClick={() =>
              createAndFollow.mutate({
                placeId: place.placeId,
                name: place.displayName,
                sessionToken: placesSearch.endSession(),
              })
            }
            disabled={isPending}
          >
            <span className="vsm-result__body">
              <span className="vsm-result__name">{place.displayName}</span>
              <span className="vsm-result__meta">{place.formattedAddress}</span>
            </span>
            <span className="vsm-result__action">
              <Plus size={16} aria-hidden="true" />
              Follow
            </span>
          </button>
        ))}
        {dailyLimit && query.length >= 2 && (
          <DailyLimitNotice
            compact
            limit={dailyLimit}
            hint="Venues already in Showbook still appear here."
          />
        )}
        {query.length >= 2 &&
          !dailyLimit &&
          !searchResults.isLoading &&
          !placesSearch.isSearching &&
          localVenues.length === 0 &&
          filteredPlaces.length === 0 && <p className="vsm-hint">No venues found</p>}
      </div>
    </Modal>
  );
}
