"use client";

import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Field, FieldInput } from "@/components/design-system/Field";
import "@/components/preferences/settings.css";

const RULE_COLS = "minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 0.8fr) 64px 180px";

type RuleKind = "date_match" | "venue_run" | "tour_name_pattern";

interface DraftRule {
  performerId: string;
  ruleKind: RuleKind;
  pattern: string; // JSON-encoded pattern object
  copy: string;
  sampleCount: number;
  active: boolean;
}

const EMPTY_DRAFT: DraftRule = {
  performerId: "",
  ruleKind: "date_match",
  pattern: JSON.stringify({ month: 10, day: 31 }, null, 2),
  copy:
    "Halloween is when this artist sometimes plays themed sets — we won't predict this one.",
  sampleCount: 5,
  active: true,
};

/**
 * Phase 11 §15g — admin CRUD for `special_event_rules`. Lives under
 * /admin/eval as a sibling section to the Phase-4 prediction-eval
 * metrics. The operator adds Springsteen NYE / Sphere residency rules
 * here; the 0046 seed only covers Phish Halloween.
 */
export function SpecialEventRulesSection() {
  const list = trpc.eval.listSpecialEventRules.useQuery();
  const upsert = trpc.eval.upsertSpecialEventRule.useMutation({
    onSuccess: () => {
      list.refetch();
      setDraft(EMPTY_DRAFT);
      setEditingId(null);
    },
  });
  const remove = trpc.eval.deleteSpecialEventRule.useMutation({
    onSuccess: () => list.refetch(),
  });

  const [draft, setDraft] = useState<DraftRule>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const rules = useMemo(() => list.data ?? [], [list.data]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setParseError(null);
    let pattern: Record<string, unknown>;
    try {
      pattern = JSON.parse(draft.pattern) as Record<string, unknown>;
    } catch (err) {
      setParseError((err as Error).message);
      return;
    }
    upsert.mutate({
      id: editingId ?? undefined,
      performerId: draft.performerId,
      ruleKind: draft.ruleKind,
      pattern,
      effect: { copy: draft.copy, sampleCount: draft.sampleCount },
      active: draft.active,
    });
  };

  const editingRule = useMemo(
    () => rules.find((r) => r.id === editingId) ?? null,
    [rules, editingId],
  );

  return (
    <section className="set-section">
      <div className="set-section__head">
        <h2 className="set-section__title">Special event rules</h2>
        <p className="set-section__sub">
          When a rule matches a show, the predicted-setlist surface
          replaces its prediction with an explainer card. The 0046
          migration seeds the Phish Halloween rule; add others here as
          you notice them in the wild.
        </p>
      </div>

      {rules.length === 0 ? (
        <p className="set-empty">No rules yet.</p>
      ) : (
        <div
          className="set-table"
          role="table"
          aria-label="Special event rules"
          style={{ "--set-cols": RULE_COLS } as React.CSSProperties}
        >
          <div className="set-table__head" role="row">
            <span role="columnheader">Performer</span>
            <span role="columnheader">Kind</span>
            <span role="columnheader">Source</span>
            <span role="columnheader">Active</span>
            <span role="columnheader">
              <span className="sr-only">Actions</span>
            </span>
          </div>
          {rules.map((r) => (
            <div key={r.id} className="set-table__row" role="row">
              <span className="set-table__cell set-table__cell--lead" role="cell">
                {r.performerName}
              </span>
              <span className="set-table__cell" role="cell" data-label="Kind">
                {r.ruleKind}
              </span>
              <span className="set-table__cell" role="cell" data-label="Source">
                {r.source}
              </span>
              <span className="set-table__cell" role="cell" data-label="Active">
                {r.active ? "yes" : "no"}
              </span>
              <span className="set-table__cell set-table__cell--actions" role="cell">
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => {
                    setEditingId(r.id);
                    setDraft({
                      performerId: r.performerId,
                      ruleKind: r.ruleKind as RuleKind,
                      pattern: JSON.stringify(r.pattern, null, 2),
                      copy: (r.effect as { copy?: string })?.copy ?? "",
                      sampleCount:
                        (r.effect as { sampleCount?: number })?.sampleCount ?? 5,
                      active: r.active,
                    });
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    if (confirm("Delete this rule?")) {
                      remove.mutate({ id: r.id });
                    }
                  }}
                >
                  Delete
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={onSubmit} className="dbk-card set-card set-form">
        <h3 className="set-card__title">
          {editingId ? `Edit rule ${editingRule?.id.slice(0, 8)}…` : "Add a rule"}
        </h3>
        <Field label="Performer ID (UUID)">
          <FieldInput
            type="text"
            value={draft.performerId}
            onChange={(e) =>
              setDraft((d) => ({ ...d, performerId: e.target.value }))
            }
            required
            placeholder="e.g. 9c8d9f2e-…"
          />
        </Field>
        <Field label="Rule kind">
          <select
            className="dbk-in"
            value={draft.ruleKind}
            onChange={(e) =>
              setDraft((d) => ({ ...d, ruleKind: e.target.value as RuleKind }))
            }
          >
            <option value="date_match">date_match (month/day)</option>
            <option value="venue_run">venue_run (venue name substring)</option>
            <option value="tour_name_pattern">tour_name_pattern (regex)</option>
          </select>
        </Field>
        <Field label="Pattern (JSON)" error={parseError ?? undefined}>
          <textarea
            className="dbk-in"
            value={draft.pattern}
            onChange={(e) =>
              setDraft((d) => ({ ...d, pattern: e.target.value }))
            }
            required
          />
        </Field>
        <Field label="Empty-state copy">
          <textarea
            className="dbk-in"
            value={draft.copy}
            onChange={(e) => setDraft((d) => ({ ...d, copy: e.target.value }))}
            required
            maxLength={500}
          />
        </Field>
        <Field label="Sample count (past events)">
          <FieldInput
            type="number"
            value={draft.sampleCount}
            min={1}
            max={20}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                sampleCount: Number(e.target.value) || 5,
              }))
            }
          />
        </Field>
        <label className="set-check">
          <input
            type="checkbox"
            checked={draft.active}
            onChange={(e) =>
              setDraft((d) => ({ ...d, active: e.target.checked }))
            }
          />
          Active
        </label>
        <div className="set-modal__actions">
          {editingId ? (
            <Button
              variant="soft"
              onClick={() => {
                setDraft(EMPTY_DRAFT);
                setEditingId(null);
              }}
            >
              Cancel edit
            </Button>
          ) : null}
          <Button type="submit" variant="ink" disabled={upsert.isPending}>
            {editingId ? "Save changes" : "Add rule"}
          </Button>
        </div>
      </form>
    </section>
  );
}
