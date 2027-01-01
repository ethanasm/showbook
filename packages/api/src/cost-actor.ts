/**
 * Who pays for the paid call that is about to happen.
 *
 * The per-user daily spend cap (`spend.ts`) has to charge every Google Places
 * and Groq call to the user who caused it. Those calls sit several layers
 * below the tRPC procedures (`shows.create` -> `matchOrCreateVenue` ->
 * `geocodeVenue` -> `autocomplete`), and threading a userId through every
 * signature in between would leave the cap one forgotten argument away from a
 * bypass. So the actor rides in AsyncLocalStorage: the request edge sets it
 * once, and the clients that spend money read it at the point of spending.
 *
 * Three kinds of actor:
 * - `user` - a signed-in user. Charged to their own daily meter, refused at
 *   the cap.
 * - `user` with `exempt: true` - an address on `SHOWBOOK_COST_EXEMPT_EMAILS`
 *   (the operator). Spend is still recorded, but nothing is refused.
 * - `system` - crons and anything else with no user behind it. Charged to a
 *   fixed daily system allowance.
 *
 * No store means `system`. That is the safe default: a code path that forgot
 * to set an actor draws on a small fixed allowance, not on an unmetered one.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { WorkTarget } from './access-policy';

export type CostActor =
  | { kind: 'user'; userId: string; exempt: boolean; target?: WorkTarget }
  | { kind: 'system' };

const SYSTEM_ACTOR: CostActor = Object.freeze({ kind: 'system' });

const storage = new AsyncLocalStorage<CostActor>();

export function currentCostActor(): CostActor {
  return storage.getStore() ?? SYSTEM_ACTOR;
}

// On globalThis like the job queue: the website and the jobs can load this
// module separately in one process.
const globalForClosed = globalThis as unknown as { __showbookClosedActors?: Set<string> };
const closed = (globalForClosed.__showbookClosedActors ??= new Set<string>());

/**
 * Stop a user's spending for good, because their account is being deleted.
 * Work already running (a Gmail scan takes minutes) would otherwise go on
 * charging counters that no account has any more.
 */
export function closeCostActor(userId: string): void {
  closed.add(userId);
}

/** Undo `closeCostActor` when the deletion failed. */
export function reopenCostActor(userId: string): void {
  closed.delete(userId);
}

export function isClosedActor(actor: CostActor): boolean {
  return actor.kind === 'user' && closed.has(actor.userId);
}

/** Run `fn` with every paid call inside it charged to `userId`. */
export function runAsUser<T>(
  user: { userId: string; exempt?: boolean },
  fn: () => T,
): T {
  return storage.run(
    { kind: 'user', userId: user.userId, exempt: user.exempt === true },
    fn,
  );
}

/**
 * Say which show or venue the work inside is for. A free show pass covers only
 * its own (access-policy.ts). Name it from a row that was read as the user's
 * own, or from the input the work really uses, never from a spare field.
 */
export function runForTarget<T>(target: WorkTarget, fn: () => T): T {
  const actor = currentCostActor();
  return actor.kind === 'user' ? storage.run({ ...actor, target }, fn) : fn();
}

/** Run `fn` with every paid call inside it charged to the system allowance. */
export function runAsSystem<T>(fn: () => T): T {
  return storage.run(SYSTEM_ACTOR, fn);
}

export function parseExemptEmails(env: string | undefined): string[] {
  return (env ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * True when `email` is on `SHOWBOOK_COST_EXEMPT_EMAILS` (comma-separated,
 * case-insensitive). Closed by default: an unset list exempts no one. The
 * list lives in the deployment's env, never in the repo.
 */
export function isCostExemptEmail(
  email: string | null | undefined,
  list: string[] = parseExemptEmails(process.env.SHOWBOOK_COST_EXEMPT_EMAILS),
): boolean {
  if (!email || list.length === 0) return false;
  return list.includes(email.toLowerCase());
}
