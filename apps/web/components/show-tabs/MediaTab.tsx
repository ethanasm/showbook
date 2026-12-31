"use client";

import type { ReactNode } from "react";
import { MapPin, Music, Ticket } from "lucide-react";
import { SectionFrame } from "./SectionFrame";
import "./show-tabs.css";

interface MediaTabProps {
  isPast: boolean;
  /** Whether the show has music/setlist semantics (concerts and festivals). */
  isMusicKind?: boolean;
  /** Mounted children: the upload-aware `<MediaSection>`. */
  mediaSection: ReactNode;
  /** Unused here: the tab strip badge reads the same count from the parent. */
  mediaCount?: number;
}

const ICONS = {
  ticket: <Ticket size={20} aria-hidden="true" />,
  music: <Music size={20} aria-hidden="true" />,
  map: <MapPin size={20} aria-hidden="true" />,
};

const AUTO_STUBS = [
  { icon: ICONS.ticket, title: "Ticket stub", sub: "From Apple Wallet", musicOnly: false },
  { icon: ICONS.music, title: "Live playlist", sub: "After the setlist syncs", musicOnly: true },
  { icon: ICONS.map, title: "Map of the venue", sub: "Google Places", musicOnly: false },
];

const PAST_STUBS = [
  { icon: ICONS.ticket, title: "Ticket stub", sub: "Apple Wallet", musicOnly: false },
  { icon: ICONS.music, title: "I-heard playlist", sub: "After the setlist syncs", musicOnly: true },
  { icon: ICONS.map, title: "Venue map", sub: "Tap for the walk-out", musicOnly: false },
];

/**
 * Media tab body: the uploader and gallery the page passes in, then the
 * "what we'll add automatically" cards that explain the future shape.
 */
export function MediaTab({ isPast, isMusicKind = true, mediaSection }: MediaTabProps) {
  const stubs = (isPast ? PAST_STUBS : AUTO_STUBS).filter(
    (stub) => isMusicKind || !stub.musicOnly,
  );
  const stubTitle = isPast ? "From the night" : "What we'll add automatically";

  return (
    <div data-testid="show-tab-media" className="sd-stack">
      {mediaSection}
      <SectionFrame title={stubTitle} bare>
        <div className="sd-stubs">
          {stubs.map((stub) => (
            <div key={stub.title} className="sd-stub">
              <span className="sd-stub__icon">{stub.icon}</span>
              <span className="sd-stub__text">
                <b>{stub.title}</b>
                <span>{stub.sub}</span>
              </span>
            </div>
          ))}
        </div>
      </SectionFrame>
    </div>
  );
}
