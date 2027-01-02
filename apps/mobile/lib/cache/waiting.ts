/** What a show looks like with the changes to it that are still waiting to sync. */

import { type Memory, withMemory } from '@showbook/shared';
import type { PendingWrite } from './outbox';

type Waiting = Pick<PendingWrite, 'mutation' | 'payload'>;

export function waitingFor(showId: string, entries: readonly PendingWrite[]): PendingWrite[] {
  return entries.filter((w) => !w.refused && (w.payload as { showId?: string } | null)?.showId === showId);
}

/**
 * The note, in the order it was changed: a whole note replaces, a memory goes
 * below. The saved copy may hold either already, so a memory is added once,
 * and again only under a whole note that replaced it.
 */
export function noteWithWaiting(
  show: { notes?: string | null; memoryIds?: string[] | null },
  waiting: readonly Waiting[],
): string | null {
  return waiting.reduce<{ notes?: string | null; memoryIds?: string[] | null }>((was, { mutation, payload }) => {
    if (mutation === 'shows.setNotes') return { notes: (payload as { notes: string | null }).notes };
    return mutation === 'shows.addMemory' ? withMemory(was, payload as Memory) : was;
  }, show).notes ?? null;
}
