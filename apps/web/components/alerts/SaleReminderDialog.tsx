"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { NO_PHONE_WORDS, SALE_GONE_WORDS, reminderChoices, saleMoment, saleName, type RemindBefore, type SaleFacts } from "@showbook/shared";
import { Button, Field, Modal } from "@/components/design-system";
import { trpc } from "@/lib/trpc";

/** Sets, changes or removes the reminder for one sale of a show. */
export function SaleReminderDialog({
  showId,
  sales,
  nextId,
  hasPhone,
  onClose,
}: {
  showId: string;
  sales: readonly SaleFacts[];
  nextId: string | null;
  hasPhone: boolean;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [saleId, setSaleId] = useState(
    () => (sales.find((s) => s.reminder) ?? sales.find((s) => s.id === nextId) ?? sales[0])?.id,
  );
  const [before, setBefore] = useState<RemindBefore | null>(null);
  const sale = sales.find((s) => s.id === saleId);
  const save = trpc.sales.setReminder.useMutation({
    meta: { errorToast: false },
    onSuccess: async (_, { on }) => {
      // It also unmutes the show.
      void utils.alerts.invalidate();
      await utils.sales.forShow.invalidate({ showId });
      toast.success(on ? "Reminder saved" : "Reminder removed");
      onClose();
    },
    // The sale may have moved or opened meanwhile: show what it is now.
    onError: () => void utils.sales.forShow.invalidate({ showId }),
  });
  // It opened, or was taken down, while this was up.
  if (!sale) {
    return (
      <Modal title="Sale reminder" size="sm" onClose={onClose}>
        <div className="al-form">
          <p role="alert">{SALE_GONE_WORDS}</p>
          <Button variant="accent" className="al-main" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    );
  }
  const choice = reminderChoices(sale);
  const minutesBefore = choice.options.find((o) => o.value === before)?.value ?? choice.selected;

  return (
    <Modal title="Sale reminder" size="sm" onClose={onClose}>
      <form
        className="al-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ showId, saleId: sale.id, on: true, minutesBefore });
        }}
      >
        {sales.length > 1 && (
          <Field label="Sale">
            <select
              className="dbk-in"
              value={sale.id}
              onChange={(e) => {
                setSaleId(e.target.value);
                setBefore(null);
                save.reset();
              }}
            >
              {sales.map((s) => (
                <option key={s.id} value={s.id}>
                  {saleName(s)} · {s.startsAt ? saleMoment(s.startsAt, s.timeZone) : "Time not announced"}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Before the sale">
          <select
            className="dbk-in"
            value={minutesBefore}
            onChange={(e) => setBefore(Number(e.target.value) as RemindBefore)}
          >
            {choice.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        {!hasPhone && <p className="al-small">{NO_PHONE_WORDS}</p>}
        {save.error && (
          <p className="al-error" role="alert">
            {save.error.data?.code === "BAD_REQUEST" || save.error.data?.code === "NOT_FOUND"
              ? save.error.message
              : "That didn’t save. Check your connection and try again."}
          </p>
        )}
        <Button type="submit" variant="accent" className="al-main" disabled={save.isPending}>
          Save reminder
        </Button>
        {sale.reminder && (
          <Button
            variant="soft"
            className="al-main"
            disabled={save.isPending}
            onClick={() => save.mutate({ showId, saleId: sale.id, on: false })}
          >
            Remove reminder
          </Button>
        )}
        <Link className="al-link" href={`/preferences/alerts?show=${showId}`}>
          Alert preferences
        </Link>
      </form>
    </Modal>
  );
}
