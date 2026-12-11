"use client";

import "../design-system/datebook.css";
import "./show-tabs.css";

const GHOST_WIDTHS = [62, 38, 54, 46, 70, 34, 58, 44];

interface SpoilerCurtainProps {
  artistName: string;
  onReveal: () => void;
  onOpenSettings: () => void;
}

/**
 * Spoiler curtain — default-on for stable-style predicted setlists per
 * `ui-spec.md` §3.8. The "Show structure only" CTA is deferred from
 * Phase 1; Phase 5 lands the structure-only mode alongside the
 * rotating-style variant where it has the most value (Phish-shaped
 * jam-band setlists benefit more from positional structure than
 * stable pop tours).
 */
export function SpoilerCurtain({
  artistName,
  onReveal,
  onOpenSettings,
}: SpoilerCurtainProps) {
  return (
    <div className="spoiler-curtain" data-testid="spoiler-curtain">
      {/* Decorative placeholder rows under the blur: no real titles, so
          nothing spoils even with the blur off. */}
      <ol className="spoiler-curtain__ghost" aria-hidden="true">
        {GHOST_WIDTHS.map((w, i) => (
           
          <li key={i}>
            <span style={{ width: 18 }} />
            <span style={{ width: `${w}%` }} />
          </li>
        ))}
      </ol>
      <div className="spoiler-curtain__card">
        <h3 className="spoiler-curtain__title">Spoiler-blur on</h3>
        <p className="spoiler-curtain__body">
          The songs stay hidden until you ask, so the moment of recognition
          still lands at the show. Reveal {artistName}&rsquo;s likely
          setlist when you&rsquo;re ready.
        </p>
        <button
          type="button"
          className="dbk-btn dbk-btn--ink dbk-btn--md spoiler-curtain__primary"
          data-testid="spoiler-curtain-reveal"
          onClick={onReveal}
        >
          Show me the show
        </button>
        <button
          type="button"
          className="spoiler-curtain__settings"
          onClick={onOpenSettings}
        >
          Spoiler settings
        </button>
      </div>
    </div>
  );
}
