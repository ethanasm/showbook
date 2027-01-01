/**
 * Optimistic mutation runners.
 *
 * Order:
 *   1. Snapshot whatever the optimistic step needs to roll back, then apply
 *      the optimistic patch (cache writes, badge updates, etc.).
 *   2. Persist a `pending_writes` row in the outbox.
 *   3. Wait for any earlier write to the same record (`outbox-order.ts`).
 *   4. Fire the network call, unless the session has ended since. The call
 *      would carry the next person's session, so the row waits for its owner.
 *   5a. Success → drop the outbox row, run `reconcile` so the cache picks
 *       up the canonical server payload.
 *   5b. The server can't be reached → the row stays and the replay sends it.
 *   5c. The server turned it down → drop the row, roll back, throw.
 *
 * A roll back after sign-out does nothing: the cache is someone else's by then.
 *
 * The two runners differ in 5b. `saveOrQueue` treats a queued write as saved:
 * the patch stays on screen and it returns `{ status: 'queued' }`. Prefer it:
 * a screen that says "try again" about a write that is already queued gets
 * the same thing saved twice. `runOptimisticMutation` rolls back and throws,
 * for callers that explain the queued state themselves.
 *
 * Every dependency but the session counter is injected, so the runners are
 * unit-testable without React Native, expo-sqlite, or a live tRPC client.
 */

import { cacheSession } from '../cache/db';
import type { Outbox, PendingMutation, PendingWrite } from '../cache/outbox';
import {
  replaces,
  requestOutboxSync,
  withTargetLock,
  writeTarget,
} from '../cache/outbox-order';
import { classifyError, isTerminal, shouldQueue } from '../write-errors';

export interface MutationContext<TInput, TSnapshot, TResult> {
  mutation: PendingMutation;
  input: TInput;
  outbox: Outbox;
  call: (input: TInput) => Promise<TResult>;
  optimistic?: {
    /** Snapshot the cache so we can roll back if the call fails. */
    snapshot: () => TSnapshot;
    /** Apply the optimistic update. */
    apply: (input: TInput) => void;
    /** Restore the cache to the snapshot. Called on failure. */
    rollback: (snapshot: TSnapshot) => void;
  };
  /** Reconcile the cache with the server payload after success. */
  reconcile?: (result: TResult, input: TInput) => void;
  /** Stable id for the pending row — tests pass one in. */
  pendingId?: string;
  /**
   * When provided and it returns true for the failure, the pending
   * outbox row is DROPPED instead of retained, on top of the failures the
   * server would repeat anyway (`isTerminal`). The original error is
   * re-thrown either way.
   */
  dropOnFailure?: (err: unknown) => boolean;
}

/**
 * The server answered and said no (a 4xx), so sending the same write again
 * would fail the same way. False for a lost connection or a server error.
 */
export function wasRefused(err: unknown): boolean {
  const status =
    (err as { data?: { httpStatus?: number } } | null | undefined)?.data?.httpStatus ?? 0;
  return status >= 400 && status < 500;
}

export interface MutationResult<TResult> {
  result: TResult;
  pendingId: string;
}

export type SaveOutcome<TResult> =
  | { status: 'saved'; result: TResult; pendingId: string }
  | {
      status: 'queued';
      pendingId: string;
      /** The session has expired: it syncs after the next sign-in. */
      signedOut: boolean;
    };

type Attempt<TResult> =
  | { kind: 'saved'; result: TResult }
  /** Not sent: an older write to the same record has to go first, or its owner signed out. */
  | { kind: 'waiting'; signedOut: boolean }
  | { kind: 'failed'; err: unknown; replaced: PendingWrite[] };

function start<TInput, TSnapshot, TResult>(
  ctx: MutationContext<TInput, TSnapshot, TResult>,
): { attempt: Promise<Attempt<TResult> & { pendingId: string }>; rollback: () => void } {
  // Capture whether we took a snapshot in a separate boolean so a
  // legitimate `undefined` snapshot (e.g. "the cache had no entry yet")
  // still triggers rollback on failure.
  const { optimistic, outbox } = ctx;
  const snapshot = optimistic?.snapshot();
  optimistic?.apply(ctx.input);
  const session = cacheSession();
  const rollback = (): void => {
    // After sign-out the snapshot is the old account's data in an empty cache.
    if (cacheSession() === session) optimistic?.rollback(snapshot as TSnapshot);
  };

  const write = { mutation: ctx.mutation, payload: ctx.input as unknown };
  const enqueued = outbox.enqueue({ id: ctx.pendingId, ...write }).then(async ({ id }) => ({
    id,
    readable: Boolean(await outbox.get(id).catch(() => null)),
  }));
  // Handled below; this only stops a warning while standing in line.
  enqueued.catch(() => undefined);
  // Taking the place in line before the row exists keeps a replay that finds
  // the row from sending it first.
  const attempt = withTargetLock(writeTarget(write), async () => {
    const { id: pendingId, readable } = await enqueued;
    const rows = await outbox.list();
    const waiting = { kind: 'waiting' as const, pendingId, signedOut: false };
    // Nothing is awaited between here and the call, so this holds for it too.
    if (cacheSession() !== session) return { ...waiting, signedOut: true };
    const mine = rows.findIndex((r) => r.id === pendingId);
    // Discarded while standing in line.
    if (readable && mine < 0) return waiting;
    // A newer save is behind this one. This row stays until that one lands.
    if (rows.slice(mine + 1).some((r) => replaces(r, write))) {
      return waiting;
    }
    const older = rows.slice(0, Math.max(mine, 0));
    const replaced = older.filter((r) => replaces(write, r));
    const target = writeTarget(write);
    if (older.some((r) => !r.refused && !replaced.includes(r) && writeTarget(r) === target)) {
      if (readable) await collapse(ctx, replaced);
      requestOutboxSync();
      return waiting;
    }
    try {
      const result = await ctx.call(ctx.input);
      for (const row of [...replaced, { id: pendingId }]) await outbox.drop(row.id);
      return { kind: 'saved' as const, result, pendingId };
    } catch (err) {
      return { kind: 'failed' as const, err, pendingId, replaced };
    }
  });
  return { attempt, rollback };
}

type Failed = { err: unknown; replaced: PendingWrite[] };
type Queue = Pick<MutationContext<unknown, unknown, unknown>, 'mutation' | 'outbox'>;

/** One pending change per note is enough, once the newest is safely queued. */
async function collapse({ mutation, outbox }: Queue, replaced: PendingWrite[]): Promise<void> {
  // A delete doesn't hold the edits it replaces, and may still be refused.
  if (mutation === 'shows.delete') return;
  for (const row of replaced) await outbox.drop(row.id);
}

/** The write stays queued, unless it was discarded while it was being sent. */
async function keep(queue: Queue, pendingId: string, failed: Failed): Promise<void> {
  if (!(await queue.outbox.get(pendingId).catch(() => null))) return;
  await queue.outbox.recordFailure(pendingId, classifyError(failed.err).message);
  await collapse(queue, failed.replaced);
}

/** The write is dropped, so an older save it replaced is the latest again. */
async function giveUp({ outbox }: Queue, pendingId: string, failed: Failed): Promise<void> {
  await outbox.drop(pendingId);
  if (failed.replaced.length > 0) requestOutboxSync();
}

/**
 * Save now, or keep the change on the phone and sync it later. Throws only
 * when the server turned the change down, and then nothing stays queued.
 */
export async function saveOrQueue<TInput, TSnapshot, TResult>(
  ctx: Omit<MutationContext<TInput, TSnapshot, TResult>, 'dropOnFailure'>,
): Promise<SaveOutcome<TResult>> {
  const { attempt, rollback } = start(ctx);
  const done = await attempt;
  const { pendingId } = done;
  if (done.kind === 'saved') {
    ctx.reconcile?.(done.result, ctx.input);
    return { status: 'saved', result: done.result, pendingId };
  }
  if (done.kind === 'waiting') return { status: 'queued', pendingId, signedOut: done.signedOut };
  const { status } = classifyError(done.err);
  if (shouldQueue(done.err)) {
    await keep(ctx, pendingId, done);
    return { status: 'queued', pendingId, signedOut: status === 401 };
  }
  await giveUp(ctx, pendingId, done);
  rollback();
  throw done.err;
}

/**
 * Several saves from one tap. They all start at once, so each belongs to
 * whoever tapped; waiting for one before starting the next would hand the rest
 * to the next person if this one signed out meanwhile. Writes to the same
 * record still go out in order.
 */
export async function saveTogether<TKey>(
  keys: readonly TKey[],
  save: (key: TKey) => Promise<SaveOutcome<unknown>>,
): Promise<{
  /** Saved or queued. */
  done: TKey[];
  queued: { signedOut: boolean } | null;
  /** The first one the server turned down. */
  failed: { err: unknown } | null;
}> {
  const results = await Promise.allSettled(keys.map(save));
  const queued = results.flatMap((r) =>
    r.status === 'fulfilled' && r.value.status === 'queued' ? [r.value] : [],
  );
  const refused = results.find((r) => r.status === 'rejected');
  return {
    done: keys.filter((_, i) => results[i]!.status === 'fulfilled'),
    queued: queued.length > 0 ? { signedOut: queued.some((q) => q.signedOut) } : null,
    failed: refused ? { err: refused.reason } : null,
  };
}

/** What to tell the user about a queued write. */
export function queuedMessage(outcome: { signedOut: boolean }): string {
  return outcome.signedOut
    ? "Saved on this phone. It'll sync when you sign in again."
    : "Saved on this phone. It'll sync when you're back online.";
}

export async function runOptimisticMutation<TInput, TSnapshot, TResult>(
  ctx: MutationContext<TInput, TSnapshot, TResult>,
): Promise<MutationResult<TResult>> {
  const { attempt, rollback } = start(ctx);
  const done = await attempt;
  const { pendingId } = done;
  if (done.kind === 'saved') {
    ctx.reconcile?.(done.result, ctx.input);
    return { result: done.result, pendingId };
  }
  rollback();
  if (done.kind === 'waiting') throw new Error(queuedMessage(done));

  const { err } = done;
  // A throwing classifier must never mask the original error or skip
  // the outbox bookkeeping — treat it as "keep the row".
  let drop = isTerminal(err);
  if (!drop && ctx.dropOnFailure) {
    try {
      drop = ctx.dropOnFailure(err);
    } catch {
      drop = false;
    }
  }
  if (drop) await giveUp(ctx, pendingId, done);
  else await keep(ctx, pendingId, done);
  throw err;
}
