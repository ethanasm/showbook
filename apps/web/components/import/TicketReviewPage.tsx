"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CircleCheck, CirclePlus, Clock3, Info, Mail, Pencil, StickyNote, X } from "lucide-react";
import {
  closedCopy,
  draftErrors,
  draftOf,
  editsOf,
  emailSays,
  hasAdds,
  IMPORT_WORDS,
  localIsoDate,
  movesShow,
  reviewCopy,
  reviewDetails,
  reviewHeader,
  reviewTime,
  showWhen,
  timeDetail,
  validateShowDate,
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
  // The saved show they say it is for, or "new" for none of them.
  const [choice, setChoice] = useState<string | null>(null);
  const [mode, setMode] = useState<"review" | "edit" | "time">("review");
  const heading = useRef<HTMLHeadingElement>(null);

  const query = trpc.emailForwarding.review.useQuery(
    { id, edits, ...(choice && { choice }) },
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
    // No answer doesn't mean it wasn't saved: look again.
    onError: () => void refresh(),
  });
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      void refresh();
      const show = review?.shows[0];
      router.replace(show ? `/shows/${show.id}` : IMPORT_HOME);
    },
    onError: () => void refresh(),
  });
  const busy = save.isPending || dismiss.isPending || query.isPlaceholderData;

  if (query.isPending) return <CenteredMessage>Opening your ticket…</CenteredMessage>;
  if (!review) {
    const showId = query.data && !query.data.open ? query.data.showId : null;
    const closed = closedCopy(query.data?.open === false ? query.data.status : undefined);
    const broken = query.error !== null && query.error.data?.code !== "NOT_FOUND";
    return (
      <div className="imp-page">
        <div className="imp-head">
          <h1>{broken ? "We couldn’t open this ticket" : closed.title}</h1>
          <p>{broken ? "It is still waiting, and your shows are unchanged." : closed.intro}</p>
        </div>
        <div className="imp-actions">
          {showId ? (
            <Button href={`/shows/${showId}`}>View show</Button>
          ) : broken ? (
            <Button onClick={() => void query.refetch()}>Try again</Button>
          ) : null}
          <Button variant="soft" href={IMPORT_HOME}>
            Ticket emails
          </Button>
        </div>
      </div>
    );
  }

  const decide = (next: string | null) => {
    save.reset();
    setChoice(next);
  };
  const change = (next: TicketDraftEdits) => {
    setEdits({ ...edits, ...next });
    save.reset();
    if (movesShow(next)) setChoice(null);
    setMode("review");
  };
  const picking = mode === "time" || (review.step === "time" && mode !== "edit");
  const copy = picking
    ? { title: "Which performance?", intro: mode === "time" ? "Check the start on your ticket." : reviewCopy(review).intro, notice: null, save: null }
    : mode === "edit"
      ? { title: "Edit ticket details", intro: IMPORT_WORDS.editIntro, notice: null, save: null }
      : reviewCopy(review);
  // The server saves this only if it is still what the page shows.
  const add = () =>
    save.mutate({
      ids: [id],
      edits: { [id]: edits },
      ...(choice && { choices: { [id]: choice } }),
      reviewed: { [id]: review.seen },
      clientToday: localIsoDate(),
    });
  const fills = hasAdds(review);
  // Nothing in it goes on the show, so what is saved is what there is to edit,
  // unless a correction to the ticket led here.
  const settled = review.step === "same" || (review.step === "differs" && !fills);
  // The saved show has its ticket, so this one can be turned down for good.
  const optional = fills && (review.step === "adds" || review.step === "differs");
  const saved = review.shows.length === 1 && !picking && review.step !== "which" ? review.shows[0]! : null;
  const note = saved?.notes ?? null;
  const otherTime = review.times.length > 1;
  const problem =
    save.error || dismiss.error
      ? IMPORT_WORDS.unsure
      : save.data?.missing
        ? "This ticket was added or dismissed somewhere else."
        : save.data?.changed
          ? IMPORT_WORDS.changed
          : save.data?.failed
            ? IMPORT_WORDS.failed
            : null;
  const back = () => {
    if (mode !== "review") setMode("review");
    else if (choice) decide(null);
    else router.push(IMPORT_HOME);
  };

  return (
    <div className="imp-page" data-testid="ticket-review" data-step={review.step}>
      <div className="imp-bar">
        <button
          type="button"
          className="imp-link imp-link--muted"
          onClick={back}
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
            <TimePicker review={review} busy={busy} onLater={() => router.push(IMPORT_HOME)} onPick={(time) => change({ time })} onOther={() => setMode("edit")} />
          ) : review.step === "date" ? (
            <DateForm busy={busy} onLater={() => router.push(IMPORT_HOME)} onSave={(date) => change({ date })} />
          ) : review.step === "which" ? (
            <ShowPicker review={review} busy={busy} onLater={() => router.push(IMPORT_HOME)} onPick={decide} />
          ) : (
            <>
              <Details
                title={settled ? IMPORT_WORDS.saved : IMPORT_WORDS.details}
                result={review.result}
                editHref={settled && saved && Object.keys(edits).length === 0 ? `/add?editId=${saved.id}` : undefined}
                disabled={query.isPlaceholderData}
                onEdit={() => setMode("edit")}
              />
              {review.conflicts && (
                <Note icon={<Mail size={19} aria-hidden="true" />} title={IMPORT_WORDS.inEmail}>
                  {emailSays(review.ticket)}
                </Note>
              )}
              {otherTime && (
                <button type="button" className="imp-link" disabled={query.isPlaceholderData} onClick={() => setMode("time")}>
                  <Clock3 size={18} aria-hidden="true" />
                  {IMPORT_WORDS.otherTime}
                </button>
              )}
              {saved && (settled || !(otherTime && saved.time)) && (
                <button type="button" className="imp-link" disabled={busy} onClick={() => decide("new")}>
                  <CirclePlus size={18} aria-hidden="true" />
                  {IMPORT_WORDS.different}
                </button>
              )}
              <div className="imp-actions">
                <Button
                  variant="soft"
                  disabled={busy}
                  onClick={() => (optional ? dismiss.mutate({ ids: [id] }) : router.push(IMPORT_HOME))}
                >
                  {optional ? "Skip" : IMPORT_WORDS.later}
                </Button>
                <Button variant="accent" disabled={busy} onClick={add}>
                  {save.isPending ? "Saving…" : copy.save}
                  {!save.isPending && <Check aria-hidden="true" />}
                </Button>
              </div>
            </>
          )}
          {problem && !busy && (
            <p className="imp-error" role="alert">
              {problem}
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
  result,
  title,
  onEdit,
  editHref,
  disabled,
}: {
  result: TicketReview["result"];
  title: string;
  onEdit: () => void;
  /** Where the saved show is edited, when that is what these are. */
  editHref?: string;
  disabled: boolean;
}) {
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
          <button type="button" className="imp-link" disabled={disabled} onClick={onEdit}>
            <Pencil size={17} aria-hidden="true" />
            {IMPORT_WORDS.edit}
          </button>
        )}
      </div>
      <dl className="imp-details">
        {reviewDetails(result).map(([label, value]) => (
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

interface PickerProps {
  review: TicketReview;
  busy: boolean;
  onPick: (value: string) => void;
  onLater: () => void;
}

/** Which saved show it is for. The page after it says what that would change. */
function ShowPicker({ review, busy, onPick, onLater }: PickerProps) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <>
      <fieldset className="imp-choices">
        <legend className="sr-only">Which show is it for?</legend>
        {review.shows.map((show) => (
          <Choice
            key={show.id}
            checked={picked === show.id}
            onPick={() => setPicked(show.id)}
            label={showWhen(show)}
            detail={[show.title, show.venueName, show.seat].filter(Boolean).join(", ")}
          />
        ))}
        <Choice checked={picked === "new"} onPick={() => setPicked("new")} label="None of these" detail="Add it as a separate show." />
      </fieldset>
      <div className="imp-actions">
        <Button variant="soft" onClick={onLater}>{IMPORT_WORDS.later}</Button>
        <Button variant="accent" disabled={!picked || busy} onClick={() => picked && onPick(picked)}>
          {IMPORT_WORDS.review}
        </Button>
      </div>
    </>
  );
}

/** Nothing is picked to start with: a guess here is a show at the wrong time. */
function TimePicker({ review, busy, onPick, onLater, onOther }: PickerProps & { onOther: () => void }) {
  const [time, setTime] = useState<string | null>(null);
  return (
    <>
      <fieldset className="imp-choices">
        <legend className="imp-choices__title">{showWhen({ date: review.ticket.date, time: null, timeZone: null })}</legend>
        {review.times.map((option) => (
          <Choice
            key={option.time}
            checked={time === option.time}
            onPick={() => setTime(option.time)}
            label={reviewTime(option.time, option.timeZone)}
            detail={timeDetail(review, option.time)}
          />
        ))}
      </fieldset>
      <button type="button" className="imp-link" disabled={busy} onClick={onOther}>
        <Clock3 size={18} aria-hidden="true" />
        {IMPORT_WORDS.unlistedTime}
      </button>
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
  // A second email can add to the ticket while this is open. Only what is typed here may win over that.
  const [opened] = useState(review);
  const [draft, setDraft] = useState<TicketDraft>(() => draftOf(opened));
  const [badTime, setBadTime] = useState(false);
  const [tried, setTried] = useState(false);
  const set = (key: keyof TicketDraft) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });
  const errors = draftErrors(draft);
  const shown = (key: keyof TicketDraft) => (tried ? errors[key] : undefined);
  return (
    <form
      className="imp-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        // The browser reports a half-typed time as an empty one.
        const half = e.currentTarget.querySelector<HTMLInputElement>('input[type="time"]')?.validity.badInput ?? false;
        setBadTime(half);
        if (!half && Object.keys(errors).length === 0) onSave(editsOf(opened, draft));
      }}
    >
      <div className="imp-form__pair">
        <Field label="Date" error={shown("date")}>
          <FieldInput type="date" value={draft.date} onChange={set("date")} />
        </Field>
        <Field label="Start, venue time" error={badTime ? IMPORT_WORDS.badTime : undefined}>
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
