"use client";

import { MUSIC_SERVICE_NAME, type MusicService } from "@/lib/account-access";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Music, Plus, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { trapTab } from "@/lib/focus-trap";
import { entityLimit, canAddEntity, regionsByAnnouncement } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { VenueSearchModal } from "@/components/VenueSearchModal";
import { RegionSearchModal } from "@/components/RegionSearchModal";
import { FollowArtistSearch } from "@/components/discover/FollowArtistSearch";
import { FollowList, type FollowListItem } from "./FollowList";
import { computeAnnouncementGroupKeys } from "./grouping";
import type { Announcement } from "./types";

type Region = {
  id: string;
  cityName: string;
  radiusMiles: number;
  latitude: number;
  longitude: number;
};
export type FollowingSection = "venues" | "artists" | "regions";
type Section = FollowingSection;

/**
 * How the panel presents, by width class:
 *   side   wide (1200 and up): a column beside the list, not modal
 *   float  expanded (900-1199): a 360 floating panel over the list
 *   sheet  compact and medium: the Modal primitive (full sheet under 600)
 */
export type FollowingPresentation = "side" | "float" | "sheet";

const SECTION_LABELS: Record<Section, string> = {
  venues: "Venues",
  artists: "Artists",
  regions: "Regions",
};

function limitHint(kind: Section, count: number) {
  return canAddEntity(kind, count)
    ? `${count} / ${entityLimit(kind)} ${kind}`
    : `Maximum ${entityLimit(kind)} ${kind}`;
}

/**
 * The "Following" panel: everything the Discover feed is built from, and
 * the controls to change it (follow / unfollow venues, artists and
 * regions, with counts against the per-user limits). A segmented control
 * switches between the three lists. Only the chosen list is rendered, so
 * the Tab traps never land on a control in a hidden one. The page owns the
 * chosen list, so an empty-state "Follow a region" can open on Regions.
 */
export function FollowingPanel({
  open,
  presentation,
  section,
  onSectionChange,
  onClose,
  followedVenues,
  followedArtists,
  activeRegions,
  pausedRegions,
  venueItems,
  artistItems,
  regionItems,
  pendingVenueIds,
  pendingPerformerIds,
  pendingRegionIds,
  importServices,
  onImport,
  onFollowChanged,
}: {
  open: boolean;
  presentation: FollowingPresentation;
  section: FollowingSection;
  onSectionChange: (section: FollowingSection) => void;
  onClose: () => void;
  followedVenues: { id: string; name: string; city: string }[];
  followedArtists: { id: string; name: string }[];
  activeRegions: Region[];
  /** Listed too, so they can be resumed or removed: they count against the
   *  limit. */
  pausedRegions: Region[];
  venueItems: Announcement[] | undefined;
  artistItems: Announcement[] | undefined;
  regionItems: Announcement[] | undefined;
  pendingVenueIds: Set<string>;
  pendingPerformerIds: Set<string>;
  pendingRegionIds: Set<string>;
  /** The music services the account can import artists from. */
  importServices: readonly MusicService[];
  /** Opens that service's import. The page closes the panel first, so the
   *  dialog owns focus. */
  onImport: (service: MusicService) => void;
  /** A follow landed — the page re-polls ingest status. */
  onFollowChanged: () => void;
}) {
  const utils = trpc.useUtils();
  const [venueModalOpen, setVenueModalOpen] = useState(false);
  const [regionModalOpen, setRegionModalOpen] = useState(false);
  // The item the user just followed, highlighted in its list.
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const modalOpen = venueModalOpen || regionModalOpen;

  useEffect(() => {
    if (!open) setHighlightedId(null);
  }, [open]);

  const unfollowVenue = trpc.venues.unfollow.useMutation({
    meta: { successToast: "Unfollowed venue" },
    onSuccess: () => {
      utils.venues.followed.invalidate();
      utils.discover.followedFeed.invalidate();
      // An unfollow can delete the venue's shows, which regions list too.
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

  // Only ever called for a paused region, so the toggle turns it on.
  const resumeRegion = trpc.preferences.toggleRegion.useMutation({
    meta: { successToast: "Region resumed" },
    onSuccess: () => {
      utils.discover.nearbyFeed.invalidate();
      onFollowChanged();
      // Awaited, so the button stays guarded until the row stops saying Paused.
      return utils.preferences.get.invalidate();
    },
  });

  const venueList = useMemo<FollowListItem[]>(() => {
    const counts = new Map<string, number>();
    for (const item of venueItems ?? []) {
      counts.set(item.venue.id, (counts.get(item.venue.id) ?? 0) + 1);
    }
    return followedVenues
      .map((v) => ({
        id: v.id,
        name: v.name,
        href: `/venues/${v.id}`,
        label: v.city,
        count: counts.get(v.id) ?? 0,
      }))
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
      .map((a) => ({
        id: a.id,
        name: a.name,
        href: `/artists/${a.id}`,
        count: counts.get(a.id) ?? 0,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [followedArtists, artistItems]);

  const regionList = useMemo<FollowListItem[]>(() => {
    const counts = new Map<string, number>();
    // A show counts for every region that holds it, like the Region filter.
    for (const ids of regionsByAnnouncement(regionItems, activeRegions).values()) {
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const row = (r: Region) => ({
      id: r.id,
      name: r.cityName,
      label: `${r.radiusMiles} mi radius`,
      count: counts.get(r.id) ?? 0,
    });
    return [
      ...activeRegions.map(row),
      ...pausedRegions.map((r) => ({ ...row(r), paused: true })),
    ];
  }, [activeRegions, pausedRegions, regionItems]);

  if (!open) return null;

  const venueCount = followedVenues.length;
  const artistCount = followedArtists.length;
  const totalRegionCount = activeRegions.length + pausedRegions.length;
  const counts: Record<Section, number> = {
    venues: venueCount,
    artists: artistCount,
    regions: activeRegions.length,
  };
  const total = venueCount + artistCount + activeRegions.length;

  const content = (
    <div className="discover-panel__content">
      <p className="discover-panel__subtitle">
        Discover lists upcoming shows from everything here.
      </p>
      <div className="dbk-seg discover-panel__seg" role="group" aria-label="Following type">
        {(Object.keys(SECTION_LABELS) as Section[]).map((key) => (
          <button
            key={key}
            type="button"
            className={`discover-panel__seg-option${section === key ? " discover-panel__seg-option--on" : ""}`}
            aria-pressed={section === key}
            onClick={() => onSectionChange(key)}
          >
            {SECTION_LABELS[key]}
            <span className="discover-panel__seg-count">{counts[key]}</span>
          </button>
        ))}
      </div>

      {section === "venues" && (
        <FollowList
          title="Venues"
          testId="following-venues"
          limitHint={limitHint("venues", venueCount)}
          addControl={
            <Button
              variant="soft"
              className="discover-rail__follow-link"
              icon={<Plus aria-hidden="true" />}
              onClick={() => setVenueModalOpen(true)}
              disabled={!canAddEntity("venues", venueCount)}
            >
              Follow another venue
            </Button>
          }
          items={venueList}
          emptyText="Follow a venue to see everything it announces."
          highlightedId={highlightedId}
          pendingIds={pendingVenueIds}
          unfollowLabel="Unfollow"
          onUnfollow={(venueId) => unfollowVenue.mutate({ venueId })}
        />
      )}

      {section === "artists" && (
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
                showCapHint={false}
                onFollowed={(performerId) => {
                  setHighlightedId(performerId);
                  onFollowChanged();
                }}
              />
              {importServices.map((service) => (
                <Button
                  key={service}
                  variant="soft"
                  className="discover-rail__follow-link"
                  icon={<Music aria-hidden="true" />}
                  onClick={() => onImport(service)}
                >
                  Import from {MUSIC_SERVICE_NAME[service]}
                </Button>
              ))}
            </div>
          }
          items={artistList}
          emptyText="Follow an artist to see their tour dates, wherever they play."
          highlightedId={highlightedId}
          pendingIds={pendingPerformerIds}
          unfollowLabel="Unfollow"
          onUnfollow={(performerId) => unfollowArtist.mutate({ performerId })}
        />
      )}

      {section === "regions" && (
        <FollowList
          title="Regions"
          testId="following-regions"
          limitHint={limitHint("regions", totalRegionCount)}
          addControl={
            <Button
              variant="soft"
              className="discover-rail__follow-link"
              icon={<Plus aria-hidden="true" />}
              onClick={() => setRegionModalOpen(true)}
              disabled={!canAddEntity("regions", totalRegionCount)}
            >
              Follow another region
            </Button>
          }
          items={regionList}
          emptyText="Follow a region to see shows at every venue near you. Regions also power your daily email digest."
          highlightedId={highlightedId}
          pendingIds={pendingRegionIds}
          unfollowLabel="Unfollow region"
          onUnfollow={(regionId) => removeRegion.mutate({ regionId })}
          onResume={(regionId) => {
            // A second tap before the list refreshes would pause it again.
            if (!resumeRegion.isPending) resumeRegion.mutate({ regionId });
          }}
        />
      )}
    </div>
  );

  return (
    <>
      {presentation === "sheet" ? (
        <Modal title={`Following · ${total}`} onClose={onClose}>
          <div data-testid="discover-following-panel" className="discover-panel discover-panel--sheet">
            {content}
          </div>
        </Modal>
      ) : (
        <PanelSurface
          presentation={presentation}
          total={total}
          onClose={onClose}
          suspended={modalOpen}
        >
          {content}
        </PanelSurface>
      )}

      {/* Portalled after the panel so they stack above the sheet presentation
          (same z-index, later in the document). */}
      {venueModalOpen &&
        createPortal(
        <VenueSearchModal
          onClose={() => setVenueModalOpen(false)}
          onFollowed={(venueId) => {
            setVenueModalOpen(false);
            onSectionChange("venues");
            setHighlightedId(venueId);
            utils.venues.followed.invalidate();
            utils.discover.followedFeed.invalidate();
            utils.discover.nearbyFeed.invalidate();
            onFollowChanged();
          }}
        />,
          document.body,
        )}
      {regionModalOpen &&
        createPortal(
        <RegionSearchModal
          onClose={() => setRegionModalOpen(false)}
          onAdded={(regionId) => {
            setRegionModalOpen(false);
            onSectionChange("regions");
            setHighlightedId(regionId);
            utils.preferences.get.invalidate();
            utils.discover.nearbyFeed.invalidate();
            onFollowChanged();
          }}
        />,
          document.body,
        )}
    </>
  );
}

/**
 * The side column (wide) and the floating panel (expanded). Focus moves to
 * the close button when the surface mounts — on open, and when a resize
 * swaps one presentation for another. Escape closes both; the floating
 * panel is modal, so it also traps Tab and dims the list behind it.
 */
function PanelSurface({
  presentation,
  total,
  onClose,
  suspended,
  children,
}: {
  presentation: "side" | "float";
  total: number;
  onClose: () => void;
  /** A search modal is open on top: Escape and Tab belong to it. */
  suspended: boolean;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const modal = presentation === "float";

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, [presentation]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (suspended) return;
      if (e.key === "Escape") {
        // The side column is not modal: Escape closes it only while focus
        // is inside, so it doesn't steal Escape from the rest of the page.
        if (modal || panelRef.current?.contains(document.activeElement)) onClose();
      } else if (modal && panelRef.current) {
        trapTab(e, panelRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, suspended, onClose]);

  return (
    <>
      {modal && (
        <div className="discover-panel-overlay" aria-hidden="true" onClick={onClose} />
      )}
      <aside
        ref={panelRef}
        className={`discover-panel discover-panel--${presentation}`}
        role={modal ? "dialog" : "complementary"}
        aria-modal={modal ? true : undefined}
        aria-labelledby="discover-panel-title"
        data-testid="discover-following-panel"
      >
        <header className="discover-panel__header">
          <h2 id="discover-panel-title" className="discover-panel__title">
            Following <span className="discover-panel__count">{total}</span>
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="discover-panel__close"
            onClick={onClose}
            aria-label="Close Following"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {children}
      </aside>
    </>
  );
}
