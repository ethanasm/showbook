"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { usePlaceSearch } from "@/lib/usePlaceSearch";
import { getDailyLimit } from "@/lib/daily-limit";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { Modal } from "@/components/design-system/Modal";
import "./settings.css";

interface VenueFollowModalProps {
  onClose: () => void;
  onFollowed: () => void;
}

export function VenueFollowModal({ onClose, onFollowed }: VenueFollowModalProps) {
  const [query, setQuery] = useState("");
  const searchResults = trpc.venues.search.useQuery({ query }, { enabled: query.length >= 2 });
  // Debounced, with one Places session token per typing session.
  const placesSearch = usePlaceSearch(query, { types: "venue" });
  const followMutation = trpc.venues.follow.useMutation({
    meta: { successToast: "Following venue" },
    onSuccess: () => { setQuery(""); onFollowed(); },
  });
  const createAndFollow = trpc.venues.createFromPlace.useMutation({
    // A daily-limit refusal shows inline below, not as a toast.
    meta: { dailyLimitToast: false },
    onSuccess: (venue) => { followMutation.mutate({ venueId: venue.id }); },
  });

  const localVenues = searchResults.data ?? [];
  const places = placesSearch.results;
  const dailyLimit = placesSearch.dailyLimit ?? getDailyLimit(createAndFollow.error);
  const localIds = new Set(localVenues.map((v) => v.googlePlaceId).filter(Boolean));
  const filteredPlaces = places.filter((p) => !localIds.has(p.placeId));
  const isPending = followMutation.isPending || createAndFollow.isPending;
  const searching = searchResults.isLoading || placesSearch.isSearching;
  const placesFailed = placesSearch.isSearchError && !dailyLimit;

  return (
    <Modal title="Follow a venue" onClose={onClose}>
      <div className="set-modal">
        <label className="set-search">
          <Search size={20} aria-hidden="true" />
          <input
            className="set-search__input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search venues..."
            aria-label="Search venues"
            autoFocus
          />
        </label>
        <p className="sr-only" role="status">
          {query.length >= 2 && !searching
            ? `${localVenues.length + filteredPlaces.length} ${
                localVenues.length + filteredPlaces.length === 1 ? "venue" : "venues"
              } found`
            : ""}
        </p>
        <div className="set-results">
          {query.length < 2 && <p className="set-hint">Type at least 2 characters</p>}
          {searching && <p className="set-hint">Searching...</p>}
          {dailyLimit && query.length >= 2 && (
            <DailyLimitNotice
              compact
              limit={dailyLimit}
              hint="Venues already in Showbook still appear here."
            />
          )}
          {placesFailed && query.length >= 2 && (
            <p className="set-error">
              Google Places search is unavailable. Showing local matches only.
            </p>
          )}
          {(followMutation.isError || (createAndFollow.isError && !dailyLimit)) && (
            <p className="set-error" role="alert">Failed to follow venue</p>
          )}
          {localVenues.map((v) => (
            <button
              key={v.id}
              type="button"
              className="set-result"
              disabled={isPending}
              onClick={() => followMutation.mutate({ venueId: v.id })}
            >
              <span className="set-item__name">{v.name}</span>
              <span className="set-item__meta">
                {v.city}
                {v.stateRegion ? `, ${v.stateRegion}` : ""}
              </span>
            </button>
          ))}
          {filteredPlaces.length > 0 && localVenues.length > 0 && (
            <p className="set-group-label">Google Places</p>
          )}
          {filteredPlaces.map((p) => (
            <button
              key={p.placeId}
              type="button"
              className="set-result"
              disabled={isPending}
              onClick={() =>
                createAndFollow.mutate({
                  placeId: p.placeId,
                  name: p.displayName,
                  sessionToken: placesSearch.endSession(),
                })
              }
            >
              <span className="set-item__name">{p.displayName}</span>
              <span className="set-item__meta">{p.formattedAddress}</span>
            </button>
          ))}
          {query.length >= 2 &&
            !searching &&
            localVenues.length === 0 &&
            filteredPlaces.length === 0 &&
            !placesSearch.isSearchError &&
            !dailyLimit && <p className="set-hint">No venues found</p>}
        </div>
      </div>
    </Modal>
  );
}
