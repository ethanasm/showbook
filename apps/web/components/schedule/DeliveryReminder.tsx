"use client";

import { useState, type FormEvent } from "react";
import { AlarmClock } from "lucide-react";
import { addDays, localIsoDate } from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { PHONE_ONLY } from "./ScheduleChange";
import { TextAction } from "./parts";
import { useRefreshSchedule, useShowSchedule } from "./useShowSchedule";

/** For a ticket that hasn't arrived: a day to check on it. Goes at the foot of Ticket details. */
export function DeliveryReminder({ showId }: { showId: string }) {
  const schedule = useShowSchedule(showId);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const refresh = useRefreshSchedule(showId);
  const save = trpc.schedule.setDeliveryReminder.useMutation({
    onSuccess: async () => {
      await refresh();
      setOpen(false);
    },
  });
  const delivery = schedule?.delivery;
  if (!delivery) return null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (date) save.mutate({ showId, date });
  }

  return (
    <div>
      <TextAction
        icon={AlarmClock}
        onClick={() => {
          setDate(delivery.date ?? "");
          setOpen(true);
        }}
      >
        {delivery.label}
      </TextAction>
      {open && (
        <Modal title="Ticket delivery" size="sm" onClose={() => setOpen(false)}>
          <form className="sch-form" onSubmit={submit}>
            <p className="sch-text">Set a reminder if a transfer or delivery is still outstanding.</p>
            <Field label="Check on">
              <FieldInput
                type="date"
                required
                min={addDays(localIsoDate(), 1)}
                max={delivery.lastDay ?? undefined}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            {!schedule.hasPhone && <p className="sch-small">{PHONE_ONLY}</p>}
            <div className="sch-actions">
              <Button type="submit" variant="accent" disabled={!date || save.isPending}>
                Save reminder
              </Button>
              {delivery.date ? (
                <Button variant="soft" disabled={save.isPending} onClick={() => save.mutate({ showId, date: null })}>
                  Remove reminder
                </Button>
              ) : (
                <Button variant="soft" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
