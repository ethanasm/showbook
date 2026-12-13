"use client";

import { Button } from "@/components/design-system/Button";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { Modal } from "@/components/design-system/Modal";
import { FestivalLineupPicker } from "./FestivalLineupPicker";
import type { FestivalLineupFlow } from "./useFestivalLineup";
import "./add.css";

interface FestivalLineupModalProps {
  open: boolean;
  onClose: () => void;
  flow: FestivalLineupFlow;
  /** Footer button label — caller decides the verb (e.g. "Add to show" vs "Save festival"). */
  submitLabel: string;
}

/**
 * The festival poster's lineup, read by the LLM, in a Datebook modal:
 * a bottom sheet under 600 wide, centred above. Shows a reading state,
 * an error state, then the picker.
 */
export function FestivalLineupModal({
  open,
  onClose,
  flow,
  submitLabel,
}: FestivalLineupModalProps) {
  if (!open) return null;

  const isExtracting = flow.phase === "extracting";
  const isError = flow.phase === "error";
  const isPicking =
    flow.phase === "picking" ||
    flow.phase === "submitting" ||
    flow.phase === "done";

  const heading =
    flow.meta?.festivalName ?? (isExtracting ? "Reading poster…" : "Festival lineup");

  return (
    <Modal title={heading} onClose={onClose} size="lg">
      {flow.meta?.startDate && (
        <p className="add-lineup-modal__sub" data-testid="festival-lineup-dates">
          {flow.meta.startDate}
          {flow.meta.endDate && flow.meta.endDate !== flow.meta.startDate
            ? ` – ${flow.meta.endDate}`
            : ""}
          {flow.meta.venueHint ? ` · ${flow.meta.venueHint}` : ""}
        </p>
      )}
      {isExtracting && (
        <div className="add-lineup-modal__state" role="status">
          <span className="add-spinner" aria-hidden="true" />
          Reading the poster and pulling artist names…
        </div>
      )}
      {isError && (
        <div className="add-lineup-modal__state">
          {flow.dailyLimit ? (
            <DailyLimitNotice
              limit={flow.dailyLimit}
              hint="You can still add the lineup by hand."
            />
          ) : (
            <p className="add-error" role="alert">
              {flow.error ?? "Extraction failed."}
            </p>
          )}
          <Button
            onClick={() => {
              flow.reset();
              onClose();
            }}
          >
            Close & try again
          </Button>
        </div>
      )}
      {isPicking && (
        <FestivalLineupPicker flow={flow} submitLabel={submitLabel} compact />
      )}
    </Modal>
  );
}
