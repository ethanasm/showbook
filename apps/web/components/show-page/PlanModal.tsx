"use client";

import { useState, type FormEvent } from "react";
import { InputMaxLength, planProblem } from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import type { ShowEvening } from "./types";

/** Doors, the end, the entrance and notes for the door. An empty field clears it. */
export function PlanModal({ show, onClose }: { show: ShowEvening; onClose: () => void }) {
  const utils = trpc.useUtils();
  // A listing's start wins over ours, so there is nothing to edit then.
  const ownStart = show.listing === null;
  // The date on screen when the form opened, which is the one the times are for.
  const [forDate] = useState(show.date);
  const [start, setStart] = useState(show.clock?.start ?? "");
  const [doors, setDoors] = useState(show.plan?.doors ?? "");
  const [ends, setEnds] = useState(show.plan?.ends ?? "");
  const [entrance, setEntrance] = useState(show.plan?.entrance ?? "");
  const [entryNotes, setEntryNotes] = useState(show.plan?.entryNotes ?? "");
  const problem = planProblem({ start, doors });
  const save = trpc.shows.setPlan.useMutation({
    // The form stays open with what was typed, and says so itself.
    meta: { successToast: "Saved", errorToast: false },
    onSuccess: (evening) => {
      utils.shows.detail.setData({ showId: show.id }, (prev) =>
        prev ? { ...prev, ...evening, showTime: evening.clock?.start ?? null } : prev,
      );
      void utils.shows.invalidate();
      onClose();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (problem || save.isPending) return;
    save.mutate({
      showId: show.id,
      forDate,
      ...(ownStart ? { start: start || null } : {}),
      doors: doors || null,
      ends: ends || null,
      entrance: entrance.trim() || null,
      entryNotes: entryNotes.trim() || null,
    });
  }

  const zone = show.clock?.zone;
  return (
    <Modal title="Doors and entry" onClose={onClose}>
      <form className="sp-form" onSubmit={submit} data-testid="plan-form">
        <p className="sp-small">{zone ? `Times are at the venue (${zone}).` : "Times are at the venue."}</p>
        <div className="sp-form__row">
          <Field label="Doors" error={problem ?? undefined}>
            <FieldInput type="time" value={doors} onChange={(e) => setDoors(e.target.value)} />
          </Field>
          {ownStart && (
            <Field label="Start">
              <FieldInput type="time" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
          )}
          <Field label="Ends">
            <FieldInput type="time" value={ends} onChange={(e) => setEnds(e.target.value)} />
          </Field>
        </div>
        <Field label="Entrance">
          <FieldInput
            value={entrance}
            onChange={(e) => setEntrance(e.target.value)}
            maxLength={InputMaxLength.entrance}
            placeholder="North gate"
          />
        </Field>
        <Field label="Entry notes">
          <textarea
            className="dbk-in"
            value={entryNotes}
            onChange={(e) => setEntryNotes(e.target.value)}
            maxLength={InputMaxLength.entryNotes}
            placeholder="Clear bags only"
          />
        </Field>
        {save.error && (
          <p role="alert" className="dbk-fld__error">
            Couldn&apos;t save. What you typed is still here, so try again.
          </p>
        )}
        <div className="sp-form__end">
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || problem !== null}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
