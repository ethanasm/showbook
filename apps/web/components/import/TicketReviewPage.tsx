"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CircleCheck, Clock3, Info, Mail, Pencil, StickyNote, X } from "lucide-react";
import {
  draftOf,
  editsOf,
  IMPORT_WORDS,
  localIsoDate,
  reviewCopy,
  reviewHeader,
  reviewPrice,
  reviewTime,
  showWhen,
  validatePricePaid,
  validateShowDate,
  validateTicketCount,
  type TicketDraft,
  type TicketDraftEdits,
  type TicketReview,
} from "@showbook/shared";
import { Button, CenteredMessage, Field, FieldInput } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { ImportTicketCard } from "./ImportTicketCard";
import "./import.css";

/** Where the review is left for: the tickets that are waiting, and how to send more. */
export const IMPORT_HOME = "/preferences#email-forwarding";

/**
 * One forwarded ticket: what it says, which show it is for and what adding it
 * changes. Nothing is saved before the button says so. Phone twin:
 * `apps/mobile/app/integrations/ticket/[id].tsx`.
 */
export function TicketReviewPage({ id }: { id: string }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const refreshCounts = useInvalidateSidebarCounts();
  const [edits, setEdits] = useState<TicketDraftEdits>({});
  // "It's this one", or "none of these", for a ticket that could be for several.
  const [choice, setChoice] = useState<string | null>(null);
  const [mode, setMode] = useState<"review" | "edit" | "time">("review");
  const heading = useRef<HTMLHeadingElement>(null);

  const query = trpc.emailForwarding.review.useQuery(
    { id, edits },
    // The ticket stays on screen while the answer to a change is fetched.
    { placeholderData: (before) => before, retry: false, refetchOnWindowFocus: true },
  );
  const review = query.data?.open ? query.data : null;
  const step = review?.step;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step, mode]);

  const refresh = () =>
    Promise.all([
      utils.emailForwarding.pending.invalidate(),
      utils.emailForwarding.pendingCount.invalidate(),
      utils.emailForwarding.review.invalidate(),
      utils.shows.invalidate(),
      refreshCounts(),
    ]);
  const save = trpc.emailForwarding.importTickets.useMutation({
    onSuccess: (result) => {
      void refresh();
      const showId = result.showIds[id];
      if (showId) router.replace(`/shows/${showId}`);
    },
  });
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      void refresh();
      const show = review?.shows[0];
      router.replace(show ? `/shows/${show.id}` : IMPORT_HOME);
    },
  });
  const busy = save.isPending || dismiss.isPending || query.isPlaceholderData;

  if (query.isPending) return <CenteredMessage>Opening your ticket…</CenteredMessage>;
  if (!review) {
    const showId = query.data && !query.data.open ? query.data.showId : null;
    return (
      <div className="imp-page">
        <div className="imp-head">
          <h1>{query.error && query.error.data?.code !== "NOT_FOUND" ? "We couldn’t open this ticket" : IMPORT_WORDS.closed}</h1>
          <p>Your saved shows are unchanged.</p>
        </div>
        <div className="imp-actions">
          {showId ? (
            <Button href={`/shows/${showId}`}>View show</Button>
          ) : query.error && query.error.data?.code !== "NOT_FOUND" ? (
            <Button onClick={() => void query.refetch()}>Try again</Button>
          ) : null}
          <Button variant="soft" href={IMPORT_HOME}>
            Ticket emails
          </Button>
        </div>
      </div>
    );
  }

  const change = (next: TicketDraftEdits) => {
    setEdits({ ...edits, ...next });
    setChoice(null);
    setMode("review");
  };
  const picking = mode === "time" || review.step === "time";
  const copy = picking
    ? { title: "Which performance?", intro: mode === "time" ? "Check the start on your ticket." : reviewCopy(review).intro, notice: null, save: null }
    : mode === "edit"
      ? { title: "Edit ticket details", intro: "Only what Showbook saves changes. Your ticket stays as issued.", notice: null, save: null }
      : reviewCopy(review);
  const add = (chosen?: string) =>
    save.mutate({
      ids: [id],
      edits: { [id]: edits },
      ...(chosen && { choices: { [id]: chosen } }),
      clientToday: localIsoDate(),
    });
  // Nothing in it goes on the show, so there is nothing to add.
  const settled = review.step === "same" || review.step === "differs";
  const saved = review.shows.length === 1 && !picking && review.step !== "which" ? review.shows[0]! : null;
  const note = saved?.notes ?? null;
  const failed = (save.data?.failed ?? 0) > 0 || save.error || dismiss.error;
  const gone = (save.data?.missing ?? 0) > 0;

  return (
    <div className="imp-page" data-testid="ticket-review" data-step={review.step}>
      <div className="imp-bar">
        <button
          type="button"
          className="imp-link imp-link--muted"
          onClick={() => (mode === "review" ? router.push(IMPORT_HOME) : setMode("review"))}
        >
          <ArrowLeft size={18} aria-hidden="true" />
          Back
        </button>
        <Button variant="soft" size="sm" href="/add" aria-label="Close" icon={<X aria-hidden="true" />} />
      </div>
      <header className="imp-head">
        <h1 ref={heading} tabIndex={-1}>{copy.title}</h1>
        <p>{copy.intro}</p>
      </header>

      <div className="imp-cols">
        <div className="imp-side">
          <ImportTicketCard {...reviewHeader(picking ? { ...review, step: "time" } : review)} kind={saved?.kind ?? review.ticket.kind} />
          <div className="imp-source">
            <span className="imp-source__icon">
              <Mail size={21} aria-hidden="true" />
            </span>
            <div>
              <strong>{IMPORT_WORDS.source}</strong>
              <span>
                Received {new Date(review.receivedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
            </div>
          </div>
          {note && (
            <Note icon={<StickyNote size={19} aria-hidden="true" />} title={IMPORT_WORDS.note}>
              {note}
            </Note>
          )}
        </div>

        <div className="imp-box">
          {copy.notice && (
            <Note
              tone={copy.notice.tone}
              icon={copy.notice.tone === "ok" ? <CircleCheck size={20} aria-hidden="true" /> : <Info size={20} aria-hidden="true" />}
              title={copy.notice.title}
            >
              {copy.notice.text}
            </Note>
          )}

          {mode === "edit" ? (
            <EditForm review={review} onCancel={() => setMode("review")} onSave={change} />
          ) : picking ? (
            <TimePicker review={review} busy={busy} onLater={() => router.push(IMPORT_HOME)} onPick={(time) => change({ time })} />
          ) : review.step === "date" ? (
            <DateForm busy={busy} onLater={() => router.push(IMPORT_HOME)} onSave={(date) => change({ date })} />
          ) : review.step === "which" ? (
            <>
              <fieldset className="imp-choices">
                <legend className="sr-only">Which show is it for?</legend>
                {review.shows.map((show) => (
                  <Choice
                    key={show.id}
                    checked={choice === show.id}
                    onPick={() => setChoice(show.id)}
                    label={showWhen(show)}
                    detail={[show.title, show.venueName, show.seat].filter(Boolean).join(", ")}
                  />
                ))}
                <Choice
                  checked={choice === "new"}
                  onPick={() => setChoice("new")}
                  label="None of these"
                  detail="Add it as a separate show."
                />
              </fieldset>
              <Details review={review} onEdit={() => setMode("edit")} />
              <div className="imp-actions">
                <Button variant="soft" href={IMPORT_HOME}>
                  {IMPORT_WORDS.later}
                </Button>
                <Button variant="accent" disabled={!choice || busy} onClick={() => choice && add(choice)}>
                  {save.isPending ? "Saving…" : "Save ticket"}
                </Button>
              </div>
            </>
          ) : (
            <>
              {settled && saved ? (
                <Details
                  title={IMPORT_WORDS.saved}
                  review={{ ...review, ticket: { ...review.ticket, seat: saved.seat, price: saved.pricePaid, ticketCount: saved.ticketCount } }}
                  editHref={`/add?editId=${saved.id}`}
                />
              ) : (
                <Details review={review} onEdit={() => setMode("edit")} />
              )}
              {review.step === "differs" && (
                <Note icon={<Mail size={19} aria-hidden="true" />} title="In the email">
                  {[
                    review.ticket.seat,
                    review.ticket.ticketCount && `${review.ticket.ticketCount} tickets`,
                    review.ticket.price && reviewPrice(review.ticket.price),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </Note>
              )}
              {review.times.length > 1 && (
                <button type="button" className="imp-link" onClick={() => setMode("time")}>
                  <Clock3 size={18} aria-hidden="true" />
                  {settled ? IMPORT_WORDS.different : IMPORT_WORDS.otherTime}
                </button>
              )}
              <div className="imp-actions">
                <Button
                  variant="soft"
                  disabled={busy}
                  onClick={() => (review.step === "adds" ? dismiss.mutate({ ids: [id] }) : router.push(IMPORT_HOME))}
                >
                  {review.step === "adds" ? "Skip" : IMPORT_WORDS.later}
                </Button>
                <Button
                  variant="accent"
                  disabled={busy}
                  onClick={() => (settled ? dismiss.mutate({ ids: [id] }) : add())}
                >
                  {save.isPending ? "Saving…" : copy.save}
                  {!save.isPending && <Check aria-hidden="true" />}
                </Button>
              </div>
            </>
          )}
          {(failed || gone) && (
            <p className="imp-error" role="alert">
              {gone ? "This ticket was added or dismissed somewhere else." : "That didn’t save. Nothing changed. Try again."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Note({ icon, title, tone, children }: { icon: ReactNode; title: string; tone?: "ok" | "check"; children: ReactNode }) {
  return (
    <div className={`imp-note${tone ? ` imp-note--${tone}` : ""}`}>
      {icon}
      <div>
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </div>
  );
}

function Details({
  review: { ticket },
  title = IMPORT_WORDS.details,
  onEdit,
  editHref,
}: {
  review: TicketReview;
  title?: string;
  onEdit?: () => void;
  editHref?: string;
}) {
  const rows: [string, string][] = [
    ["Seat", ticket.seat ?? "Not given"],
    ["Tickets", String(ticket.ticketCount ?? 1)],
    ["Total paid", ticket.price ? reviewPrice(ticket.price) : "Unknown"],
  ];
  return (
    <section aria-label={title}>
      <div className="imp-details__head">
        <h2>{title}</h2>
        {editHref ? (
          <a className="imp-link" href={editHref}>
            <Pencil size={17} aria-hidden="true" />
            {IMPORT_WORDS.edit}
          </a>
        ) : (
          <button type="button" className="imp-link" onClick={onEdit}>
            <Pencil size={17} aria-hidden="true" />
            {IMPORT_WORDS.edit}
          </button>
        )}
      </div>
      <dl className="imp-details">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Choice({ checked, onPick, label, detail }: { checked: boolean; onPick: () => void; label: string; detail?: string }) {
  return (
    <label className={`imp-choice${checked ? " imp-choice--on" : ""}`}>
      <input type="radio" name="import-choice" checked={checked} onChange={onPick} />
      <span>
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </span>
    </label>
  );
}

/** Nothing is picked to start with: a guess here is a show at the wrong time. */
function TimePicker({ review, busy, onPick, onLater }: { review: TicketReview; busy: boolean; onPick: (time: string) => void; onLater: () => void }) {
  const [time, setTime] = useState<string | null>(null);
  const savedAt = (at: string) => [...review.shows, ...review.others].find((show) => show.time === at);
  return (
    <>
      <fieldset className="imp-choices">
        <legend className="imp-choices__title">{showWhen({ date: review.ticket.date, time: null, timeZone: null })}</legend>
        {review.times.map((option) => {
          const show = savedAt(option.time);
          return (
            <Choice
              key={option.time}
              checked={time === option.time}
              onPick={() => setTime(option.time)}
              label={reviewTime(option.time, option.timeZone)}
              detail={show ? (show.state === "watching" ? "The show you’re watching" : "Already in your shows") : "A separate show"}
            />
          );
        })}
      </fieldset>
      <div className="imp-actions">
        <Button variant="soft" onClick={onLater}>{IMPORT_WORDS.later}</Button>
        <Button variant="accent" disabled={!time || busy} onClick={() => time && onPick(time)}>
          {IMPORT_WORDS.review}
        </Button>
      </div>
    </>
  );
}

function DateForm({ busy, onSave, onLater }: { busy: boolean; onSave: (date: string) => void; onLater: () => void }) {
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | undefined>();
  return (
    <form
      className="imp-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const problem = date ? validateShowDate(date) : "Enter the date, or decide later.";
        setError(problem ?? undefined);
        if (!problem) onSave(date);
      }}
    >
      <Field label="Date of the show" error={error}>
        <FieldInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="imp-actions">
        <Button variant="soft" onClick={onLater}>{IMPORT_WORDS.later}</Button>
        <Button variant="accent" type="submit" disabled={busy}>{IMPORT_WORDS.review}</Button>
      </div>
    </form>
  );
}

function EditForm({ review, onSave, onCancel }: { review: TicketReview; onSave: (edits: TicketDraftEdits) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<TicketDraft>(() => draftOf(review));
  const [tried, setTried] = useState(false);
  const set = (key: keyof TicketDraft) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });
  const errors = {
    date: draft.date ? validateShowDate(draft.date) : "Enter a date.",
    ticketCount: validateTicketCount(draft.ticketCount),
    price: validatePricePaid(draft.price),
  };
  const shown = (key: keyof typeof errors) => (tried ? (errors[key] ?? undefined) : undefined);
  return (
    <form
      className="imp-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!Object.values(errors).some(Boolean)) onSave(editsOf(review, draft));
      }}
    >
      <div className="imp-form__pair">
        <Field label="Date" error={shown("date")}>
          <FieldInput type="date" value={draft.date} onChange={set("date")} />
        </Field>
        <Field label="Start, venue time">
          <FieldInput type="time" value={draft.time} onChange={set("time")} />
        </Field>
      </div>
      <Field label="Seat">
        <FieldInput value={draft.seat} maxLength={200} onChange={set("seat")} />
      </Field>
      <div className="imp-form__pair">
        <Field label="Tickets" error={shown("ticketCount")}>
          <FieldInput inputMode="numeric" value={draft.ticketCount} onChange={set("ticketCount")} />
        </Field>
        <Field label="Total paid for all" error={shown("price")}>
          <FieldInput inputMode="decimal" placeholder="Unknown" value={draft.price} onChange={set("price")} />
        </Field>
      </div>
      <div className="imp-actions">
        <Button variant="soft" onClick={onCancel}>Cancel</Button>
        <Button variant="accent" type="submit">Review changes</Button>
      </div>
    </form>
  );
}
