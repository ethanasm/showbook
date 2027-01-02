"use client";

import { ArrowUpRight, Bell, CalendarDays, Check, ClockAlert, MapPin, Ticket } from "lucide-react";
import { Button } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { Note, TextAction } from "./parts";
import { useRefreshSchedule, useShowSchedule, type ShowSchedule } from "./useShowSchedule";

/** Reminders are push notifications, which only the iPhone app gets. */
export const PHONE_ONLY = "Reminders go to the Showbook iPhone app. Sign in there to get them.";

/**
 * What changed about a show, and how long its refund stays open. Nothing when
 * there is nothing to say. Phone twin: `apps/mobile/components/schedule/`.
 */
export function ScheduleChange({ showId }: { showId: string }) {
  const schedule = useShowSchedule(showId);
  if (!schedule || (!schedule.change && !schedule.refund)) return null;
  return (
    <div className="sch-stack">
      {schedule.change && <ChangeCard showId={showId} change={schedule.change} conflict={schedule.conflict} />}
      {schedule.refund && <RefundCard showId={showId} refund={schedule.refund} hasPhone={schedule.hasPhone} />}
    </div>
  );
}

function ChangeCard({
  showId,
  change,
  conflict,
}: {
  showId: string;
  change: NonNullable<ShowSchedule["change"]>;
  conflict: ShowSchedule["conflict"];
}) {
  const acknowledge = trpc.schedule.acknowledge.useMutation({ onSuccess: useRefreshSchedule(showId) });
  return (
    <section className="sch-card" aria-labelledby="sch-change" data-testid="schedule-change">
      <div className="sch-head">
        <h2 id="sch-change">{change.title}</h2>
        <p className="sch-text">{change.detail}</p>
      </div>
      <dl>
        <div className="sch-line">
          <dt>Previously</dt>
          <dd>{change.previously}</dd>
        </div>
        {change.now && (
          <div className="sch-line">
            <dt>Now</dt>
            <dd>{change.now}</dd>
          </div>
        )}
      </dl>
      {change.directionsUrl && (
        <TextAction icon={MapPin} href={change.directionsUrl}>
          Directions to the new venue
        </TextAction>
      )}
      <p className="sch-small">{change.checked}</p>
      {conflict && (
        <>
          <Note icon={CalendarDays} title={conflict.title}>
            {conflict.detail}
          </Note>
          <TextAction href={`/shows/${conflict.showId}`}>Check other show</TextAction>
        </>
      )}
      {change.kind === "cancelled" &&
        (change.passRestored ? (
          <Note icon={Ticket} title="Free pass restored" ok>
            You can use it for one other performance. Sale and delivery reminders stopped.
          </Note>
        ) : (
          <p className="sch-small">
            {change.passUsedSince && "Your free pass came back, and you have used it for another performance. "}
            Sale and delivery reminders stopped.
          </p>
        ))}
      {change.canAcknowledge && (
        <TextAction
          icon={Check}
          disabled={acknowledge.isPending}
          onClick={() => acknowledge.mutate({ showId, changeId: change.id })}
        >
          Got it
        </TextAction>
      )}
    </section>
  );
}

function RefundCard({
  showId,
  refund,
  hasPhone,
}: {
  showId: string;
  refund: NonNullable<ShowSchedule["refund"]>;
  hasPhone: boolean;
}) {
  const remind = trpc.schedule.setRefundReminder.useMutation({ onSuccess: useRefreshSchedule(showId) });
  return (
    <section className="sch-card" aria-labelledby="sch-refund" data-testid="refund-card">
      <h2 id="sch-refund">Refund information</h2>
      {refund.deadline ? (
        <Note icon={ClockAlert} title={refund.deadline}>
          {refund.detail}
        </Note>
      ) : (
        <p className="sch-small">{refund.detail}</p>
      )}
      {(refund.canRemind || refund.reminder) && (
        <TextAction
          icon={Bell}
          aria-pressed={refund.reminder}
          disabled={remind.isPending}
          onClick={() => remind.mutate({ showId, on: !refund.reminder })}
        >
          {refund.reminder ? "Reminder set · the day before" : "Remind me a day before"}
        </TextAction>
      )}
      {refund.reminder && !hasPhone && <p className="sch-small">{PHONE_ONLY}</p>}
      {refund.url && (
        <Button
          variant="soft"
          href={refund.url}
          target="_blank"
          rel="noreferrer"
          icon={<ArrowUpRight aria-hidden="true" />}
        >
          Official refund instructions
        </Button>
      )}
    </section>
  );
}
