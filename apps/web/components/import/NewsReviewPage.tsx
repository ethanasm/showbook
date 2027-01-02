"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Check, Copy, Eye, EyeOff, Lock, Mail, StickyNote, X } from "lucide-react";
import {
  closedCopy,
  doorsCopy,
  doorsPicked,
  doorsToChoose,
  IMPORT_WORDS,
  NEWS_WORDS,
  newsCopy,
  newsDetails,
  newsHeader,
  newsLabel,
  newsLink,
  newsShowLabel,
  reviewTime,
  savedEntrance,
} from "@showbook/shared";
import { Button, CenteredMessage, Field, FieldInput } from "@/components/design-system";
import { backToEmails, backToForm } from "@/lib/add-steps";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Choice, Note, Source } from "./ImportParts";
import { ImportTicketCard } from "./ImportTicketCard";
import "./import.css";

type Pick = "fresh" | "kept" | "own" | null;

/**
 * News from a forwarded email: a presale and its code, a venue's message, or a
 * change of plans. Nothing goes on the show before the button says so. Phone
 * twin: `apps/mobile/app/integrations/news/[id].tsx`.
 */
export function NewsReviewPage({ id }: { id: string }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const refreshCounts = useInvalidateSidebarCounts();
  const [showId, setShowId] = useState<string | undefined>();
  const [picked, setPicked] = useState<string | null>(null);
  const [doors, setDoors] = useState<Pick>(null);
  const [ownDoors, setOwnDoors] = useState("");
  const [entrance, setEntrance] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const query = trpc.emailForwarding.news.useQuery({ id, showId }, { placeholderData: (before) => before, retry: false });
  const review = query.data?.open ? query.data : null;
  const step = review?.step;
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  const refresh = () => Promise.all([utils.emailForwarding.invalidate(), utils.shows.invalidate(), utils.schedule.invalidate(), refreshCounts()]);
  const leave = () => {
    void refresh();
    if (review?.show) router.replace(`/shows/${review.show.id}`);
    else backToEmails(router, true);
  };
  const save = trpc.emailForwarding.saveNews.useMutation({ onSuccess: leave, onError: () => void refresh() });
  const drop = trpc.emailForwarding.dropNews.useMutation({ onSuccess: leave, onError: () => void refresh() });
  const busy = save.isPending || drop.isPending || query.isPlaceholderData;

  if (query.isPending) return <CenteredMessage>Opening your email…</CenteredMessage>;
  if (!review) {
    const closed = closedCopy(undefined);
    const broken = query.error !== null && query.error.data?.code !== "NOT_FOUND";
    return (
      <div className="imp-page">
        <div className="imp-head">
          <h1>{broken ? "We couldn’t open this email" : "This email was already taken care of"}</h1>
          <p>{broken ? "It is still waiting, and your shows are unchanged." : closed.intro}</p>
        </div>
        <div className="imp-actions">
          {broken && <Button onClick={() => void query.refetch()}>Try again</Button>}
          <Button variant="soft" onClick={() => backToEmails(router)}>Ticket emails</Button>
        </div>
      </div>
    );
  }

  const { update, show } = review;
  const copy = newsCopy(review);
  const choice = step === "save" ? doorsToChoose(review) : null;
  const settled = choice ? doorsPicked(doors, choice, ownDoors) : undefined;
  const words = choice && doorsCopy(choice, show);
  // The entrance can be corrected where the plan is being changed.
  const entry = update.kind === "info" && copy.save === "Update plan";
  const door = entrance ?? (update.kind === "info" ? update.entrance : null) ?? review.current.entrance ?? "";
  const link = newsLink(update);
  const rows = newsDetails(entry ? { ...review, update: { ...update, doors: choice ? null : update.doors, entrance: null } } : review);
  const problem = save.error?.data?.code === "CONFLICT" ? NEWS_WORDS.gone : save.error || drop.error ? NEWS_WORDS.lost : null;
  const submit = () => {
    setTried(true);
    if (!show || (choice && !settled)) return;
    save.mutate({ id, showId: show.id, ...(choice && { doors: settled }), ...(entry && { entrance: door }) });
  };

  return (
    <div className="imp-page" data-testid="news-review" data-step={review.step}>
      <div className="imp-bar">
        <button type="button" className="imp-link imp-link--muted" onClick={() => (showId ? setShowId(undefined) : backToEmails(router))}>
          <ArrowLeft size={18} aria-hidden="true" />
          Back
        </button>
        <Button variant="soft" size="sm" onClick={() => backToForm(router, 3)} aria-label="Close" icon={<X aria-hidden="true" />} />
      </div>
      <header className="imp-head">
        <h1 ref={heading} tabIndex={-1}>{copy.title}</h1>
        <p>{copy.intro}</p>
      </header>

      <div className="imp-cols">
        <div className="imp-side">
          <ImportTicketCard {...newsHeader(review)} kind={show?.kind ?? null} />
          {update.kind === "sale" && update.hasCode ? (
            <Source icon={<Lock size={21} aria-hidden="true" />} title={NEWS_WORDS.private}>{NEWS_WORDS.privateText}</Source>
          ) : (
            <Source icon={<Mail size={21} aria-hidden="true" />} title={IMPORT_WORDS.source}>
              {update.from ? `From ${update.from}, received ` : "Received "}
              {new Date(review.receivedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </Source>
          )}
          {show?.notes && (
            <Note icon={<StickyNote size={19} aria-hidden="true" />} title={IMPORT_WORDS.note}>{show.notes}</Note>
          )}
        </div>

        <div className="imp-box">
          {step === "which" ? (
            <fieldset className="imp-choices">
              <legend className="sr-only">Which show is this about?</legend>
              {review.choices.map((option) => (
                <Choice key={option.id} checked={picked === option.id} onPick={() => setPicked(option.id)} {...newsShowLabel(option)} />
              ))}
            </fieldset>
          ) : (
            <>
              <div className="imp-news">
                <h2>{words?.title ?? (update.kind === "sale" ? (update.program ?? newsLabel(update)) : "From the email")}</h2>
                {words && <p>{words.text}</p>}
              </div>
              {rows.length > 0 && (
                <dl className="imp-details imp-details--plain">
                  {rows.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {choice && (
                <fieldset className="imp-choices">
                  <legend className="sr-only">When do doors open?</legend>
                  <Choice checked={doors === "fresh"} onPick={() => setDoors("fresh")} label={reviewTime(choice.fresh, show?.timeZone ?? null)} detail="New time from the email" />
                  <Choice checked={doors === "kept"} onPick={() => setDoors("kept")} label={reviewTime(choice.kept, show?.timeZone ?? null)} detail="Keep your saved time" />
                  <Choice checked={doors === "own"} onPick={() => setDoors("own")} label="Enter a correction" detail="Use your own doors time" />
                </fieldset>
              )}
              {choice && doors === "own" && (
                <Field label={NEWS_WORDS.ownDoors} error={tried && !settled ? NEWS_WORDS.badDoors : undefined}>
                  <FieldInput type="time" value={ownDoors} onChange={(e) => setOwnDoors(e.target.value)} />
                </Field>
              )}
              {entry && (
                <Field label={NEWS_WORDS.entrance} hint={savedEntrance(review)}>
                  <FieldInput value={door} maxLength={100} onChange={(e) => setEntrance(e.target.value)} />
                </Field>
              )}
              {update.kind === "info" && update.instructions.length > 0 && (
                <ul className="imp-lines">
                  {update.instructions.map((line) => <li key={line}>{line}</li>)}
                </ul>
              )}
              {link && (
                <a className="imp-link" href={update.link!} target="_blank" rel="noreferrer noopener">
                  <ArrowUpRight size={18} aria-hidden="true" />
                  {link}
                </a>
              )}
              {update.kind === "sale" && update.hasCode && step !== "ended" && step !== "bought" && <PresaleCode id={id} />}
            </>
          )}

          <div className="imp-actions">
            {step === "which" ? (
              <>
                <Button variant="soft" disabled={busy} onClick={() => drop.mutate({ id })}>Skip</Button>
                <Button variant="accent" disabled={!picked || busy} onClick={() => picked && setShowId(picked)}>Continue</Button>
              </>
            ) : step === "none" ? (
              <>
                <Button variant="soft" disabled={busy} onClick={() => drop.mutate({ id })}>Skip</Button>
                <Button variant="accent" href="/add">Add the show</Button>
              </>
            ) : copy.save ? (
              <>
                <Button variant="soft" disabled={busy} onClick={() => drop.mutate({ id })}>Skip</Button>
                <Button variant="accent" disabled={busy || (choice !== null && !doors)} onClick={submit}>
                  {save.isPending ? "Saving…" : copy.save}
                  {!save.isPending && (update.kind === "sale" ? <Lock aria-hidden="true" /> : <Check aria-hidden="true" />)}
                </Button>
              </>
            ) : update.kind === "change" && step === "save" ? (
              <>
                <Button variant="soft" disabled={busy} onClick={() => drop.mutate({ id })}>Done</Button>
                <Button variant="accent" href={`/add?editId=${show!.id}`}>Edit my show</Button>
              </>
            ) : review.saved && step === "save" ? (
              <>
                <Button variant="soft" disabled={busy} onClick={() => drop.mutate({ id })}>Remove</Button>
                <Button variant="accent" href={`/shows/${show!.id}`}>View show</Button>
              </>
            ) : (
              <Button variant="accent" disabled={busy} onClick={() => drop.mutate({ id })}>Done</Button>
            )}
          </div>
          {problem && !busy && <p className="imp-error" role="alert">{problem}</p>}
        </div>
      </div>
    </div>
  );
}

/** The code is only fetched when it is asked for, and forgotten when the page is left. */
function PresaleCode({ id }: { id: string }) {
  const [code, setCode] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const reveal = trpc.emailForwarding.revealCode.useMutation({ gcTime: 0 });
  const get = async () => code ?? (await reveal.mutateAsync({ id })).code;
  const copy = async () => {
    try {
      const value = await get();
      if (value) await navigator.clipboard.writeText(value);
      setSaid(value ? "Copied" : "This code is gone. The sale is over.");
    } catch {
      setSaid("That didn’t work. Reveal the code and copy it yourself.");
    }
  };
  const toggle = async () => {
    setSaid("");
    if (code) return setCode(null);
    try {
      const value = await get();
      setCode(value);
      setSaid(value ? NEWS_WORDS.codeShown : "This code is gone. The sale is over.");
    } catch {
      setSaid("The code didn’t load. Try again.");
    }
  };
  return (
    <div>
      <div className="imp-code">
        <strong>
          <span className="sr-only">Presale code{code ? " " : ", hidden"}</span>
          <span aria-hidden={code ? undefined : true}>{code ?? NEWS_WORDS.hidden}</span>
        </strong>
        <div>
          <button type="button" className="imp-link" disabled={reveal.isPending} onClick={() => void toggle()}>
            {code ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            {code ? NEWS_WORDS.hide : NEWS_WORDS.reveal}
          </button>
          <button type="button" className="imp-link" disabled={reveal.isPending} onClick={() => void copy()}>
            <Copy size={18} aria-hidden="true" />
            Copy
          </button>
        </div>
      </div>
      <p className="imp-said" role="status">{said}</p>
    </div>
  );
}
