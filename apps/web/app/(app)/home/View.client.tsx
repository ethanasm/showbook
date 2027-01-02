"use client";

import { useEffect, useMemo, useState, type MouseEvent } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { applyEffectiveShowState, countsAsSeen, lastShowDay, parseLocalDate, SHOW_STATE_LABELS, pickShowOnToday, showDaysAway } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { EmptyState, RowMenu } from "@/components/design-system";
import {
  GetStartedHub,
  useGetStartedDismissed,
  type GetStartedStep,
} from "@/components/home/GetStartedHub";
import { NextUpTicket } from "@/components/home/NextUpTicket";
import { CityPrompt } from "@/components/CityPrompt";
import "@/components/home/home.css";
import { toDateParts } from "@/lib/date-parts";
import { countdownText } from "@/lib/countdown";
import { KIND_LABELS } from "@/lib/kind-icons";
import { groupMonthLabels } from "@/lib/home-format";
import { useAccountAccess } from "@/lib/useAccountAccess";
import {
  getHeadliner,
  getHeadlinerId,
  getHeadlinerImageUrl,
  getSupport,
  getSupportPerformers,
} from "@/lib/show-accessors";
import {
  useShowContextMenu,
  type ShowForContextMenu,
} from "@/lib/useShowContextMenu";

const LONG_DOW: Record<string, string> = {
  Sun: "Sunday",
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
};

const kindLabel = (kind: string) =>
  (KIND_LABELS as Record<string, string>)[kind] ?? kind;

const stop = (e: MouseEvent) => e.stopPropagation();

function Skeleton() {
  return (
    <div className="hm-page" aria-busy="true">
      <h1 className="sr-only">Home</h1>
      <div className="hm-skel" style={{ height: 44, maxWidth: 360 }} />
      <div className="hm-skel" style={{ height: 260 }} />
      <div className="hm-upcoming">
        <div className="hm-skel" style={{ height: 96 }} />
        <div className="hm-skel" style={{ height: 96 }} />
      </div>
      <div className="hm-skel" style={{ height: 320 }} />
    </div>
  );
}

export default function HomeView() {
  const { data: shows, isLoading } = trpc.shows.list.useQuery({});
  const { data: followedArtists } = trpc.performers.followed.useQuery();
  const { data: followedVenues } = trpc.venues.followed.useQuery();
  const { data: prefs } = trpc.preferences.get.useQuery();
  const { dismissed, dismiss } = useGetStartedDismissed();
  // Which Get started doors this account may use (Gmail import, Spotify).
  const access = useAccountAccess();
  const { buildMenuItems, portal: showMenuPortal } =
    useShowContextMenu<ShowForContextMenu>();

  // Today's date and current year are read from `new Date()`, which differs
  // between the SSR host (often UTC) and the client (user's local TZ). Gate
  // any render that depends on them on `mounted` so SSR and the first client
  // render both produce the skeleton — preventing a hydration mismatch when
  // a show's date sits on the day boundary between the two zones.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const { upcoming, past, stats } = useMemo(() => {
    if (!shows || !mounted) return { upcoming: [], past: [], stats: null };

    // Effective state first: a ticketed show reads as past from 4 AM the
    // morning after, whatever the nightly job has done by then.
    const effShows = shows.map((s) => applyEffectiveShowState(s));
    // Tonight's show leads the page until then, even once it is marked Went.
    const onToday = pickShowOnToday(effShows);

    const upcomingShows = effShows
      .filter(
        (s) =>
          (s.state === "ticketed" || s.state === "watching") &&
          s.date !== null &&
          s !== onToday &&
          // A festival is still ahead of us until its last day.
          (showDaysAway(lastShowDay(s.date, s.endDate)) ?? -1) >= 0,
      )
      .sort(
        (a, b) => new Date(a.date!).getTime() - new Date(b.date!).getTime(),
      );

    const pastShows = effShows
      .filter((s) => s.state === "past" && s.date !== null && s !== onToday)
      .sort(
        (a, b) => new Date(b.date!).getTime() - new Date(a.date!).getTime(),
      );

    // This-year summary. Dateless watching rows have no year.
    const currentYear = new Date().getFullYear();
    const thisYearShows = shows.filter(
      (s) =>
        s.date !== null && countsAsSeen(s) && parseLocalDate(s.date).getFullYear() === currentYear,
    );
    const uniqueVenues = new Set(thisYearShows.map((s) => s.venue?.name));
    const uniqueArtists = new Set<string>();
    thisYearShows.forEach((s) => {
      s.showPerformers.forEach((sp) => uniqueArtists.add(sp.performer.name));
    });

    return {
      upcoming: onToday ? [onToday, ...upcomingShows] : upcomingShows,
      past: pastShows,
      stats: {
        shows: thisYearShows.length,
        venues: uniqueVenues.size,
        artists: uniqueArtists.size,
      },
    };
  }, [shows, mounted]);

  if (isLoading) return <Skeleton />;

  const noShows = shows !== undefined && shows.length === 0;

  // Setup checklist. The card stays above the dashboard until every step
  // is done (or the user dismisses it) — each step is tracked against
  // live data so finishing one elsewhere checks it off here.
  const hasFollows =
    (followedArtists?.length ?? 0) > 0 || (followedVenues?.length ?? 0) > 0;
  const hasRegion = (prefs?.regions?.length ?? 0) > 0;
  const checklistSteps: GetStartedStep[] = [
    { id: "add", label: "Add your first show", done: !noShows, href: "/add" },
    {
      id: "follow",
      label: "Follow an artist or venue",
      done: hasFollows,
      href: "/discover",
    },
    {
      id: "region",
      label: "Set a home region",
      done: hasRegion,
      href: "/discover?tab=regions",
    },
  ];
  // Wait for all three queries before showing the card so a cold load
  // doesn't flash unchecked steps at a fully set-up user.
  const checklistReady =
    followedArtists !== undefined &&
    followedVenues !== undefined &&
    prefs !== undefined;
  const showChecklist =
    !dismissed &&
    !noShows &&
    checklistReady &&
    checklistSteps.some((s) => !s.done);

  if (noShows) {
    return (
      <div data-testid="home-empty-state">
        <GetStartedHub
          variant="expanded"
          access={access}
          cityPrompt={prefs && !hasRegion ? <CityPrompt /> : undefined}
        />
      </div>
    );
  }

  // Real content depends on `new Date()`; see `mounted` above.
  if (!mounted) return <Skeleton />;

  const heroShow = upcoming[0] ?? null;
  const alsoUpcoming = upcoming.slice(1, 4);
  const recentShows = past.slice(0, 5);
  const currentYear = new Date().getFullYear();
  const monthLabels = groupMonthLabels(
    recentShows.map((s) => s.date),
    currentYear,
  );
  const seeAllUpcoming = upcoming.length > 0 && (
    <Link href="/shows?view=upcoming" className="hm-more">
      See all {upcoming.length} upcoming
    </Link>
  );

  return (
    <div className="hm-page" data-testid="home-dashboard">
      <header className="hm-head">
        <h1 data-testid="home-wordmark" className="hm-title">
          Home
        </h1>
        {stats && (
          <div
            data-testid="home-stats"
            role="group"
            aria-label="This year summary"
            className="hm-stats"
          >
            <span className="hm-stat">
              <b>{stats.shows}</b> <span>shows</span> this year
            </span>
            <span className="hm-stat">
              <b>{stats.venues}</b> <span>venues</span>
            </span>
            <span className="hm-stat">
              <b>{stats.artists}</b> <span>artists</span>
            </span>
          </div>
        )}
      </header>

      {showChecklist && (
        <GetStartedHub
          variant="card"
          onDismiss={dismiss}
          steps={checklistSteps}
        />
      )}

      {/* ── Next up ── */}
      {heroShow ? (
        (() => {
          const parts = toDateParts(heroShow.date);
          return (
            <section aria-label="Next up">
            <NextUpTicket
              show={{
                id: heroShow.id,
                headliner: getHeadliner(heroShow),
                headlinerId: getHeadlinerId(heroShow),
                support: getSupport(heroShow),
                supportPerformers: getSupportPerformers(heroShow),
                venue: heroShow.venue.name,
                venueId: heroShow.venue.id,
                city: [heroShow.venue.city, heroShow.venue.stateRegion]
                  .filter(Boolean)
                  .join(", "),
                seat: heroShow.seat ?? "",
                paid: heroShow.pricePaid ? parseFloat(heroShow.pricePaid) : 0,
                kind: heroShow.kind,
                dateLabel: `${LONG_DOW[parts.dow] ?? parts.dow}, ${parts.month} ${parts.day}`,
                dateYmd: heroShow.date,
                endDate: heroShow.endDate,
                countdown: countdownText(heroShow.date, heroShow.endDate),
                state: heroShow.state,
                attendance: heroShow.attendance,
                ticketStatus: heroShow.ticketStatus,
                headlinerImageUrl: getHeadlinerImageUrl(heroShow),
              }}
            />
            </section>
          );
        })()
      ) : (
        <section className="hm-section" aria-label="Next up">
          <EmptyState
            kind="shows"
            title="No upcoming shows"
            body="The next show you watch or have tickets for lands here, with the date, venue and countdown."
          />
        </section>
      )}

      {/* ── Also coming up ── */}
      {alsoUpcoming.length > 0 ? (
        <section className="hm-section" aria-labelledby="home-also-upcoming">
          <div className="hm-section__head">
            <h2 id="home-also-upcoming" className="hm-h2">
              Also coming up
            </h2>
            {seeAllUpcoming}
          </div>
          <div className="hm-upcoming">
            {alsoUpcoming.map((u) => {
              const parts = toDateParts(u.date);
              const headliner = getHeadliner(u);
              const headlinerId = getHeadlinerId(u);
              const hasTix = u.state === "ticketed";
              return (
                <div
                  key={u.id}
                  className="hm-card"
                  data-testid="upcoming-mini-card"
                  data-show-id={u.id}
                >
                  <Link
                    href={`/shows/${u.id}`}
                    className="hm-stretch"
                    aria-label={`${headliner}, ${parts.month} ${parts.day}`}
                  />
                  <div
                    className={`hm-card__date dbk-tone--${u.kind}`}
                    aria-hidden="true"
                  >
                    <span className="hm-card__month">{parts.month}</span>
                    <span className="hm-card__day">{parts.day}</span>
                  </div>
                  <div className="hm-card__main">
                    <div className="hm-card__title">
                      {headlinerId ? (
                        <Link
                          href={`/artists/${headlinerId}`}
                          className="hm-inline-link"
                          onClick={stop}
                        >
                          {headliner}
                        </Link>
                      ) : (
                        headliner
                      )}
                    </div>
                    <div className="hm-card__sub">
                      {kindLabel(u.kind)} at{" "}
                      <Link
                        href={`/venues/${u.venue.id}`}
                        className="hm-inline-link"
                        onClick={stop}
                      >
                        {u.venue.name}
                      </Link>
                    </div>
                  </div>
                  <div className="hm-card__side">
                    <div
                      className={`hm-card__state${hasTix ? " hm-card__state--ticketed" : ""}`}
                    >
                      {SHOW_STATE_LABELS[u.state]}
                    </div>
                    <div className="hm-card__when">{countdownText(u.date, u.endDate)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        seeAllUpcoming && <div className="hm-more--end">{seeAllUpcoming}</div>
      )}

      {/* ── Recently ── */}
      <section className="hm-section" aria-labelledby="home-recent">
        <div className="hm-section__head">
          <h2 id="home-recent" className="hm-h2">
            Recently
            {past.length > 0 && (
              <span className="hm-h2__aside">
                Last {recentShows.length} of {past.length}
              </span>
            )}
          </h2>
          <Link href="/shows?view=past" className="hm-more">
            Open in Shows
          </Link>
        </div>
        {recentShows.length > 0 ? (
          <div className="hm-rows">
            {recentShows.map((s, i) => {
              const parts = toDateParts(s.date);
              const headliner = getHeadliner(s);
              const headlinerId = getHeadlinerId(s);
              const support = getSupport(s);
              const supportPerformers = getSupportPerformers(s);
              const city = [s.venue.city, s.venue.stateRegion]
                .filter(Boolean)
                .join(", ");
              const label = monthLabels[i];
              return (
                <RowMenu
                  key={s.id}
                  label={headliner}
                  items={buildMenuItems(s as ShowForContextMenu)}
                >
                  <div
                    className="hm-row"
                    data-testid="recent-row"
                    data-show-id={s.id}
                  >
                    <Link
                      href={`/shows/${s.id}`}
                      className="hm-stretch"
                      aria-label={`${headliner}, ${parts.month} ${parts.day} ${parts.year}`}
                    />
                    <span className="hm-row__month" aria-hidden="true">
                      {label?.month}
                      {label?.year && <small>{label.year}</small>}
                    </span>
                    <span
                      className={`hm-row__tile dbk-tone--${s.kind}`}
                      aria-hidden="true"
                    >
                      <span className="hm-row__tile-month">{parts.month}</span>
                      <span className="hm-row__tile-day">{parts.day}</span>
                    </span>
                    <span className="hm-row__main">
                      <span className="hm-row__title">
                        {headlinerId ? (
                          <Link
                            href={`/artists/${headlinerId}`}
                            className="hm-inline-link"
                            onClick={stop}
                          >
                            {headliner}
                          </Link>
                        ) : (
                          headliner
                        )}
                      </span>
                      <span className="hm-row__sub">
                        {kindLabel(s.kind)} at{" "}
                        <Link
                          href={`/venues/${s.venue.id}`}
                          className="hm-inline-link"
                          onClick={stop}
                        >
                          {s.venue.name}
                        </Link>
                        {city ? `, ${city}` : ""}
                        {support.length > 0 && (
                          <>
                            {" · with "}
                            {support.map((name, j) => {
                              const id = supportPerformers.find(
                                (p) => p.name === name,
                              )?.id;
                              return (
                                <span key={`${name}-${j}`}>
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
                                  {j < support.length - 1 ? ", " : ""}
                                </span>
                              );
                            })}
                          </>
                        )}
                      </span>
                    </span>
                    <ChevronRight
                      size={20}
                      className="hm-row__chev"
                      aria-hidden="true"
                    />
                  </div>
                </RowMenu>
              );
            })}
          </div>
        ) : (
          <div className="hm-empty">
            <EmptyState
              kind="shows"
              title="No past shows"
              body="Shows you've been to land here the day after."
            />
          </div>
        )}
      </section>
      {showMenuPortal}
    </div>
  );
}
