"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { Ticket } from "@/components/design-system/Ticket";
import { KIND_LABELS } from "@/lib/kind-icons";
import { useLiveCountdown } from "@/lib/useLiveCountdown";
import { stubCountdown } from "@/lib/home-format";
import "./home.css";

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
  /** Static countdown ("in 45 days"), shown until the live one ticks. */
  countdown: string;
  hasTix: boolean;
  headlinerImageUrl?: string | null;
}

const stop = (e: MouseEvent) => e.stopPropagation();

/**
 * The Next up show on Home as a Datebook ticket: chips, headliner, meta
 * columns and an optional photo in the body, the countdown on the stub.
 * The whole ticket opens the show; artist and venue names are their own
 * links. Keeps the `hero-card` test hooks of the card it replaces.
 */
export function NextUpTicket({ show }: { show: NextUpShow }) {
  const router = useRouter();
  const live = useLiveCountdown(show.dateYmd, { fallback: show.countdown });
  const { figure, caption } = stubCountdown(show.dateYmd ? live : show.countdown);
  const kindLabel =
    (KIND_LABELS as Record<string, string>)[show.kind] ?? show.kind;

  return (
    <div
      className="hm-next"
      data-testid="hero-card"
      data-show-id={show.id}
      onClick={() => router.push(`/shows/${show.id}`)}
    >
      <Ticket
        stub={
          <Link
            href={`/shows/${show.id}`}
            className="hm-next__stub"
            data-testid="next-up-stub"
            aria-label={`Open ${show.headliner}: ${figure} ${caption}`}
            onClick={stop}
          >
            <span className="hm-next__count">{figure}</span>
            <span className="hm-next__count-label">{caption}</span>
          </Link>
        }
      >
        <div className="hm-next__body">
          <div className="hm-next__text">
            <div className="hm-next__chips">
              <span className="hm-next__chip hm-next__chip--lead">Next up</span>
              <span className="hm-next__chip">{kindLabel}</span>
              <span className="hm-next__chip">
                {show.hasTix ? "Ticketed" : "Watching"}
              </span>
            </div>
            <div className="hm-next__title">
              {show.headlinerId ? (
                <Link
                  href={`/artists/${show.headlinerId}`}
                  className="hm-inline-link"
                  onClick={stop}
                >
                  {show.headliner}
                </Link>
              ) : (
                show.headliner
              )}
            </div>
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
                          onClick={stop}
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
                <div className="hm-next__meta-sub">Doors 7:00 pm, show 8:00 pm</div>
              </div>
              <div>
                <div className="hm-next__meta-value">
                  {show.venueId ? (
                    <Link
                      href={`/venues/${show.venueId}`}
                      className="hm-inline-link"
                      onClick={stop}
                    >
                      {show.venue}
                    </Link>
                  ) : (
                    show.venue
                  )}
                </div>
                {show.city && <div className="hm-next__meta-sub">{show.city}</div>}
              </div>
              <div>
                <div className="hm-next__meta-value">${show.paid}</div>
                <div className="hm-next__meta-sub">Paid{show.seat ? ` · ${show.seat}` : ""}</div>
              </div>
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
                priority
              />
            </div>
          )}
        </div>
      </Ticket>
    </div>
  );
}
