"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Camera, ChevronRight, Eye, Image as ImageIcon, Info, Link2, MapPin, ScanLine, StickyNote, X } from "lucide-react";
import {
  checkFlyer,
  FLYER_WORDS,
  flyerCopy,
  flyerForm,
  flyerHeader,
  flyerIntro,
  flyerWatch,
  IMPORT_WORDS,
  localIsoDate,
  moveToStop,
  reviewDay,
  reviewTime,
  showWhen,
  stopLabel,
  type CheckedFlyer,
  type FlyerForm,
  type FlyerProblems,
} from "@showbook/shared";
import { useConsent } from "@/components/ai-consent/useConsent";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { Button, Field, FieldInput } from "@/components/design-system";
import { getDailyLimit } from "@/lib/daily-limit";
import { flyerPhoto } from "@/lib/flyer-photo";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Choice, Note, Source } from "./ImportParts";
import { ImportTicketCard } from "./ImportTicketCard";
import "./import.css";

/**
 * A flyer, from the photo to a watch: read it, check what it says, then look
 * at what is saved for it already. Nothing is saved before the last button,
 * and never as a ticket. Phone twin: `apps/mobile/app/add/flyer.tsx`.
 */
export function FlyerPage() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const refreshCounts = useInvalidateSidebarCounts();
  const consent = useConsent("ai");
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // An answer that comes after Cancel belongs to no screen.
  const reading = useRef(0);

  const [photo, setPhoto] = useState<string | null>(null);
  const [form, setForm] = useState<FlyerForm | null>(null);
  const [stop, setStop] = useState<number | null>(null);
  const [problems, setProblems] = useState<FlyerProblems>({});
  const [checked, setChecked] = useState<CheckedFlyer | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [badFile, setBadFile] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedShow, setPickedShow] = useState<string | null>(null);
  // One id for the watch, so a second try after a lost answer makes one show.
  const [newId, setNewId] = useState("");

  const read = trpc.enrichment.readFlyer.useMutation({ meta: { dailyLimitToast: false, errorToast: false } });
  const flyer = read.data;
  const review = trpc.enrichment.reviewFlyer.useQuery(
    checked ? { title: checked.title, date: checked.date, venue: checked.venue, city: checked.city, time: checked.time } : (undefined as never),
    { enabled: checked !== null, retry: 1, staleTime: 0, gcTime: 0 },
  );
  const open = async (showId: string) => {
    await Promise.all([utils.shows.invalidate(), refreshCounts()]);
    router.replace(`/shows/${showId}`);
  };
  const quiet = { meta: { errorToast: false } } as const;
  const create = trpc.shows.create.useMutation({ ...quiet, onSuccess: () => open(newId) });
  const link = trpc.enrichment.linkFlyer.useMutation({
    ...quiet,
    onSuccess: (_, { showId }) => open(showId),
    onError: () => void review.refetch(),
  });
  const busy = create.isPending || link.isPending || create.isSuccess || link.isSuccess;

  const phase = checked ? "review" : form ? "check" : preparing || read.isPending ? "reading" : "scan";
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
  }, [phase]);

  const send = async (image: string, turn = ++reading.current) => {
    setBadFile(false);
    if (!(await consent.ask()) || turn !== reading.current) return;
    try {
      const found = await read.mutateAsync({ imageBase64: image });
      if (turn !== reading.current || (!found.title && found.stops.length === 0)) return;
      const only = found.stops.length === 1 ? 0 : null;
      setStop(only);
      setForm(flyerForm(found, only === null ? undefined : found.stops[only]));
      setProblems({});
    } catch {
      // The page says so from `read.error`.
    }
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    // An iPhone's HEIC takes a while, and Cancel works from the start.
    const turn = ++reading.current;
    read.reset();
    setPhoto(null);
    setPreparing(true);
    const image = await flyerPhoto(file);
    if (turn !== reading.current) return;
    setPreparing(false);
    setBadFile(!image);
    if (!image) return;
    setPhoto(image);
    await send(image, turn);
  };
  const restart = () => {
    reading.current++;
    read.reset();
    setForm(null);
    setChecked(null);
    setPhoto(null);
    setPreparing(false);
    setBadFile(false);
  };
  const set = (field: keyof FlyerForm) => (value: string) => {
    setForm((now) => now && { ...now, [field]: value });
    setProblems(({ [field]: _gone, ...rest }) => rest);
  };
  const submit = () => {
    if (!form) return;
    const result = checkFlyer(form, localIsoDate());
    if ("problems" in result) return setProblems(result.problems);
    create.reset();
    link.reset();
    setPicked(null);
    setPickedShow(null);
    setNewId(crypto.randomUUID());
    setChecked(result.ok);
  };

  const back = checked ? () => setChecked(null) : form || photo || preparing ? restart : () => router.push("/add");
  const frame = (title: string, intro: string, side: React.ReactNode, body: React.ReactNode) => (
    <div className="imp-page" data-testid="flyer" data-phase={phase}>
      <div className="imp-bar">
        <button type="button" className="imp-link imp-link--muted" disabled={busy} onClick={back}>
          <ArrowLeft size={18} aria-hidden="true" />
          {checked ? FLYER_WORDS.checkTitle : "Back"}
        </button>
        <Button variant="soft" size="sm" href="/add" aria-label="Close" icon={<X aria-hidden="true" />} />
      </div>
      <header className="imp-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p>{intro}</p>
      </header>
      <div className="imp-cols">
        <div className="imp-side">{side}</div>
        <div className="imp-box">{body}</div>
      </div>
      {consent.modal}
    </div>
  );
  // eslint-disable-next-line @next/next/no-img-element -- a data URL from this browser
  const picture = photo && <img className={`imp-flyer${phase === "reading" ? " imp-flyer--reading" : ""}`} src={photo} alt="Your flyer" />;

  if (phase === "reading") {
    return frame(
      FLYER_WORDS.reading,
      "",
      picture,
      <>
        <Note icon={<Eye size={19} aria-hidden="true" />} title="Nothing saved yet">{FLYER_WORDS.readingText}</Note>
        <div className="imp-actions">
          <Button variant="soft" onClick={restart}>{FLYER_WORDS.cancel}</Button>
        </div>
      </>,
    );
  }

  if (phase === "scan") {
    const limit = getDailyLimit(read.error);
    const unread = read.isSuccess && photo;
    const onlyThisPhoto = unread && flyer?.onPass;
    return frame(
      FLYER_WORDS.scanTitle,
      FLYER_WORDS.scanIntro,
      picture ?? (
        <div className="imp-flyer imp-flyer--empty">
          <ScanLine size={54} strokeWidth={1.5} aria-hidden="true" />
        </div>
      ),
      <>
        <div className="imp-news">
          <h2>{unread ? FLYER_WORDS.unread : FLYER_WORDS.chooseTitle}</h2>
          <p>{onlyThisPhoto ? FLYER_WORDS.passUnreadText : unread ? FLYER_WORDS.unreadText : FLYER_WORDS.chooseText}</p>
        </div>
        {badFile ? (
          <p className="imp-error" role="alert">{FLYER_WORDS.badFile}</p>
        ) : limit ? (
          <DailyLimitNotice limit={limit} hint={FLYER_WORDS.byHandText} />
        ) : read.error?.data?.planRequired ? (
          <Note icon={<Info size={19} aria-hidden="true" />} title={FLYER_WORDS.used}>{FLYER_WORDS.usedText}</Note>
        ) : read.error ? (
          <p className="imp-error" role="alert">{FLYER_WORDS.failed}</p>
        ) : null}
        <div className="imp-rows">
          {photo && (unread || read.error) && !limit && !read.error?.data?.planRequired && (
            <PickRow icon={<ScanLine size={22} aria-hidden="true" />} title="Try again" detail="The same photo" onClick={() => void send(photo)} />
          )}
          {!onlyThisPhoto && <PickRow icon={<ImageIcon size={22} aria-hidden="true" />} title={FLYER_WORDS.choose} detail="A poster, flyer or playbill" onClick={() => library.current?.click()} />}
          {!onlyThisPhoto && <PickRow className="imp-row--touch" icon={<Camera size={22} aria-hidden="true" />} title="Take a photo" detail="Opens your camera" onClick={() => camera.current?.click()} />}
        </div>
        <input
          ref={library} type="file" accept="image/*" hidden data-testid="flyer-file"
          onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }}
        />
        <input
          ref={camera} type="file" accept="image/*" capture="environment" hidden
          onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }}
        />
        <p className="imp-small">{FLYER_WORDS.aiNote}</p>
        <Button variant="soft" href="/add">{FLYER_WORDS.byHand}</Button>
      </>,
    );
  }

  const stops = flyer?.stops ?? [];
  if (phase === "check" && form) {
    const input = (field: keyof FlyerForm, label: string, more: Partial<React.ComponentProps<typeof FieldInput>> = {}) => (
      <Field label={label} error={problems[field]}>
        <FieldInput value={form[field]} onChange={(e) => set(field)(e.target.value)} {...more} />
      </Field>
    );
    return frame(
      FLYER_WORDS.checkTitle,
      flyerIntro(stops, form),
      <>
        {picture}
        <Source icon={<ScanLine size={21} aria-hidden="true" />} title="Flyer scan">
          {stops.length > 1 ? `${stops.length} stops found` : "Check it against your photo"}
        </Source>
      </>,
      <form className="imp-form" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {stops.length > 1 && (
          <Field label={FLYER_WORDS.stop}>
            <select className="dbk-in"
              value={stop === null ? "" : String(stop)}
              onChange={(e) => {
                const next = e.target.value === "" ? null : Number(e.target.value);
                setStop(next);
                setProblems({});
                setForm(moveToStop(form, stop === null ? undefined : stops[stop], next === null ? undefined : stops[next]));
              }}
            >
              <option value="">{FLYER_WORDS.pickStop}</option>
              {stops.map((option, i) => <option key={i} value={i}>{stopLabel(option)}</option>)}
            </select>
          </Field>
        )}
        {input("title", "Show", { maxLength: 200 })}
        <Field label="Kind" error={problems.kind}>
          <select className="dbk-in" value={form.kind} onChange={(e) => set("kind")(e.target.value)}>
            <option value="">Select a kind</option>
            <option value="concert">Concert</option>
            <option value="theatre">Theatre</option>
            <option value="comedy">Comedy</option>
            <option value="festival">Festival</option>
          </select>
        </Field>
        <div className="imp-form__pair">
          {input("monthDay", "Month / day", { placeholder: "MM/DD", maxLength: 5 })}
          {input("year", "Year", { inputMode: "numeric", placeholder: "YYYY", maxLength: 4 })}
        </div>
        {input("venue", "Actual venue", { placeholder: "Confirm the room", maxLength: 200 })}
        {input("city", "City", { maxLength: 200 })}
        {stops.some((s) => s.time) && input("time", "Start time", { placeholder: "7:30 PM", maxLength: 20 })}
        {input("link", "Official link, optional", { type: "url", placeholder: "Only if you have it", maxLength: 500 })}
        <Note icon={<Eye size={19} aria-hidden="true" />} title={FLYER_WORDS.watchOnly}>
          {FLYER_WORDS.watchOnlyText} {stops.some((s) => s.time) ? "" : "No start time was supplied."}
        </Note>
        <div className="imp-actions">
          <Button variant="soft" onClick={restart}>{FLYER_WORDS.cancel}</Button>
          <Button variant="accent" type="submit">
            {FLYER_WORDS.review}
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </form>,
    );
  }
  if (!checked) return null;

  if (!review.data) {
    return frame("Review watch", review.error ? FLYER_WORDS.notChecked : FLYER_WORDS.checking, <ImportTicketCard {...flyerHeader(checked)} kind={checked.kind} />, (
      <div className="imp-actions">
        <Button variant="soft" onClick={() => setChecked(null)}>Edit</Button>
        {review.error && <Button variant="accent" onClick={() => void review.refetch()}>Try again</Button>}
      </div>
    ));
  }

  const found = review.data;
  const many = found.step !== "new" && found.shows.length > 1;
  const show = many ? found.shows.find((s) => s.id === pickedShow) : found.shows[0];
  const copy = flyerCopy(found, show);
  const listing = found.listings.length === 1 ? found.listings[0] : found.listings.find((l) => l.id === picked);
  const failed = link.error
    ? link.error.data?.code === "CONFLICT" ? FLYER_WORDS.changed : FLYER_WORDS.unsure
    : create.error ? (create.error.data ? FLYER_WORDS.saveFailed : FLYER_WORDS.unsure) : null;
  const add = (variant: "soft" | "accent") => copy.add && (
    <Button variant={variant} disabled={busy} onClick={() => create.mutate(flyerWatch(checked, newId, localIsoDate()))}>
      {create.isPending ? "Saving…" : copy.add}
    </Button>
  );
  return frame(
    copy.title,
    copy.intro,
    <>
      <ImportTicketCard {...flyerHeader(checked, listing)} kind={checked.kind} />
      {checked.link ? (
        <Note icon={<Link2 size={19} aria-hidden="true" />} title="Your link">{checked.link}</Note>
      ) : (
        <Note icon={<Info size={19} aria-hidden="true" />} title={FLYER_WORDS.noLink}>{FLYER_WORDS.noLinkText}</Note>
      )}
    </>,
    <>
      {many && (
        <fieldset className="imp-choices">
          <legend className="imp-choices__title">{FLYER_WORDS.which}</legend>
          {found.shows.map((s) => (
            <Choice
              key={s.id} name="saved-show" checked={pickedShow === s.id} onPick={() => setPickedShow(s.id)} label={s.title}
              detail={[s.venueName, showWhen(s), s.notes].filter(Boolean).join(", ")}
            />
          ))}
        </fieldset>
      )}
      {show && !many && found.step !== "new" && (
        <>
          <div className="imp-news">
            <h2>{found.step === "run" ? `Saved run, ${show.title}` : show.title}</h2>
            <p>{[show.venueName, show.venueCity, showWhen(show)].filter(Boolean).join(", ")}</p>
          </div>
          {show.notes && <Note icon={<StickyNote size={19} aria-hidden="true" />} title={IMPORT_WORDS.note}>{show.notes}</Note>}
          <hr className="imp-rule" />
        </>
      )}
      <div className="imp-news">
        <h2>{copy.lead}</h2>
        {listing && <p>{[reviewDay(listing.date), reviewTime(listing.time, listing.timeZone), listing.venueName].join(", ")}</p>}
        {!copy.link && <p>{copy.text}</p>}
      </div>
      {found.listings.length > 1 && (
        <fieldset className="imp-choices">
          <legend className="sr-only">Which performance?</legend>
          {found.listings.map((l) => (
            <Choice key={l.id} checked={picked === l.id} onPick={() => setPicked(l.id)} label={reviewTime(l.time, l.timeZone)} detail={l.venueName} />
          ))}
        </fieldset>
      )}
      {copy.link && <Note icon={<MapPin size={19} aria-hidden="true" />} title={FLYER_WORDS.room}>{copy.text}</Note>}
      <div className="imp-actions">
        {copy.link ? (
          <>
            <Button variant="soft" disabled={busy || !show} onClick={() => show && void open(show.id)}>{copy.keep}</Button>
            <Button
              variant="accent" disabled={busy || !listing || !show}
              onClick={() => listing && show && link.mutate({ showId: show.id, performanceId: listing.id, link: checked.link })}
            >
              {link.isPending ? "Saving…" : copy.link}
              {!link.isPending && <ArrowRight aria-hidden="true" />}
            </Button>
          </>
        ) : copy.keep ? (
          <>
            {add("soft")}
            <Button variant="accent" disabled={busy || !show} onClick={() => show && void open(show.id)}>{copy.keep}</Button>
          </>
        ) : (
          <>
            <Button variant="soft" disabled={busy} onClick={() => setChecked(null)}>Edit</Button>
            {add("accent")}
          </>
        )}
      </div>
      {found.step === "run" && (
        <div className="imp-more">
          {copy.link ? (
            <button type="button" className="imp-link" disabled={busy} onClick={() => create.mutate(flyerWatch(checked, newId, localIsoDate()))}>{copy.add}</button>
          ) : (
            <button type="button" className="imp-link" disabled={busy || review.isFetching} onClick={() => void review.refetch()}>
              {review.isFetching ? "Checking…" : FLYER_WORDS.recheck}
            </button>
          )}
        </div>
      )}
      {failed && !busy && <p className="imp-error" role="alert">{failed}</p>}
    </>,
  );
}

function PickRow({ icon, title, detail, onClick, className }: { icon: React.ReactNode; title: string; detail: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`imp-row${className ? ` ${className}` : ""}`} onClick={onClick}>
      <span className="imp-source__icon">{icon}</span>
      <span>
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  );
}
