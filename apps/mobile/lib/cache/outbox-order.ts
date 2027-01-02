/**
 * Keeps queued writes to the same thing in order.
 *
 * A note saved after an older note must not lose to it, whether the older one
 * is still in the outbox, on its way to the server, or being replayed. Three
 * rules, shared by `lib/mutations` (direct writes) and `lib/network` (replay):
 *
 *   1. Writes with the same `writeTarget` go out one at a time
 *      (`withTargetLock`), so a replay never re-sends a write that is still
 *      in flight.
 *   2. A write that replaces an older one outright (`replaces`) is sent in its
 *      place. The older one is dropped once the newer one has landed or
 *      is itself queued, so a refusal of the newer one doesn't take both.
 *   3. A write waits in the outbox while an older one for its target does.
 */

import type { PendingMutation, PendingWrite } from './outbox';

type Write = Pick<PendingWrite, 'mutation' | 'payload'>;

const TARGET_FIELD: Record<string, string> = {
  venues: 'venueId',
  performers: 'performerId',
  discover: 'announcementId',
  spotify: 'showId',
  appleMusic: 'showId',
};

/** The one record a write changes. Writes to different targets are independent. */
export function writeTarget({ mutation, payload }: Write): string {
  const input = (payload ?? {}) as Record<string, unknown>;
  const [router] = mutation.split('.') as [string];
  if (router === 'preferences') {
    return mutation === 'preferences.update' ? 'preferences' : 'regions';
  }
  if (router === 'shows') {
    const id = mutation === 'shows.create' ? input.id : input.showId;
    // Without an id (queued by an older version) it can only stand alone.
    return typeof id === 'string' ? `show:${id}` : `${mutation}:${JSON.stringify(input)}`;
  }
  // A playlist is made from a show but doesn't change it.
  const id = input[TARGET_FIELD[router] ?? ''];
  return typeof id === 'string' ? `${router}:${id}` : mutation;
}

/**
 * Each of these sends the whole value, so only the newest one matters. Not
 * `shows.setPlan`, which changes only the fields edited since the one before.
 */
const WHOLE_VALUE: ReadonlySet<PendingMutation> = new Set<PendingMutation>([
  'shows.setNotes',
  'shows.setAttendance',
  'shows.setSetlist',
  'shows.setTicketStatus',
]);

/** Whether sending `newer` makes the older write to the same target pointless. */
export function replaces(newer: Write, older: Write): boolean {
  if (writeTarget(newer) !== writeTarget(older)) return false;
  if (newer.mutation === 'shows.delete') return older.mutation !== 'shows.create';
  if (newer.mutation !== older.mutation || !WHOLE_VALUE.has(newer.mutation)) return false;
  if (newer.mutation !== 'shows.setSetlist') return true;
  const performer = (w: Write): unknown => (w.payload as { performerId?: unknown }).performerId;
  return performer(newer) === performer(older);
}

const tails = new Map<string, Promise<unknown>>();

/**
 * Run `fn` once every earlier call for the same target has settled. The place
 * in line is taken synchronously.
 */
export function withTargetLock<T>(target: string, fn: () => Promise<T>): Promise<T> {
  const before = tails.get(target) ?? Promise.resolve();
  const run = before.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  tails.set(target, tail);
  void tail.then(() => {
    if (tails.get(target) === tail) tails.delete(target);
  });
  return run;
}

const listeners = new Set<() => void>();

/** Ask whoever owns the replay to run it soon. */
export function requestOutboxSync(): void {
  for (const listener of listeners) listener();
}

export function onOutboxSyncRequested(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
