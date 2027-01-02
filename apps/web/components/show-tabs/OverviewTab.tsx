"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarDays, ListMusic, Mail, MapPin, Pencil, Plus, Ticket } from "lucide-react";
import { type Attendance, countsAsSeen, ENTRY_WORDS, isVenuePlaceholder, newsRow, playsAt, presenterOf, SHOW_STATE_ACTIONS, SHOW_STATE_LABELS, type ShowNight } from "@showbook/shared";
import { Button } from "@/components/design-system";
import { DeliveryReminder, PrivateCalendarRow, ScheduleChange, useShowSchedule } from "@/components/schedule";
import { SaleCard } from "@/components/alerts/SaleCard";
import { UndatedCard } from "@/components/alerts/UndatedCard";
import { ShowPassCard } from "@/components/ShowPassCard";
import { MediaPhoto } from "@/components/media/MediaPhoto";
import { CardLine, CardLink, EntryRow, EveningCard, ForecastCard, ShowCard, ShowRowLink, type ShowEvening } from "@/components/show-page";
import "./show-tabs.css";

export interface OverviewLineupEntry {
  performerId: string;
  name: string;
  role: string;
  characterName?: string | null;
  sortOrder: number;
}

interface OverviewTabProps {
  show: ShowEvening & {
    kind: string;
    state: "past" | "ticketed" | "watching";
    ticketStatus?: "sold_out" | "cancelled" | null;
    attendance?: Attendance | null;
    ticketUrl: string | null;
    seat: string | null;
    pricePaid: string | null;
    ticketCount: number;
  };
  night: ShowNight;
  now: number;
  /** What is in the Notes tab, saved or on its way. */
  note: string;
  /** Empty when the one artist is already the page's title. */
  lineup: OverviewLineupEntry[];
  /** Songs played, in order, once the setlist is known. */
  songs: string[];
  /** Fan loyalty, for past concerts with a music service on. */
  music?: ReactNode;
  /** The first photo of the night, once there is one. */
  photo?: { id: string; urls: Record<string, string> } | null;
  onEditAttendance: () => void;
  onEditTicket: () => void;
  onEditPlan: () => void;
}

function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const second = words.length > 1 ? (words[1]?.[0] ?? "") : (words[0]?.[1] ?? "");
  return `${first}${second}`.toUpperCase() || "?";
}

const dollars = (amount: string) =>
  `$${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function LineupCard({ kind, lineup }: { kind: string; lineup: OverviewLineupEntry[] }) {
  if (lineup.length === 0) return null;
  return (
    <ShowCard title={kind === "theatre" ? "Cast" : "Lineup"} testId="lineup-card">
      <div className="sd-lineup">
        {lineup.map((entry) => (
          <Link key={entry.performerId} href={`/artists/${entry.performerId}`} className="sd-lineup__row">
            <span className={`sd-avatar dbk-tone--${kind}`} aria-hidden="true">
              {initials(entry.name)}
            </span>
            <span className="sd-lineup__text">
              <span className="sd-lineup__name">{entry.name}</span>
              <span className="sd-lineup__role">
                {entry.characterName ? `as ${entry.characterName}` : entry.role.charAt(0).toUpperCase() + entry.role.slice(1)}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </ShowCard>
  );
}

/**
 * The Overview tab: what matters at this point in the show's life, and nothing
 * else. One column, two from 900 up. What else there is to do sits in the
 * page's "Show options".
 */
export function OverviewTab({ show, night, now, note, lineup, songs, music, photo, onEditAttendance, onEditTicket, onEditPlan }: OverviewTabProps) {
  // What changed takes the main column, and the ticket goes beside it.
  const changed = Boolean(useShowSchedule(show.id)?.change);
  const notesHref = `/shows/${show.id}?tab=notes`;
  const city = isVenuePlaceholder(show.venue.city) ? null : show.venue.city;
  const noteCard = (
    <ShowCard
      title="Private note"
      testId="note-card"
      action={
        <CardLink href={notesHref} icon={note ? <Pencil aria-hidden="true" /> : <Plus aria-hidden="true" />}>
          {note ? "Edit" : "Add"}
        </CardLink>
      }
    >
      {note && <p className="sp-note">{note}</p>}
    </ShowCard>
  );
  const venueRow = (
    <ShowRowLink
      icon={<MapPin size={20} />}
      title={show.venue.name}
      sub={[presenterOf(show) && "Presenter", city].filter(Boolean).join(" · ") || undefined}
      href={`/venues/${show.venue.id}`}
      testId="venue-row"
    />
  );
  const lineupCard = <LineupCard kind={show.kind} lineup={lineup} />;
  const newsRows = (news: typeof show.news) =>
    news.map((n) => <ShowRowLink key={n.id} icon={<Mail size={20} />} {...newsRow(n)} href={`/add/news/${n.id}`} testId="news-row" />);

  if (night.phase === "past" || night.phase === "wrap") {
    return (
      <div className="sp-pair">
        <div className="sp-pile">
          <ShowCard
            title={night.phase === "wrap" ? "After the show" : (night.tag ?? SHOW_STATE_LABELS.past)}
            testId="after-card"
            action={
              night.phase === "past" && (show.attendance || show.ticketStatus !== "cancelled") && (
                <CardLink onClick={onEditAttendance} testId="attendance-change">
                  Change<span className="sr-only"> attendance</span>
                </CardLink>
              )
            }
          >
            {photo && (
              <Link href={`/shows/${show.id}?tab=media`} className="sp-memory-photo" aria-label="Photos and videos">
                <MediaPhoto assetId={photo.id} urls={photo.urls} />
              </Link>
            )}
            {note && <p className="sp-note">{note}</p>}
            {countsAsSeen(show) && (
              <Button variant="accent" href={`/shows/${show.id}/memory`} data-testid="add-memory">
                <Plus size={20} aria-hidden="true" />
                Add a memory
              </Button>
            )}
          </ShowCard>
          {songs.length > 0 && (
            <ShowCard title="Actual setlist" testId="setlist-preview">
              <p className="sp-small">{songs.slice(0, 3).map((song, i) => `${i + 1}. ${song}`).join(" · ")}</p>
              <CardLink href={`/shows/${show.id}?tab=setlist`} icon={<ListMusic aria-hidden="true" />}>
                See all songs
              </CardLink>
            </ShowCard>
          )}
          {lineupCard}
          {music && countsAsSeen(show) && <ShowCard title="Show shape">{music}</ShowCard>}
        </div>
        <div className="sp-pile">
          <ShowCard title="Your visit" testId="visit-card">
            <div>
              <CardLine label="Venue">{[playsAt(show), city].filter(Boolean).join(" · ")}</CardLine>
              {show.seat && <CardLine label="Seat">{show.seat}</CardLine>}
              {show.ticketCount > 1 && <CardLine label="Tickets">{show.ticketCount}</CardLine>}
              {show.pricePaid && <CardLine label="Paid">{dollars(show.pricePaid)}</CardLine>}
            </div>
          </ShowCard>
          <ShowPassCard showId={show.id} date={show.date} over={night.phase === "past"} />
        </div>
      </div>
    );
  }

  if (night.look === "night") {
    return (
      <div className="sp-pair">
        <div className="sp-pile">
          <ScheduleChange showId={show.id} />
          <EveningCard show={show} now={now} onEdit={onEditPlan} />
          <ForecastCard show={show} now={now} />
          {lineupCard}
        </div>
        <div className="sp-pile">
          <p className="sp-small">Saved plan only. Present your official ticket for entry.</p>
          {/* Until the show starts, what is left to sort out. */}
          <div className="sp-rows">
            {newsRows(show.news.filter((n) => n.update.kind === "change"))}
            {night.phase === "today" && show.takesVenueEmail && !show.clock?.doors && !show.news.some((n) => n.update.kind === "info") && (
              <ShowRowLink
                icon={<Mail size={20} />}
                title={ENTRY_WORDS.email}
                sub={ENTRY_WORDS.emailSub}
                href="/preferences#email-forwarding"
                testId="add-venue-email"
              />
            )}
            {night.phase === "today" && <EntryRow ticketUrl={show.ticketUrl} />}
          </div>
          {noteCard}
          <ShowPassCard showId={show.id} date={show.date} over={false} />
        </div>
      </div>
    );
  }

  const stopped = night.look === "archive";
  const watch = (
    <ShowCard title="Your watch" testId="watch-card">
      {!stopped && <p>{night.lead}</p>}
      {show.ticketUrl && !stopped ? (
        <Button href={show.ticketUrl} target="_blank" rel="noopener noreferrer" variant="accent" data-testid="action-open-tickets">
          Official booking
          <ArrowUpRight size={18} aria-hidden="true" />
        </Button>
      ) : (
        <p className="sp-small">{stopped ? "This show isn't going ahead as planned." : "Check the venue for tickets."}</p>
      )}
    </ShowCard>
  );
  const ticket = (
    <ShowCard
      title="Ticket details"
      testId="ticket-card"
      action={
        !stopped && (
          <CardLink onClick={onEditTicket} icon={<Pencil aria-hidden="true" />} testId="edit-ticket">
            Edit
          </CardLink>
        )
      }
    >
      <div>
        {stopped && show.seat && <CardLine label="Seat">{show.seat}</CardLine>}
        <CardLine label="Tickets">{show.ticketCount}</CardLine>
        {show.pricePaid && <CardLine label="Total paid">{dollars(show.pricePaid)} USD</CardLine>}
      </div>
      {!stopped && <p className="sp-small">Saved plan only. Bring your official ticket for entry.</p>}
      <DeliveryReminder showId={show.id} />
    </ShowCard>
  );
  return (
    <div className="sp-pair">
      <div className="sp-pile">
        <ScheduleChange showId={show.id} />
        {show.state === "watching" ? (
          stopped ? (
            watch
          ) : !show.date ? (
            <UndatedCard showId={show.id}>{watch}</UndatedCard>
          ) : (
            <SaleCard showId={show.id} lead={night.lead}>{watch}</SaleCard>
          )
        ) : (
          !changed && ticket
        )}
        {noteCard}
        {!changed && lineupCard}
      </div>
      <div className="sp-pile">
        {changed && show.state !== "watching" && ticket}
        <div className="sp-rows">
          {newsRows(show.news)}
          <PrivateCalendarRow showId={show.id}>
            {show.date && !stopped && (
              <ShowRowLink
                icon={<CalendarDays size={20} />}
                title="Add to calendar"
                sub="Download this show"
                href={`/api/shows/${show.id}/ical`}
                testId="add-to-calendar"
              />
            )}
          </PrivateCalendarRow>
          {venueRow}
          {show.state === "watching" && !stopped && (
            <ShowRowLink
              icon={<Ticket size={20} />}
              title={SHOW_STATE_ACTIONS.ticketed}
              sub="Add your seats and price"
              onClick={onEditTicket}
              testId="have-tickets-row"
            />
          )}
        </div>
        <ShowPassCard showId={show.id} date={show.date} over={night.phase === "cancelled"} />
        {changed && lineupCard}
      </div>
    </div>
  );
}
