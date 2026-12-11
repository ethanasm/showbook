/**
 * Row actions for the lineup editor (Add and Edit). Datebook allows one
 * icon button on a list row, the More button, so remove, reorder and
 * "change artist" live in the row's action sheet. Move up / down also
 * give reordering where drag can't run (Expo Web, screen readers).
 *
 * Pure so it sits inside the `lib/**` coverage gate.
 */

import type { PerformerRow, ShowFormKind } from './showForm';

export type LineupRowActionId = 'change' | 'up' | 'down' | 'remove';

export interface LineupRowAction {
  id: LineupRowActionId;
  label: string;
  destructive?: boolean;
}

/** What a row is called in its More button and sheet title. */
export function lineupRowLabel(row: PerformerRow, kind: ShowFormKind): string {
  const name = row.name.trim();
  if (name) return name;
  if (kind === 'theatre') return 'this cast member';
  return 'this artist';
}

export function lineupRowActions(
  row: PerformerRow,
  index: number,
  count: number,
  kind: ShowFormKind,
): LineupRowAction[] {
  const out: LineupRowAction[] = [];
  if (row.name.trim()) {
    out.push({ id: 'change', label: kind === 'theatre' ? 'Change cast member' : 'Change artist' });
  }
  if (index > 0) out.push({ id: 'up', label: 'Move up' });
  if (index < count - 1) out.push({ id: 'down', label: 'Move down' });
  out.push({
    id: 'remove',
    label: kind === 'theatre' ? 'Remove from cast' : 'Remove from lineup',
    destructive: true,
  });
  return out;
}

/** Moves the row with `id` by `delta` places, clamped to the list. Same array if nothing moves. */
export function moveLineupRow(rows: PerformerRow[], id: string, delta: number): PerformerRow[] {
  const from = rows.findIndex((r) => r.id === id);
  if (from < 0 || !Number.isFinite(delta) || delta === 0) return rows;
  const to = Math.max(0, Math.min(rows.length - 1, from + Math.trunc(delta)));
  if (to === from) return rows;
  const next = rows.slice();
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row!);
  return next;
}
