"use client";

import type { ReactNode } from "react";
import { MapPin, Music, Ticket } from "lucide-react";
import { SectionFrame } from "./SectionFrame";
import "./show-tabs.css";

interface MediaTabProps {
  isPast: boolean;
  /** Mounted children: the upload-aware `<MediaSection>`. */
  mediaSection: ReactNode;
  /**
   * Kept for the caller's contract. The count shows in the media
   * section's own heading, which owns the photos query.
   */
  mediaCount?: number;
}

const ICONS = {
  ticket: <Ticket size={20} aria-hidden="true" />,
  music: <Music size={20} aria-hidden="true" />,
  map: <MapPin size={20} aria-hidden="true" />,
};

const AUTO_STUBS = [
  { icon: ICONS.ticket, title: "Ticket stub", sub: "From Apple Wallet" },
  { icon: ICONS.music, title: "Live playlist", sub: "After the setlist syncs" },
  { icon: ICONS.map, title: "Map of the venue", sub: "Google Places" },
];

const PAST_STUBS = [
  { icon: ICONS.ticket, title: "Ticket stub", sub: "Apple Wallet" },
  { icon: ICONS.music, title: "I-heard playlist", sub: "After the setlist syncs" },
  { icon: ICONS.map, title: "Venue map", sub: "Tap for the walk-out" },
];

/**
 * Media tab body: the uploader and gallery the page passes in, then the
 * "what we'll add automatically" cards that explain the future shape.
 */
export function MediaTab({ isPast, mediaSection }: MediaTabProps) {
  const stubs = isPast ? PAST_STUBS : AUTO_STUBS;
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
