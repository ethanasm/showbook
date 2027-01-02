"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, MapPin, Music } from "lucide-react";
import { SectionFrame } from "./SectionFrame";
import "./show-tabs.css";

interface MediaTabProps {
  showId?: string;
  isPast: boolean;
  /** Whether the show has music/setlist semantics (concerts and festivals). */
  isMusicKind?: boolean;
  /** Whether the account has a music service enabled (Spotify / Apple Music). */
  musicEnabled?: boolean;
  /** Number of synced actual songs on the show (past music shows). */
  syncedSongCount?: number;
  /** Whether the upcoming hype playlist card is available on Setlist. */
  hypePlaylistEnabled?: boolean;
  /** Venue info for linking to the map or venue page. */
  venue?: {
    id: string;
    name: string;
    hasCoords?: boolean;
    /** It presents the show, which is on another stage. */
    presents?: boolean;
  };
  /** Mounted children: the upload-aware `<MediaSection>`. */
  mediaSection: ReactNode;
  /** Unused here: the tab strip badge reads the same count from the parent. */
  mediaCount?: number;
}

interface MediaLinkCard {
  key: string;
  href: string;
  icon: ReactNode;
  title: string;
  sub: string;
  testId: string;
}

/**
 * Media tab body: the uploader and gallery the page passes in, followed by
 * real interactive shortcut cards (setlist playlist builder and venue map /
 * venue page) — omitting unimplemented placeholders.
 */
export function MediaTab({
  showId,
  isPast,
  isMusicKind = true,
  musicEnabled = true,
  syncedSongCount = 0,
  hypePlaylistEnabled = false,
  venue,
  mediaSection,
}: MediaTabProps) {
  const cards: MediaLinkCard[] = [];

  if (showId && isMusicKind && musicEnabled) {
    if (isPast) {
      cards.push({
        key: "playlist",
        href: `/shows/${showId}?tab=setlist`,
        icon: <Music size={20} aria-hidden="true" />,
        title: "I-heard playlist",
        sub:
          syncedSongCount > 0
            ? `${syncedSongCount} ${syncedSongCount === 1 ? "song" : "songs"} synced · open on Setlist`
            : "Ready once the setlist is in",
        testId: "media-link-playlist",
      });
    } else if (hypePlaylistEnabled) {
      cards.push({
        key: "playlist",
        href: `/shows/${showId}?tab=setlist`,
        icon: <Music size={20} aria-hidden="true" />,
        title: "Live playlist",
        sub: "Build from predicted setlist",
        testId: "media-link-playlist",
      });
    }
  }

  if (venue?.id) {
    const useMap = Boolean(venue.hasCoords);
    cards.push({
      key: "venue",
      href: useMap ? `/map?venue=${venue.id}` : `/venues/${venue.id}`,
      icon: <MapPin size={20} aria-hidden="true" />,
      title: useMap ? "Venue map" : venue.presents ? "Presenter" : "Venue details",
      sub: useMap ? `Open ${venue.name} on map` : venue.name,
      testId: "media-link-venue",
    });
  }

  const sectionTitle = isPast ? "From the night" : "More for this show";

  return (
    <div data-testid="show-tab-media" className="sd-stack">
      {mediaSection}
      {cards.length > 0 && (
        <SectionFrame title={sectionTitle} bare>
          <div className="sd-stubs">
            {cards.map((card) => (
              <Link
                key={card.key}
                href={card.href}
                className="sd-stub sd-stub--link"
                data-testid={card.testId}
              >
                <span className="sd-stub__icon">{card.icon}</span>
                <span className="sd-stub__text">
                  <b>{card.title}</b>
                  <span>{card.sub}</span>
                </span>
                <ChevronRight
                  size={18}
                  className="sd-stub__chev"
                  aria-hidden="true"
                />
              </Link>
            ))}
          </div>
        </SectionFrame>
      )}
    </div>
  );
}
