"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronRight, Eye, MapPin, Ticket, WifiOff } from "lucide-react";
import { homeRowDate, homeRowDetail, homeSections, savedCopyLine } from "@showbook/shared";
import { useNow } from "@showbook/shared/hooks";
import { trpc } from "@/lib/trpc";
import { Button, EmptyState, RowMenu } from "@/components/design-system";
import { ShowHero } from "@/components/show-page/ShowHero";
import {
  GetStartedCard,
  useGetStartedDismissed,
  type GetStartedStep,
} from "@/components/home/GetStartedCard";
import { HomeRow } from "@/components/home/HomeRow";
import "@/components/home/home.css";
import { getHeadliner, getHeadlinerImageUrl } from "@/lib/show-accessors";
import { useOnline } from "@/lib/useOnline";
import {
  useShowContextMenu,
  type ShowForContextMenu,
} from "@/lib/useShowContextMenu";

function Skeleton() {
  return (
    <div className="hm-page" aria-busy="true">
      <h1 className="sr-only">Home</h1>
      <div className="hm-skel" style={{ height: 34, maxWidth: 160 }} />
      <div className="hm-skel" style={{ height: 210 }} />
      <div className="hm-lists">
        <div className="hm-skel" style={{ height: 240 }} />
        <div className="hm-skel" style={{ height: 240 }} />
      </div>
    </div>
  );
}

/** Nothing saved yet: one thing to do, and somewhere to look around. */
function FirstVisit() {
  return (
    <div className="hm-page" data-testid="home-empty-state">
      <h1 className="hm-title">Your logbook</h1>
      <div className="hm-first">
        <TicketFan />
        <h2>Remember every show</h2>
        <p>Start with a past favorite or see what’s coming up. Log as many shows as you like for free.</p>
        <Button href="/add" variant="accent">
          Add a show
        </Button>
        <Link href="/discover" className="hm-more">
          <Eye size={19} aria-hidden="true" />
          Explore shows
        </Link>
      </div>
    </div>
  );
}

/** Three tickets, the front one filled in. */
function TicketFan() {
  const ticket = "M8 0h54a8 8 0 0 1 8 8v36a7 7 0 0 0 0 14v34a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V58a7 7 0 0 0 0-14V8a8 8 0 0 1 8-8Z";
  return (
    <svg className="hm-first__art" viewBox="0 0 168 136" fill="none" aria-hidden="true">
      <g stroke="var(--control-line)" strokeWidth="2">
        <path d={ticket} transform="translate(14 32) rotate(-13 35 50)" />
        <path d={ticket} transform="translate(84 32) rotate(13 35 50)" />
      </g>
      <g transform="translate(49 18) rotate(-4 35 50)">
        <path d={ticket} fill="var(--accent)" />
        <path d="M14 24h34M14 37h24M14 84h22" stroke="var(--accent-text)" strokeWidth="3" strokeLinecap="round" />
        <path d="M10 66h50" stroke="var(--accent-text)" strokeWidth="2" strokeDasharray="5 4" />
      </g>
    </svg>
  );
}

function List({ title, more, children }: { title: string; more?: string; children: ReactNode }) {
  const id = `home-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section aria-labelledby={id}>
      <div className="hm-head">
        <h2 id={id} className="hm-h2">
          {title}
        </h2>
        {more && (
          <Link href={more} className="hm-more" aria-label={`See all: ${title}`}>
            See all
          </Link>
        )}
      </div>
      <div className="hm-rows">{children}</div>
    </section>
  );
}

export default function HomeView() {
  const { data: shows, isError, dataUpdatedAt, refetch } = trpc.shows.list.useQuery({});
  const { data: followedArtists } = trpc.performers.followed.useQuery();
  const { data: followedVenues } = trpc.venues.followed.useQuery();
  const { data: prefs } = trpc.preferences.get.useQuery();
  const { dismissed, dismiss } = useGetStartedDismissed();
  const { buildMenuItems, portal: showMenuPortal } =
    useShowContextMenu<ShowForContextMenu>();
  const now = useNow();
  const online = useOnline();

  // The sections depend on the time, which differs between the server and the
  // browser. Both first renders draw the skeleton, so they match.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const home = useMemo(() => homeSections(shows ?? [], now), [shows, now]);

  if (!shows && !isError) return <Skeleton />;
  if (!shows) {
    return (
      <div className="hm-page">
        <h1 className="sr-only">Home</h1>
        <EmptyState
          kind="error"
          title="Couldn’t load your shows"
          body="Your saved shows are safe. Check your connection and try again."
          action={
            <Button variant="accent" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }
  if (shows.length === 0) return <FirstVisit />;
  if (!mounted) return <Skeleton />;

  // The setup steps, each checked against live data, so one finished
  // elsewhere is ticked here. They stay until all are done or dismissed.
  const steps: GetStartedStep[] = [
    { id: "add", label: "Add your first show", done: true, href: "/add" },
    {
      id: "follow",
      label: "Follow an artist or venue",
      done: (followedArtists?.length ?? 0) > 0 || (followedVenues?.length ?? 0) > 0,
      href: "/discover",
    },
    {
      id: "region",
      label: "Set a home region",
      done: (prefs?.regions?.length ?? 0) > 0,
      href: "/discover?tab=regions",
    },
  ];
  const stepsKnown =
    followedArtists !== undefined && followedVenues !== undefined && prefs !== undefined;

  const { hero, heading, upcoming, recent, undated } = home;
  const row = (show: (typeof upcoming)[number], testId: string) => (
    <RowMenu key={show.id} quiet label={getHeadliner(show)} items={buildMenuItems(show as ShowForContextMenu)}>
      <HomeRow
        showId={show.id}
        kind={show.kind}
        state={show.state}
        attendance={show.attendance}
        title={getHeadliner(show)}
        date={homeRowDate(show)}
        detail={homeRowDetail(show)}
        testId={testId}
      />
    </RowMenu>
  );

  const tickets = hero?.show.ticketUrl;
  const openTickets = hero?.night.look === "night" && hero.show.state === "ticketed" && tickets;

  return (
    <div className="hm-page" data-testid="home-dashboard">
      <section className="hm-lead" aria-labelledby="home-heading">
        <div className="hm-head">
          <h1 id="home-heading" className="hm-title" data-testid="home-wordmark">
            {heading}
          </h1>
          <Link href="/shows" className="hm-more">
            <Ticket size={19} aria-hidden="true" />
            All shows
          </Link>
        </div>
        {hero ? (
          <>
            {!online && hero.night.look === "night" && (
              <div className="sp-strip" role="status" data-testid="home-offline">
                <WifiOff size={18} aria-hidden="true" />
                <b>{savedCopyLine(dataUpdatedAt, "offline", hero.show, now)}</b>
              </div>
            )}
            <div className="hm-next" data-testid="hero-card" data-show-id={hero.show.id}>
              <ShowHero
                watchStub
                show={hero.show}
                night={hero.night}
                title={getHeadliner(hero.show)}
                titleHref={`/shows/${hero.show.id}`}
                photo={getHeadlinerImageUrl(hero.show)}
                heading="h2"
                offline={!online}
                action={
                  openTickets ? (
                    <Button href={openTickets} target="_blank" rel="noopener noreferrer">
                      Open tickets
                      <ArrowUpRight size={18} aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button href={`/shows/${hero.show.id}`}>
                      Show details
                      <ChevronRight size={18} aria-hidden="true" />
                    </Button>
                  )
                }
              />
            </div>
            {hero.night.look === "night" && (
              <Link href={`/shows/${hero.show.id}`} className="hm-more hm-more--center">
                <MapPin size={19} aria-hidden="true" />
                Schedule, directions and entry
                <ChevronRight size={18} aria-hidden="true" />
              </Link>
            )}
          </>
        ) : (
          <EmptyState
            kind="shows"
            title="Nothing coming up"
            body="The next show you watch or have tickets for appears here."
            action={
              <Button href="/discover" variant="accent">
                Explore shows
              </Button>
            }
          />
        )}
      </section>

      <div className="hm-lists">
        {upcoming.length > 0 && (
          <List title="Coming up" more="/shows?view=upcoming">
            {upcoming.map((show) => row(show, "upcoming-mini-card"))}
          </List>
        )}
        {recent.length > 0 && (
          <List title="Recently" more="/shows?view=past">
            {recent.map((show) => row(show, "recent-row"))}
          </List>
        )}
        {undated.length > 0 && (
          <List title="No date yet">{undated.map((show) => row(show, "undated-row"))}</List>
        )}
      </div>

      {!dismissed && stepsKnown && steps.some((step) => !step.done) && (
        <GetStartedCard onDismiss={dismiss} steps={steps} />
      )}
      {showMenuPortal}
    </div>
  );
}
