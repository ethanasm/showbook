import type { ReactNode } from "react";
import { Compass, MapPin, Music, Ticket, TriangleAlert, Map as MapIcon } from "lucide-react";
import "./design-system.css";
import "./states.css";

type EmptyKind = "shows" | "venues" | "artists" | "discover" | "map" | "error";

const EYEBROWS: Record<EmptyKind, string> = {
  shows: "Your live-show log",
  venues: "Venues from your shows",
  artists: "Artists from your shows and follows",
  discover: "Discovery queue",
  map: "Geographic view",
  error: "Something went wrong",
};

const ICONS: Record<EmptyKind, typeof Ticket> = {
  shows: Ticket,
  venues: MapPin,
  artists: Music,
  discover: Compass,
  map: MapIcon,
  error: TriangleAlert,
};

/** Wraps the last word in `.gradient-emphasis` (the hook tests and pages use). */
function titleWithEmphasis(title: ReactNode) {
  if (typeof title !== "string") return title;
  const words = title.trim().split(/\s+/);
  if (words.length <= 1) {
    return <span className="gradient-emphasis">{title}</span>;
  }
  const tail = words.pop();
  return (
    <>
      {words.join(" ")} <span className="gradient-emphasis">{tail}</span>
    </>
  );
}

/**
 * Datebook empty state (C-Shows-Empty): a dashed, centred panel with an
 * accent icon tile, a heading, one line of body and the actions.
 */
export function EmptyState({
  kind,
  title,
  body,
  action,
  headingLevel = 2,
}: {
  kind: EmptyKind;
  title: ReactNode;
  body: ReactNode;
  action?: ReactNode;
  /** 1 when the empty state is the page's only heading (error pages). */
  headingLevel?: 1 | 2;
}) {
  const Icon = ICONS[kind];
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className={`empty-state empty-state--${kind}`} data-testid="empty-state">
      <span className="empty-state__icon" aria-hidden="true">
        <Icon size={32} strokeWidth={1.8} />
      </span>
      <div className="empty-state__eyebrow">{EYEBROWS[kind]}</div>
      <Heading className="empty-state__title">{titleWithEmphasis(title)}</Heading>
      {body ? <p className="empty-state__body">{body}</p> : null}
      {action && <div className="empty-state__action">{action}</div>}
    </section>
  );
}
