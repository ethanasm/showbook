import { hasShowDayArrived, SHOW_STATE_ACTIONS } from "@showbook/shared";
import type { ShowState } from "@/components/design-system";

export interface StateTransition {
  label: string;
  target: ShowState;
}

/**
 * The status change a show offers right now, or null. Saved shows offer
 * "I have tickets". Shows with tickets offer "I went", but only from the
 * day of the show: before that it can only be a mis-click. Used by every
 * menu and button that changes a show's status.
 */
export function stateTransition(
  show: { state: string; date: string | null },
  nowMs: number = Date.now(),
): StateTransition | null {
  if (show.state === "watching") {
    return { label: SHOW_STATE_ACTIONS.ticketed, target: "ticketed" };
  }
  if (show.state === "ticketed" && hasShowDayArrived(show.date, nowMs)) {
    return { label: SHOW_STATE_ACTIONS.past, target: "past" };
  }
  return null;
}
