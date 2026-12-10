"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Music, Plus, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { trapTab } from "@/lib/focus-trap";
import { entityLimit, canAddEntity } from "@showbook/shared";
import { VenueSearchModal } from "@/components/VenueSearchModal";
import { RegionSearchModal } from "@/components/RegionSearchModal";
import { FollowArtistSearch } from "@/components/discover/FollowArtistSearch";
import { FollowList, type FollowListItem } from "./FollowList";
import { computeAnnouncementGroupKeys } from "./grouping";
import type { Announcement } from "./types";

type Region = { id: string; cityName: string; radiusMiles: number };

function limitHint(kind: "venues" | "artists" | "regions", count: number) {
  return canAddEntity(kind, count)
    ? `${count} / ${entityLimit(kind)} ${kind}`
    : `Maximum ${entityLimit(kind)} ${kind}`;
}

/**
 * The "Following" panel: everything the Discover feed is built from, and the
 * controls to change it. Opened from the Discover header; a right-hand drawer
 * on desktop, a bottom sheet on narrow screens. Replaces the per-tab left
 * rail (follow / unfollow venues, artists and regions, with counts against
 * the per-user limits).
 */
export function FollowingPanel({
  open,
  onClose,
  followedVenues,
  followedArtists,
  activeRegions,
  totalRegionCount,
  venueItems,
  artistItems,
  regionItems,
  pendingVenueIds,
  pendingPerformerIds,
  pendingRegionIds,
  onImportSpotify,
  onFollowChanged,
}: {
  open: boolean;
  onClose: () => void;
  followedVenues: { id: string; name: string; city: string }[];
  followedArtists: { id: string; name: string }[];
  activeRegions: Region[];
  /** Includes inactive regions — they count against the limit too. */
  totalRegionCount: number;
  venueItems: Announcement[] | undefined;
  artistItems: Announcement[] | undefined;
  regionItems: Announcement[] | undefined;
  pendingVenueIds: Set<string>;
  pendingPerformerIds: Set<string>;
  pendingRegionIds: Set<string>;
  onImportSpotify: () => void;
  /** A follow landed — the page re-polls ingest status. */
  onFollowChanged: () => void;
}) {
  const utils = trpc.useUtils();
  const [venueModalOpen, setVenueModalOpen] = useState(false);
  const [regionModalOpen, setRegionModalOpen] = useState(false);
  // The item the user just followed, highlighted in its list.
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const modalOpen = venueModalOpen || regionModalOpen;

  // Focus moves into the panel on open and back to whatever opened it
  // (the header's Following button) on close.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => opener?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // The search modals sit on top of the panel; Escape and Tab belong
      // to them while they are open.
      if (modalOpen) return;
      if (e.key === "Escape") onClose();
      else if (panelRef.current) trapTab(e, panelRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, modalOpen, onClose]);

  useEffect(() => {
    if (!open) setHighlightedId(null);
  }, [open]);

  const unfollowVenue = trpc.venues.unfollow.useMutation({
    meta: { successToast: "Unfollowed venue" },
    onSuccess: () => {
      utils.venues.followed.invalidate();
      utils.discover.followedFeed.invalidate();
      // Near-you excludes followed venues, so an unfollow can add rows there.
      utils.discover.nearbyFeed.invalidate();
    },
  });
  const unfollowArtist = trpc.performers.unfollow.useMutation({
    meta: { successToast: "Unfollowed artist" },
    onSuccess: () => {
      utils.performers.followed.invalidate();
      utils.discover.followedArtistsFeed.invalidate();
    },
  });
  const removeRegion = trpc.preferences.removeRegion.useMutation({
    meta: { successToast: "Unfollowed region" },
    onSuccess: () => {
      utils.preferences.get.invalidate();
      utils.discover.nearbyFeed.invalidate();
    },
  });

  const venueList = useMemo<FollowListItem[]>(() => {
    const counts = new Map<string, number>();
    for (const item of venueItems ?? []) {
      counts.set(item.venue.id, (counts.get(item.venue.id) ?? 0) + 1);
    }
    return followedVenues
      .map((v) => ({ id: v.id, name: v.name, label: v.city, count: counts.get(v.id) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [followedVenues, venueItems]);

  const artistList = useMemo<FollowListItem[]>(() => {
    const counts = new Map<string, number>();
    for (const item of artistItems ?? []) {
      // A show counts for every followed artist on the bill, support included.
      for (const key of computeAnnouncementGroupKeys(item, followedArtists)) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return followedArtists
      .map((a) => ({ id: a.id, name: a.name, count: counts.get(a.id) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [followedArtists, artistItems]);

  const regionList = useMemo<FollowListItem[]>(() => {
    const counts = new Map<string, number>();
    for (const item of regionItems ?? []) {
      if (item.regionId) counts.set(item.regionId, (counts.get(item.regionId) ?? 0) + 1);
    }
    return activeRegions.map((r) => ({
      id: r.id,
      name: r.cityName,
      label: `${r.radiusMiles} mi radius`,
      count: counts.get(r.id) ?? 0,
    }));
  }, [activeRegions, regionItems]);

  if (!open) return null;

  const venueCount = followedVenues.length;
  const artistCount = followedArtists.length;

  return (
    <>
      <div className="discover-panel-overlay" onClick={onClose} />
      <div
        ref={panelRef}
        className="discover-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="discover-panel-title"
        data-testid="discover-following-panel"
      >
        <div className="discover-panel__header">
          <div>
            <h2 id="discover-panel-title" className="discover-panel__title">
              Following
            </h2>
            <div className="discover-panel__subtitle">
              Discover lists upcoming shows from everything here.
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="discover-panel__close"
            onClick={onClose}
            aria-label="Close Following"
          >
            <X size={16} />
          </button>
        </div>

        <div className="discover-panel__body">
          <FollowList
            title="Venues"
            testId="following-venues"
            limitHint={limitHint("venues", venueCount)}
            addControl={
              <button
                type="button"
                className="discover-rail__follow-link"
                onClick={() => setVenueModalOpen(true)}
                disabled={!canAddEntity("venues", venueCount)}
              >
                <Plus size={11} />
                Follow another venue
              </button>
            }
            items={venueList}
            emptyText="Follow a venue to see everything it announces."
            highlightedId={highlightedId}
            pendingIds={pendingVenueIds}
            unfollowLabel="Unfollow"
            onUnfollow={(venueId) => unfollowVenue.mutate({ venueId })}
          />

          <FollowList
            title="Artists"
            testId="following-artists"
            limitHint={limitHint("artists", artistCount)}
            addControl={
              <div className="discover-rail__follow-row">
                <FollowArtistSearch
                  variant="rail"
                  atCap={!canAddEntity("artists", artistCount)}
                  capHint={limitHint("artists", artistCount)}
                  onFollowed={(performerId) => {
                    setHighlightedId(performerId);
                    onFollowChanged();
                  }}
                />
                <button
                  type="button"
                  className="discover-rail__follow-link"
                  onClick={onImportSpotify}
                >
                  <Music size={11} />
                  Import from Spotify
                </button>
              </div>
            }
            items={artistList}
            emptyText="Follow an artist to see their tour dates, wherever they play."
            highlightedId={highlightedId}
            pendingIds={pendingPerformerIds}
            unfollowLabel="Unfollow"
            onUnfollow={(performerId) => unfollowArtist.mutate({ performerId })}
          />

          <FollowList
            title="Regions"
            testId="following-regions"
            limitHint={limitHint("regions", totalRegionCount)}
            addControl={
              <button
                type="button"
                className="discover-rail__follow-link"
                onClick={() => setRegionModalOpen(true)}
                disabled={!canAddEntity("regions", totalRegionCount)}
              >
                <Plus size={11} />
                Follow another region
              </button>
            }
            items={regionList}
            emptyText="Follow a region to see shows at every venue near you. Regions also power your daily email digest."
            highlightedId={highlightedId}
            pendingIds={pendingRegionIds}
            unfollowLabel="Unfollow region"
            onUnfollow={(regionId) => removeRegion.mutate({ regionId })}
          />
        </div>
      </div>

      {venueModalOpen && (
        <VenueSearchModal
          onClose={() => setVenueModalOpen(false)}
          onFollowed={(venueId) => {
            setVenueModalOpen(false);
            setHighlightedId(venueId);
            utils.venues.followed.invalidate();
            utils.discover.followedFeed.invalidate();
            utils.discover.nearbyFeed.invalidate();
            onFollowChanged();
          }}
        />
      )}
      {regionModalOpen && (
        <RegionSearchModal
          onClose={() => setRegionModalOpen(false)}
          onAdded={(regionId) => {
            setRegionModalOpen(false);
            setHighlightedId(regionId);
            utils.preferences.get.invalidate();
            utils.discover.nearbyFeed.invalidate();
            onFollowChanged();
          }}
        />
      )}
    </>
  );
}
