"use client";

import { useState, type FormEvent } from "react";
import {
  catchUpPlan,
  changedElsewhere,
  InputMaxLength,
  newerFields,
  PLAN_CATCH_UP,
  PLAN_MOVED,
  planProblem,
  planValues,
  type PlanField,
  type PlanValues,
} from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import type { ShowEvening } from "./types";

const written = ({ entrance, entryNotes }: PlanValues) => ({
  entrance: entrance?.trim() || null,
  entryNotes: entryNotes?.trim() || null,
});

/** Doors, the end, the entrance and notes for the door. An empty field clears it. */
export function PlanModal({ show, onClose }: { show: ShowEvening; onClose: () => void }) {
  const utils = trpc.useUtils();
  // A listing's start wins over ours, also over one typed before it was listed.
  const ownStart = show.listing === null;
  // The date on screen when the form opened, which is the one the times are for.
  const [forDate, setForDate] = useState(show.date);
  const [moved, setMoved] = useState(false);
  // `was` is what each field showed before it was edited, so a save changes only what was.
  const [form, setForm] = useState<ReturnType<typeof catchUpPlan>>(() => {
    const draft = planValues(show);
    return { draft, was: draft, changed: {} };
  });
  const { was, changed } = form;
  const draft = ownStart ? form.draft : { ...form.draft, start: show.clock?.start ?? null };
  const set = (field: PlanField, value: string | null) =>
    setForm((prev) => ({ ...prev, draft: { ...prev.draft, [field]: value || null } }));
  const newer = newerFields(changed, draft, moved);
  const problem = planProblem(draft);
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
    onError: async (err) => {
      if (err.data?.code !== "CONFLICT" && err.data?.code !== "BAD_REQUEST") return;
      // Changed elsewhere. Without reading it again the same save is refused for ever.
      const latest = await utils.shows.detail.fetch({ showId: show.id }, { staleTime: 0 }).catch(() => null);
      if (!latest) return;
      setForm(({ draft, was }) => catchUpPlan({ draft: { ...draft, ...written(draft) }, was }, planValues(latest)));
      if (latest.date !== forDate) setMoved(true);
      setForDate(latest.date);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (problem || save.isPending) return;
    const { start, doors, ends } = draft;
    save.mutate({
      showId: show.id,
      forDate,
      was,
      ...(ownStart ? { start } : {}),
      doors,
      ends,
      ...written(draft),
    });
  }

  const input = (field: PlanField) => ({
    value: draft[field] ?? "",
    onChange: (e: { target: { value: string } }) => set(field, e.target.value),
  });
  const notices = (...fields: PlanField[]) =>
    newer
      .filter((field) => fields.includes(field))
      .map((field) => {
        const value = changed[field] ?? null;
        const text = changedElsewhere(field, value);
        return (
          <p key={field} className="sp-newer" data-testid={`newer-${field}`}>
            <span>{text}</span>
            <button
              type="button"
              className="sp-link"
              aria-label={`Use it. ${text}`}
              onClick={() => {
                set(field, value);
                save.reset();
              }}
            >
              Use it
            </button>
          </p>
        );
      });

  const zone = show.clock?.zone;
  return (
    <Modal title="Doors and entry" onClose={onClose}>
      <form className="sp-form" onSubmit={submit} data-testid="plan-form">
        <p className="sp-small">{zone ? `Times are at the venue (${zone}).` : "Times are at the venue."}</p>
        {(moved || newer.length > 0) && !save.isPending && (
          <p role="alert" className="dbk-fld__error">
            {moved ? PLAN_MOVED : PLAN_CATCH_UP}
          </p>
        )}
        <div className="sp-form__row">
          <Field label="Doors" error={problem ?? undefined}>
            <FieldInput type="time" {...input("doors")} />
          </Field>
          {ownStart && (
            <Field label="Start">
              <FieldInput type="time" {...input("start")} />
            </Field>
          )}
          <Field label="Ends">
            <FieldInput type="time" {...input("ends")} />
          </Field>
        </div>
        {notices("doors", ...(ownStart ? (["start"] as const) : []), "ends")}
        <Field label="Entrance">
          <FieldInput {...input("entrance")} maxLength={InputMaxLength.entrance} placeholder="North gate" />
        </Field>
        {notices("entrance")}
        <Field label="Entry notes">
          <textarea
            className="dbk-in"
            {...input("entryNotes")}
            maxLength={InputMaxLength.entryNotes}
            placeholder="Clear bags only"
          />
        </Field>
        {notices("entryNotes")}
        {save.error && !moved && newer.length === 0 && (
          <p role="alert" className="dbk-fld__error">
            Couldn&apos;t save. What you typed is still here, so try again.
          </p>
        )}
        <div className="sp-form__end">
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending} disabled={problem !== null}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
