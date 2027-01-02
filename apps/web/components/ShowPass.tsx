"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ChevronRight, CircleCheck, CircleMinus, Clock3, Lock, ShieldCheck, Ticket } from "lucide-react";
import { toast } from "sonner";
import {
  passCoverage,
  passCutoff,
  passLead,
  passPlace,
  passWhen,
  PLAN_WORDS,
  type PassShow,
  type PlanStatus,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { passHref, PRO, ProLine, ProNote, ProPage } from "@/components/pro-parts";
import { trpc } from "@/lib/trpc";
import { useRefreshSubscription, useSubscription } from "@/lib/useSubscription";

/** A refusal in our own words, or that it may be worth trying again. */
const refusal = ({ message, data }: { message: string; data?: { code?: string } | null }) =>
  data?.code === "BAD_REQUEST"
    ? message
    : data?.code === "NOT_FOUND"
      ? "That show isn't in your logbook any more."
      : "That didn't go through. Try again in a minute.";

/**
 * The free pass: choosing its show, telling two tickets apart, what it would
 * cover, and what it covers. Opening any of it uses nothing: only "Activate"
 * does. Phone twin: `apps/mobile/components/ShowPass.tsx`.
 */
export function ShowPass({
  show: showId,
  check,
  fromShow = false,
}: {
  show?: string;
  check?: string;
  /** Opened from that show's page, so Back leads there. */
  fromShow?: boolean;
}) {
  const router = useRouter();
  const { status, plan } = useSubscription({ fresh: true });
  const refresh = useRefreshSubscription();
  const utils = trpc.useUtils();
  const choosing = plan?.passAvailable === true;
  const shows = trpc.pass.shows.useQuery(undefined, { enabled: choosing, refetchOnMount: "always" });
  // Kept here, so that what it says outlives the preview.
  const claim = trpc.pass.claim.useMutation({
    meta: { errorToast: false },
    onSettled: () => Promise.all([refresh(), utils.pass.shows.invalidate()]),
  });
  // Pro covers every show, and without plans there is no pass.
  const elsewhere = status !== undefined && (!plan || plan.tier === "pro");
  useEffect(() => {
    if (elsewhere) router.replace(PRO);
  }, [elsewhere, router]);
  if (!plan || elsewhere) return null;
  const away = fromShow && showId ? `/shows/${encodeURIComponent(showId)}` : undefined;

  if (plan.pass) {
    return !showId || plan.pass.id === showId ? (
      <Coverage plan={plan} show={plan.pass} active back={away} />
    ) : (
      <Taken show={plan.pass} elsewhere={claim.error?.data?.code === "CONFLICT"} back={away} />
    );
  }
  if (!choosing) return <Ended back={away} />;
  if (!shows.data) {
    return (
      <ProPage title={PLAN_WORDS.pickTitle} back={away ?? PRO} testId="pass-loading">
        {shows.error ? (
          <button type="button" className="pro-link" onClick={() => void shows.refetch()}>
            Couldn&apos;t load your shows. Try again
          </button>
        ) : (
          <p className="pro-small" role="status">
            Loading your shows…
          </p>
        )}
      </ProPage>
    );
  }
  if (check) return <CheckTicket key={check} showId={check} />;
  const asked = shows.data.find(({ id }) => id === showId);
  const error = claim.error && claim.variables?.showId === showId ? refusal(claim.error) : null;
  // Two that look the same have their own words there.
  if (!asked || asked.lookalike) return <Picker shows={shows.data} back={away} error={asked ? null : error} />;
  return (
    <Coverage
      plan={plan}
      show={asked}
      back={away}
      busy={claim.isPending}
      error={error}
      onActivate={() => claim.mutate({ showId: asked.id })}
    />
  );
}

/** With `error` when the show they chose was refused, which can take it off this list. */
function Picker({ shows, back = PRO, error }: { shows: PassShow[]; back?: string; error?: string | null }) {
  const same = shows.filter(({ lookalike }) => lookalike);
  return (
    <ProPage title={PLAN_WORDS.pickTitle} intro={PLAN_WORDS.pickIntro} back={back} testId="pass-picker">
      {error && (
        <p className="set-error" role="alert">
          {error}
        </p>
      )}
      {same.length > 0 && (
        <ProNote icon={ShieldCheck} title={PLAN_WORDS.lookalikeTitle} gold>
          {PLAN_WORDS.lookalike}
        </ProNote>
      )}
      {shows.length > 0 ? (
        <ul className="pro-pick">
          {shows.map((show) => (
            <li key={show.id}>
              <Link href={passHref(show.lookalike ? { check: show.id } : { show: show.id })}>
                <span>
                  <span className="pro-pick__lead">{passLead(show)}</span>
                  <strong>{show.title}</strong>
                  <span>{passPlace(show)}</span>
                  {show.lookalike && <span>Check saved ticket {same.indexOf(show) + 1}</span>}
                </span>
                <ChevronRight size={20} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <section className="pro-card" data-testid="pass-no-shows">
          <h2 className="pro-card__title">{PLAN_WORDS.noShowsTitle}</h2>
          <p>{PLAN_WORDS.noShows}</p>
          <Button variant="accent" className="pro-wide" href="/discover">
            {PLAN_WORDS.findShow}
          </Button>
        </section>
      )}
      <Link href="/preferences" className="pro-link">
        {PLAN_WORDS.keepFree}
      </Link>
    </ProPage>
  );
}

/** Two saved tickets read the same: the owner's own note and the paper ticket say which is which. */
function CheckTicket({ showId }: { showId: string }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const ticket = trpc.pass.ticket.useQuery({ showId }, { refetchOnMount: "always" });
  const [typed, setTyped] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const save = trpc.pass.confirmStart.useMutation({
    meta: { errorToast: false },
    onSuccess: async () => {
      // The show's own page says the time too.
      await Promise.all([utils.pass.invalidate(), utils.shows.invalidate()]);
      toast.success(PLAN_WORDS.checkSaved);
    },
  });
  const found = ticket.data;
  const time = typed ?? found?.time ?? "";
  const settled = found === null && !ticket.isFetching && !save.isPending && !save.isSuccess;
  useEffect(() => {
    if (settled) router.replace(passHref());
  }, [settled, router]);

  return (
    <ProPage title={PLAN_WORDS.checkTitle} back={passHref()} testId="pass-check">
      {ticket.isPending && (
        <p className="pro-small" role="status">
          Loading…
        </p>
      )}
      {ticket.error && (
        <button type="button" className="pro-link" onClick={() => void ticket.refetch()}>
          Couldn&apos;t load this ticket. Try again
        </button>
      )}
      {found && (
        <form
          className="pro-sell"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setMissing(!time);
            // Not after someone has gone elsewhere.
            if (time) save.mutate({ showId, time }, { onSuccess: () => router.push(passHref()) });
          }}
        >
          <section className="pro-card">
            <h2 className="pro-card__title">{found.show.title}</h2>
            <p className="pro-card__lead">{found.show.place}</p>
            <dl className="pro-lines">
              <ProLine label="Date">{found.show.day}</ProLine>
              {found.show.seat && <ProLine label="Seat">{found.show.seat}</ProLine>}
            </dl>
            {found.show.note && (
              <ProNote icon={Lock} title="Private note">
                {found.show.note}
              </ProNote>
            )}
          </section>
          <label className="pro-field">
            {["Start on your ticket", found.zone].filter(Boolean).join(" · ")}
            <input
              type="time"
              className="dbk-in"
              value={time}
              aria-invalid={missing || undefined}
              aria-describedby={missing ? "pass-check-missing" : undefined}
              onChange={(event) => {
                setTyped(event.target.value);
                setMissing(false);
              }}
            />
          </label>
          {missing && (
            <p className="set-error" id="pass-check-missing" role="alert">
              {PLAN_WORDS.checkMissing}
            </p>
          )}
          {save.error && (
            <p className="set-error" role="alert">
              {refusal(save.error)}
            </p>
          )}
          <p>{PLAN_WORDS.checkNote}</p>
          <div className="pro-pair">
            <Button type="submit" variant="accent" className="pro-wide" disabled={save.isPending}>
              Save time
            </Button>
            <Button variant="soft" className="pro-wide" disabled={save.isPending} onClick={() => router.push(passHref())}>
              Cancel
            </Button>
          </div>
          {found.other && (
            <Link href={passHref({ check: found.other })} className="pro-link">
              <ArrowRightLeft size={18} aria-hidden />
              Check the other ticket
            </Link>
          )}
          <p>
            {PLAN_WORDS.checkTwice}{" "}
            <Link href={`/shows/${showId}`} className="pro-link">
              Open this show
            </Link>
          </p>
        </form>
      )}
    </ProPage>
  );
}

/** What the pass would cover, or covers. */
function Coverage({
  plan,
  show,
  active = false,
  busy = false,
  error = null,
  back,
  onActivate,
}: {
  plan: PlanStatus;
  show: PassShow;
  active?: boolean;
  busy?: boolean;
  error?: string | null;
  /** Where it was opened from, if that wasn't the plans. */
  back?: string;
  onActivate?: () => void;
}) {
  const { lines, worthIt } = passCoverage(show, plan, active);
  const cutoff = passCutoff(show, active);
  return (
    <ProPage
      title={active ? PLAN_WORDS.activeTitle : PLAN_WORDS.passTitle}
      back={back ?? (active ? PRO : passHref())}
      testId={active ? "pass-active" : "pass-preview"}
    >
      <section className="pro-card">
        <h2 className="pro-card__title">{show.title}</h2>
        <p className="pro-card__lead">{passWhen(show)}</p>
        <p>{[show.place, show.seat].filter(Boolean).join(" · ")}</p>
        {(active || worthIt) && (
          <ProNote icon={Clock3} title={cutoff.title} gold>
            {cutoff.detail}
          </ProNote>
        )}
        {!active && show.typed && (
          <>
            {show.note && (
              <ProNote icon={Lock} title="Private note">
                {show.note}
              </ProNote>
            )}
            <Link href={passHref({ check: show.id })} className="pro-link">
              {PLAN_WORDS.checkAgain}
            </Link>
          </>
        )}
      </section>
      {active || worthIt ? (
        <ul className="pro-covers">
          {lines.map(({ title, detail, included }) => (
            <li key={title}>
              {included ? <CircleCheck size={22} aria-hidden /> : <CircleMinus size={22} aria-hidden />}
              <div>
                <strong>{title}</strong>
                {detail}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pro-small">{PLAN_WORDS.nothingExtra}</p>
      )}
      {active ? (
        <Button variant="accent" className="pro-wide" href={`/shows/${show.id}`}>
          Show details
        </Button>
      ) : (
        <>
          {worthIt && (
            <>
              <p className="pro-small">{PLAN_WORDS.once}</p>
              {error && (
                <p className="set-error" role="alert">
                  {error}
                </p>
              )}
              <Button
                variant="accent"
                className="pro-wide"
                icon={<Ticket aria-hidden />}
                disabled={busy}
                onClick={onActivate}
              >
                {PLAN_WORDS.activate}
              </Button>
            </>
          )}
          <Link href={passHref()} className="pro-link">
            {PLAN_WORDS.another}
          </Link>
        </>
      )}
    </ProPage>
  );
}

/** The pass is on another show. `elsewhere` when this one was just tried. */
function Taken({ show, elsewhere, back = PRO }: { show: PassShow; elsewhere: boolean; back?: string }) {
  return (
    <ProPage title={PLAN_WORDS.takenTitle} back={back} testId="pass-taken">
      <section className="pro-card">
        <h2 className="pro-card__title">{elsewhere ? PLAN_WORDS.takenElsewhere : show.title}</h2>
        <p className="pro-card__lead">
          {elsewhere && `${show.title} · `}
          {passWhen(show)}
        </p>
        <p>{PLAN_WORDS.taken}</p>
        <Button variant="accent" className="pro-wide" href={`/shows/${show.id}`}>
          View covered show
        </Button>
        <Link href="/preferences" className="pro-link">
          {PLAN_WORDS.stay}
        </Link>
      </section>
    </ProPage>
  );
}

function Ended({ back = "/preferences" }: { back?: string }) {
  return (
    <ProPage title={PLAN_WORDS.endedTitle} back={back} testId="pass-ended">
      <section className="pro-card">
        <h2 className="pro-card__title">{PLAN_WORDS.endedLead}</h2>
        <p className="pro-card__lead">{PLAN_WORDS.ended}</p>
        <Button variant="accent" className="pro-wide" href="/shows">
          Open logbook
        </Button>
        <Link href={PRO} className="pro-link">
          Compare plans
        </Link>
      </section>
    </ProPage>
  );
}
