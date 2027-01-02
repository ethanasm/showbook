"use client";

import { Check, TicketCheck } from "lucide-react";
import { ATTENDANCE_CHOICES, ATTENDANCE_LABELS, SHOW_STATE_LABELS, type Attendance } from "@showbook/shared";
import { Modal } from "@/components/design-system";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { trpc } from "@/lib/trpc";

/** Attended, Missed or Sold. The last two keep the show and leave it out of every count. */
export function AttendanceModal({
  show,
  onClose,
}: {
  show: { id: string; attendance?: Attendance | null };
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const now = show.attendance ?? "attended";
  const save = trpc.shows.setAttendance.useMutation({
    meta: { successToast: "Attendance updated", errorToast: false },
    onSuccess: (saved) => {
      utils.shows.detail.setData({ showId: show.id }, (prev) =>
        prev ? { ...prev, state: saved.state, attendance: saved.attendance } : prev,
      );
      void utils.shows.invalidate();
      void utils.performers.invalidate();
      void utils.venues.invalidate();
      void utils.songs.invalidate();
      void invalidateSidebarCounts();
      onClose();
    },
  });
  return (
    <Modal title="Attendance" onClose={onClose}>
      <div className="sp-rows sp-menu" role="group" aria-label="Attendance">
        {ATTENDANCE_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            aria-pressed={choice === now}
            className="sp-row"
            // Not `disabled`, which would drop the focus while it saves.
            aria-disabled={save.isPending || undefined}
            onClick={() => {
              if (!save.isPending) save.mutate({ showId: show.id, attendance: choice });
            }}
            data-testid={`attendance-${choice}`}
          >
            <span className="sp-row__icon" aria-hidden="true">
              {choice === now ? <Check size={19} /> : <TicketCheck size={19} />}
            </span>
            <span className="sp-row__text">
              <b>{choice === "attended" ? SHOW_STATE_LABELS.past : ATTENDANCE_LABELS[choice]}</b>
            </span>
          </button>
        ))}
      </div>
      {save.error && (
        <p role="alert" className="dbk-fld__error">
          Couldn&apos;t save. Try again.
        </p>
      )}
    </Modal>
  );
}
