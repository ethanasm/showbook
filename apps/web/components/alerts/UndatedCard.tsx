"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpRight, CalendarDays } from "lucide-react";
import { toast } from "sonner";
import { DATE_WORDS as W, dateProblem, runRange } from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { PerformanceTiles } from "@/components/PerformanceTiles";
import { trpc, type RouterInputs, type RouterOutputs } from "@/lib/trpc";
import { useSubscription } from "@/lib/useSubscription";
import { AlertNote } from "./AlertNote";
import "./alerts.css";

type Undated = NonNullable<RouterOutputs["sales"]["undated"]>;

function Booking({ url }: { url: string | null }) {
  return url ? (
    <a className="al-link" href={url} target="_blank" rel="noopener noreferrer">
      <ArrowUpRight size={18} aria-hidden="true" />
      {W.booking}
    </a>
  ) : null;
}

/**
 * A watched show without a date, and giving it one. Renders `children` while
 * the alert screens are off. Phone twin: `apps/mobile/components/alerts/UndatedCard.tsx`.
 */
export function UndatedCard({ showId, children = null }: { showId: string; children?: ReactNode }) {
  const [picking, setPicking] = useState(false);
  const { data } = trpc.sales.undated.useQuery({ showId });
  const { plan } = useSubscription({ enabled: !!data });
  if (!data) return children;
  const passWaits = plan !== null && plan.tier !== "pro" && plan.passAvailable;
  return (
    <section className="al-card" aria-labelledby="undated-title" data-testid="undated-card">
      <h2 id="undated-title">{W.title}</h2>
      <p className="al-line">{runRange(data.runStart, data.runEnd) ?? W.later}</p>
      {data.place && <p className="al-line">{`${data.place.name} · ${data.place.address}`}</p>}
      <Button
        variant="accent"
        className="al-main"
        icon={<CalendarDays aria-hidden="true" />}
        onClick={() => setPicking(true)}
        aria-haspopup="dialog"
        data-testid="pick-performance"
      >
        {W.pick}
      </Button>
      <Booking url={data.officialUrl} />
      {passWaits && <p className="al-small">{W.pass}</p>}
      {picking && <DateDialog showId={showId} facts={data} onClose={() => setPicking(false)} />}
    </section>
  );
}

function DateDialog({ showId, facts, onClose }: { showId: string; facts: Undated; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [checked, setChecked] = useState(false);
  const save = trpc.sales.setDate.useMutation({
    // The dialog stays open with what was typed, and says so itself.
    meta: { errorToast: false },
    onSuccess: async () => {
      await utils.shows.detail.invalidate({ showId });
      void utils.shows.invalidate();
      void utils.sales.invalidate();
      void utils.schedule.invalidate();
      void utils.discover.invalidate();
      toast.success(W.saved);
      onClose();
    },
    // What is listed may have changed.
    onError: () => void utils.sales.undated.invalidate({ showId }),
  });
  const send = (choice: RouterInputs["sales"]["setDate"]["choice"]) => {
    if (!save.isPending) save.mutate({ showId, choice });
  };
  const problem = dateProblem({ date: date || null, time: time || null }, facts);
  const code = save.error?.data?.code;
  const failed = save.error && (code === "BAD_REQUEST" || code === "CONFLICT" ? save.error.message : W.failed);
  const error = failed && (
    <p className="al-error" role="alert">
      {failed}
    </p>
  );
  const listed = facts.choices.length > 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    setChecked(true);
    if (!problem) send({ date, time });
  }

  return (
    <Modal title={listed ? W.choose : W.pick} size="sm" onClose={onClose}>
      {listed ? (
        <div className="al-form" data-testid="undated-choices">
          <p className="al-small">Times are the venue&rsquo;s.</p>
          {error}
          <div className="discover-performances">
            <PerformanceTiles choices={facts.choices} isPending={save.isPending} onPick={(performanceId) => send({ performanceId })} />
          </div>
        </div>
      ) : (
        <form className="al-form" onSubmit={submit} noValidate data-testid="undated-form">
          {facts.runStart ? (
            <AlertNote icon={CalendarDays} title={runRange(facts.runStart, facts.runEnd)!} text={W.typed} />
          ) : (
            <p className="al-small">{W.typedAlone}</p>
          )}
          <Field label="Date">
            <FieldInput
              type="date"
              value={date}
              min={facts.runStart ?? undefined}
              max={facts.runEnd ?? undefined}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label={facts.zone ? `Start · ${facts.zone}` : "Start"}>
            <FieldInput type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          {checked && problem ? (
            <p className="al-error" role="alert">
              {problem}
            </p>
          ) : (
            error
          )}
          <Button type="submit" variant="accent" className="al-main" disabled={save.isPending}>
            {W.confirm}
          </Button>
          <Button variant="soft" className="al-main" onClick={onClose}>
            Cancel
          </Button>
          <Booking url={facts.officialUrl} />
        </form>
      )}
    </Modal>
  );
}
