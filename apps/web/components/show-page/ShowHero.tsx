"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Eye, TicketCheck } from "lucide-react";
import {
  isVenuePlaceholder,
  seatLabel,
  SHOW_STATE_LABELS,
  ticketDate,
  venueTime,
  type Attendance,
  type ShowClock,
  type ShowNight,
  playsAt,
  presenterOf,
  type StagePlace,
} from "@showbook/shared";
import { KIND_LABELS } from "@/lib/kind-icons";
import "./show-page.css";

export interface HeroShow {
  kind: string;
  state: "past" | "ticketed" | "watching";
  ticketStatus?: "sold_out" | "cancelled" | null;
  attendance?: Attendance | null;
  date: string | null;
  endDate: string | null;
  clock: ShowClock | null;
  seat: string | null;
  tourName?: string | null;
  venue: { id: string; name: string; city: string | null };
  /** The stage it is on, when that isn't the venue's own. */
  place?: StagePlace | null;
}

export interface ShowHeroProps {
  show: HeroShow;
  night: ShowNight;
  title: string;
  /** Where the name links to, for one artist. */
  titleHref?: string;
  /** The days a show without a date yet runs, in place of its date. */
  run?: string | null;
  photo: string | null;
  heading?: "h1" | "h2";
  offline?: boolean;
  /** The one main button, on the stub. */
  action?: ReactNode;
  /** A show that is only watched has nothing for a stub. Home gives it one, for its button. */
  watchStub?: boolean;
}

/**
 * The ticket a show is drawn as: yellow until its day, a wide photo over a
 * solid plate on the day, neutral once it is over (`showNight`). Without a
 * photo, or when it won't load, it stays the yellow one with a stripe in the
 * colour of its kind.
 */
export function ShowHero({ show, night, title, titleHref, run, photo, heading: Heading = "h1", offline = false, action, watchStub = false }: ShowHeroProps) {
  const [broken, setBroken] = useState<string | null>(null);
  const art = photo && photo !== broken ? photo : null;
  const wide = night.look === "night" && art !== null;
  const seat = show.seat && seatLabel(show.seat);
  const held = show.state === "ticketed";
  const city = isVenuePlaceholder(show.venue.city) ? null : show.venue.city;
  const presenter = presenterOf(show);
  const ahead = night.phase === "ahead";
  const tag =
    night.tag ??
    (show.ticketStatus === "sold_out" && !held ? "Sold out" : SHOW_STATE_LABELS[night.phase === "past" ? "past" : show.state]);
  const doors = venueTime(show.clock?.doors, show.clock?.zone);
  // Without a connection the seat is worth more than a button that can't open.
  const saved = offline && night.look === "night";
  const seatFirst = Boolean(seat) && (saved || ahead);
  const stub = held
    ? ahead || night.look === "night" || night.phase === "wrap"
    : watchStub && show.state === "watching";
  const small = ahead ? (seat ? night.lead : "Ticketed") : seatFirst ? "Saved seat" : night.hint;
  const picture = (sizes: string) => (
    <Image
      src={art!}
      alt=""
      fill
      sizes={sizes}
      unoptimized={art!.startsWith("/api/")}
      onError={() => setBroken(art)}
    />
  );

  return (
    <div className="sp-hero-host">
      <article
        className={["sp-hero", wide ? "sp-hero--night" : "", night.look === "archive" ? "sp-hero--archive" : "", art ? "" : "sp-hero--plain"]
          .filter(Boolean)
          .join(" ")}
        style={art ? undefined : { borderTopColor: `var(--kind-${show.kind})` }}
        data-testid="show-hero"
        data-look={wide ? "night" : night.look === "archive" ? "archive" : "daily"}
      >
        {wide && (
          <div className="sp-hero__stage" aria-hidden="true">
            {picture("(max-width: 1199px) 100vw, 1120px")}
          </div>
        )}
        <div className="sp-hero__body">
          <div className="sp-hero__top">
            <span className="sp-hero__kind">{(KIND_LABELS as Record<string, string>)[show.kind] ?? show.kind}</span>
            <span className="sp-hero__tag" data-testid="show-status">
              {show.state === "watching" ? <Eye size={16} aria-hidden="true" /> : <TicketCheck size={16} aria-hidden="true" />}
              {tag}
            </span>
          </div>
          <div className="sp-hero__who">
            <div className="sp-hero__names">
              <Heading className="sp-hero__title">{titleHref ? <Link href={titleHref}>{title}</Link> : title}</Heading>
              <div className="sp-hero__place">
                {presenter ? playsAt(show) : <Link href={`/venues/${show.venue.id}`}>{show.venue.name}</Link>}
                {city && ` · ${city}`}
              </div>
              {presenter && (
                <div className="sp-hero__tour" data-testid="show-presenter">
                  Presented by <Link href={`/venues/${show.venue.id}`}>{presenter}</Link>
                </div>
              )}
              {show.tourName && !wide && <div className="sp-hero__tour">{show.tourName}</div>}
            </div>
            {art && !wide && (
              <div className="sp-hero__thumb" aria-hidden="true">
                {picture("148px")}
              </div>
            )}
          </div>
          <div className="sp-hero__when">{(!show.date && run) || ticketDate(show, { withYear: !ahead && show.state !== "watching" })}</div>
          {night.look === "night" && ((seat && !saved) || doors) && (
            <div className="sp-hero__seat">{[!saved && seat, doors && `Doors ${doors}`].filter(Boolean).join(" · ")}</div>
          )}
        </div>
        {stub && (
          <div className="sp-hero__stub" data-testid="show-stub">
            <div>
              <b>{seatFirst ? seat : night.lead}</b>
              {small && <small data-testid="show-countdown">{small}</small>}
            </div>
            {saved ? <span className="sp-hero__bring">Bring your official ticket for entry.</span> : action}
          </div>
        )}
      </article>
    </div>
  );
}
