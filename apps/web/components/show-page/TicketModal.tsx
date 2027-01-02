"use client";

import { useState, type FormEvent } from "react";
import {
  InputMaxLength,
  parseValidTicketCount,
  SHOW_STATE_ACTIONS,
  TICKET_COUNT_MAX,
  TICKET_COUNT_MIN,
  validatePricePaid,
  validateTicketCount,
} from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";

/** Seats, how many and what they cost. On a watched show, saving it also says "I have tickets". */
export function TicketModal({
  show,
  onClose,
}: {
  show: { id: string; state: "past" | "ticketed" | "watching"; seat: string | null; pricePaid: string | null; ticketCount: number };
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const held = show.state === "ticketed";
  const [seat, setSeat] = useState(show.seat ?? "");
  const [price, setPrice] = useState(show.pricePaid ?? "");
  const [count, setCount] = useState(String(show.ticketCount));
  const priceError = validatePricePaid(price);
  const countError = validateTicketCount(count);
  const save = trpc.shows.updateState.useMutation({
    meta: { successToast: "Ticket saved", errorToast: false },
    onSuccess: () => {
      void utils.shows.invalidate();
      void invalidateSidebarCounts();
      onClose();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (priceError || countError || save.isPending) return;
    save.mutate({
      showId: show.id,
      newState: "ticketed",
      seat: seat.trim() || null,
      pricePaid: price.trim() || null,
      ticketCount: parseValidTicketCount(count),
    });
  }

  return (
    <Modal title={held ? "Your ticket" : SHOW_STATE_ACTIONS.ticketed} onClose={onClose}>
      <form className="sp-form" onSubmit={submit} data-testid="ticket-form">
        <Field label="Seat">
          <FieldInput
            value={seat}
            onChange={(e) => setSeat(e.target.value)}
            maxLength={InputMaxLength.seat}
            placeholder="Sec C · Row 9 · 14–15"
          />
        </Field>
        <div className="sp-form__row">
          <Field label="Tickets" error={countError ?? undefined}>
            <FieldInput
              type="number"
              min={TICKET_COUNT_MIN}
              max={TICKET_COUNT_MAX}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </Field>
          <Field label="Total paid (USD)" error={priceError ?? undefined}>
            <FieldInput inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="120.00" />
          </Field>
        </div>
        {save.error && (
          <p role="alert" className="dbk-fld__error">
            Couldn&apos;t save. What you typed is still here, so try again.
          </p>
        )}
        <div className="sp-form__end">
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending} disabled={Boolean(priceError || countError)}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
