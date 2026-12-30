/**
 * Optimistic mutation runners.
 *
 * Order:
 *   1. Snapshot whatever the optimistic step needs to roll back, then apply
 *      the optimistic patch (cache writes, badge updates, etc.).
 *   2. Persist a `pending_writes` row in the outbox.
 *   3. Wait for any earlier write to the same record (`outbox-order.ts`).
 *   4. Fire the network call.
 *   5a. Success → drop the outbox row, run `reconcile` so the cache picks
 *       up the canonical server payload.
 *   5b. The server can't be reached → the row stays and the replay sends it.
 *   5c. The server turned it down → drop the row, roll back, throw.
 *
 * The two runners differ in 5b. `saveOrQueue` treats a queued write as saved:
 * the patch stays on screen and it returns `{ status: 'queued' }`. Prefer it:
 * a screen that says "try again" about a write that is already queued gets
 * the same thing saved twice. `runOptimisticMutation` rolls back and throws,
 * for callers that explain the queued state themselves.
 *
 * Every dependency is injected so the runners are unit-testable without
 * React Native, expo-sqlite, or a live tRPC client.
 */

import type { Outbox, PendingMutation } from '../cache/outbox';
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
  /** Not sent: an older write to the same record has to go first. */
  | { kind: 'waiting' }
  | { kind: 'failed'; err: unknown };

function start<TInput, TSnapshot, TResult>(
  ctx: MutationContext<TInput, TSnapshot, TResult>,
): { attempt: Promise<Attempt<TResult> & { pendingId: string }>; rollback: () => void } {
  // Capture whether we took a snapshot in a separate boolean so a
  // legitimate `undefined` snapshot (e.g. "the cache had no entry yet")
  // still triggers rollback on failure.
  const { optimistic, outbox } = ctx;
  const snapshot = optimistic?.snapshot();
  optimistic?.apply(ctx.input);
  const rollback = (): void => optimistic?.rollback(snapshot as TSnapshot);

  const write = { mutation: ctx.mutation, payload: ctx.input as unknown };
  const enqueued = outbox.enqueue({ id: ctx.pendingId, ...write });
  // Handled below; this only stops a warning while standing in line.
  enqueued.catch(() => undefined);
  // Taking the place in line before the row exists keeps a replay that finds
  // the row from sending it first.
  const attempt = withTargetLock(writeTarget(write), async () => {
    const { id: pendingId } = await enqueued;
    const rows = await outbox.list();
    const mine = rows.findIndex((r) => r.id === pendingId);
    if (mine >= 0) {
      // A newer save came in while this one stood in line.
      if (rows.slice(mine + 1).some((r) => replaces(r, write))) {
        await outbox.drop(pendingId);
        return { kind: 'waiting' as const, pendingId };
      }
      const target = writeTarget(write);
      let blocked = false;
      for (const older of rows.slice(0, mine)) {
        if (replaces(write, older)) await outbox.drop(older.id);
        else if (!older.refused && writeTarget(older) === target) blocked = true;
      }
      if (blocked) {
        requestOutboxSync();
        return { kind: 'waiting' as const, pendingId };
      }
    }
    try {
      const result = await ctx.call(ctx.input);
      await outbox.drop(pendingId);
      return { kind: 'saved' as const, result, pendingId };
    } catch (err) {
      return { kind: 'failed' as const, err, pendingId };
    }
  });
  return { attempt, rollback };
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
  if (done.kind === 'waiting') return { status: 'queued', pendingId, signedOut: false };
  const { status, message } = classifyError(done.err);
  if (shouldQueue(done.err)) {
    await ctx.outbox.recordFailure(pendingId, message);
    return { status: 'queued', pendingId, signedOut: status === 401 };
  }
  await ctx.outbox.drop(pendingId);
  rollback();
  throw done.err;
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
  if (done.kind === 'waiting') throw new Error(queuedMessage({ signedOut: false }));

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
  if (drop) await ctx.outbox.drop(pendingId);
  else await ctx.outbox.recordFailure(pendingId, classifyError(err).message);
  throw err;
}
