"use client";

import { useState } from "react";
import { Check, TicketCheck } from "lucide-react";
import { toast } from "sonner";
import { ATTENDANCE_CHOICES, ATTENDANCE_LABELS, SHOW_STATE_LABELS, type Attendance, type ShowState } from "@showbook/shared";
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
  // No answer came and the show couldn't be read either, so nobody knows.
  const [unsure, setUnsure] = useState(false);
  const saved = (next: { state: ShowState; attendance: Attendance | null }) => {
    utils.shows.detail.setData({ showId: show.id }, (prev) =>
      prev ? { ...prev, state: next.state, attendance: next.attendance } : prev,
    );
    refresh();
    toast.success("Attendance updated");
    onClose();
  };
  const refresh = () => {
    void utils.shows.invalidate();
    void utils.performers.invalidate();
    void utils.venues.invalidate();
    void utils.songs.invalidate();
    void invalidateSidebarCounts();
  };
  const save = trpc.shows.setAttendance.useMutation({
    meta: { errorToast: false },
    onMutate: () => setUnsure(false),
    onSuccess: saved,
    onError: async (err, { attendance }) => {
      if (err.data) return;
      // No answer isn't a refusal: it may have been saved.
      const latest = await utils.shows.detail.fetch({ showId: show.id }, { staleTime: 0 }).catch(() => null);
      if (!latest) {
        setUnsure(true);
        refresh();
      } else if (latest.state === "past" && (latest.attendance ?? "attended") === attendance) {
        saved(latest);
      }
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
          {unsure ? "We couldn't check whether that saved. Try again, or close this and look later." : "Couldn't save. Try again."}
        </p>
      )}
    </Modal>
  );
}
