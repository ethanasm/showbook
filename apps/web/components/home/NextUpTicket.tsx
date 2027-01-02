"use client";

import Image from "next/image";
import Link from "next/link";
import { isShowUnderWay } from "@showbook/shared";
import { Ticket } from "@/components/design-system/Ticket";
import { KIND_LABELS } from "@/lib/kind-icons";
import { useLiveCountdown } from "@/lib/useLiveCountdown";
import { stubCountdown } from "@/lib/home-format";
import "./home.css";
import { pastShowLabel, SHOW_STATE_LABELS, type Attendance } from "@showbook/shared";

export interface NextUpShow {
  id: string;
  headliner: string;
  headlinerId?: string;
  support: string[];
  supportPerformers?: { id: string; name: string }[];
  venue: string;
  venueId?: string;
  city: string;
  seat: string;
  paid: number;
  kind: string;
  /** "Sunday, Jan 24". */
  dateLabel: string;
  /** Calendar date (YYYY-MM-DD); drives the live countdown. */
  dateYmd: string | null;
  /** A festival's last day. Once it has started there is nothing to count down to. */
  endDate?: string | null;
  /** Static countdown ("in 45 days"), shown until the live one ticks. */
  countdown: string;
  state: "past" | "ticketed" | "watching";
  attendance?: Attendance | null;
  ticketStatus?: string | null;
  headlinerImageUrl?: string | null;
}

/** "$45", "$45.50". */
export function formatPaid(amount: number): string {
  return amount.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/**
 * The Next up show on Home as a Datebook ticket: chips, headliner, meta
 * columns and an optional photo in the body, the countdown on the stub.
 * A full-ticket link opens the show (first in tab order); artist and venue
 * names are their own links above it. Keeps the `hero-card` test hooks of
 * the card it replaces.
 */
export function NextUpTicket({ show }: { show: NextUpShow }) {
  const live = useLiveCountdown(show.dateYmd, { fallback: show.countdown });
  const { figure, caption } = stubCountdown(
    isShowUnderWay(show.dateYmd, show.endDate) ? "on now" : show.dateYmd ? live : show.countdown,
  );
  const kindLabel =
    (KIND_LABELS as Record<string, string>)[show.kind] ?? show.kind;
  // Price and seat only mean something once there is a ticket.
  const hasTix = show.state !== "watching";
  const paid = hasTix && show.paid > 0 ? formatPaid(show.paid) : null;
  const seat = hasTix ? show.seat : "";

  return (
    <div className="hm-next" data-testid="hero-card" data-show-id={show.id}>
      <Ticket
        stub={
          <div className="hm-next__stub" data-testid="next-up-stub">
            <span className="hm-next__count">{figure}</span>
            <span className="hm-next__count-label">{caption}</span>
          </div>
        }
      >
        {/* Inside the ticket: its host is a container (and so a stacking
            context), so a link outside it would sit underneath. The host is
            also the containing block, so the link covers body and stub. */}
        <Link
          href={`/shows/${show.id}`}
          className="hm-stretch hm-next__link"
          aria-label={`${show.headliner}, ${show.dateLabel}, ${figure} ${caption}`}
        />
        <div className="hm-next__body">
          <div className="hm-next__text">
            <div className="hm-next__chips">
              <span className="hm-next__chip hm-next__chip--lead">
                {/today|tonight/i.test(figure) ? figure : "Next up"}
              </span>
              <span className="hm-next__chip">{kindLabel}</span>
              <span className="hm-next__chip">
                {show.state === "past" ? pastShowLabel(show) : SHOW_STATE_LABELS[show.state]}
              </span>
            </div>
            <h2 className="hm-next__title">
              {show.headlinerId ? (
                <Link
                  href={`/artists/${show.headlinerId}`}
                  className="hm-inline-link"
                >
                  {show.headliner}
                </Link>
              ) : (
                show.headliner
              )}
            </h2>
            {show.support.length > 0 && (
              <div className="hm-next__support">
                with{" "}
                {show.support.map((name, i) => {
                  const id = show.supportPerformers?.find(
                    (p) => p.name === name,
                  )?.id;
                  return (
                    <span key={`${name}-${i}`}>
                      {id ? (
                        <Link
                          href={`/artists/${id}`}
                          className="hm-inline-link"
                        >
                          {name}
                        </Link>
                      ) : (
                        name
                      )}
                      {i < show.support.length - 1 ? ", " : ""}
                    </span>
                  );
                })}
              </div>
            )}
            <div className="hm-next__meta">
              <div>
                <div className="hm-next__meta-value">{show.dateLabel}</div>
              </div>
              <div>
                <div className="hm-next__meta-value">
                  {show.venueId ? (
                    <Link
                      href={`/venues/${show.venueId}`}
                      className="hm-inline-link"
                    >
                      {show.venue}
                    </Link>
                  ) : (
                    show.venue
                  )}
                </div>
                {show.city && <div className="hm-next__meta-sub">{show.city}</div>}
              </div>
              {paid ? (
                <div>
                  <div className="hm-next__meta-value">{paid}</div>
                  <div className="hm-next__meta-sub">Paid{seat ? ` · ${seat}` : ""}</div>
                </div>
              ) : seat ? (
                <div>
                  <div className="hm-next__meta-value">{seat}</div>
                  <div className="hm-next__meta-sub">Seat</div>
                </div>
              ) : null}
            </div>
          </div>
          {show.headlinerImageUrl && (
            <div className="hm-next__photo" aria-hidden="true">
              <Image
                src={show.headlinerImageUrl}
                alt=""
                fill
                sizes="220px"
                style={{ objectFit: "cover", objectPosition: "center 25%" }}
              />
            </div>
          )}
        </div>
      </Ticket>
    </div>
  );
}
