/**
 * The one error shape for "you have hit a daily limit".
 *
 * Every daily cap (the per-user spend cap, the Places sub-caps, the AI call
 * quota, the Ticketmaster share) refuses with this, so the clients can render
 * one "daily limit reached" state instead of pattern-matching messages. The
 * tRPC error formatter in `trpc.ts` copies `limit` and `resetsAt` into
 * `error.data.dailyLimit`.
 *
 * Kept free of the governor and the database so the REST routes and the tRPC
 * setup can import it without pulling the budget layer in.
 */

import { TRPCError } from '@trpc/server';

export type DailyLimitKind =
  /** The per-user daily spend cap across every paid API. */
  | 'spend'
  /** A Google Places sub-cap (autocomplete, details or photos), or the whole app's daily Places limit. */
  | 'places'
  /** The per-user daily count of AI-assist calls, or the whole app's daily Groq limit. */
  | 'ai'
  /** The per-user daily share of the Ticketmaster key, or all users' pool. */
  | 'ticketmaster'
  /** The per-user daily share of the setlist.fm key. */
  | 'setlistfm'
  /** The deployment-wide backstop. Should never trip in normal use. */
  | 'deployment';

const MESSAGES: Record<DailyLimitKind, string> = {
  spend:
    "Daily limit reached. You've used today's allowance for venue search and AI features.",
  places: 'Daily limit reached for venue search.',
  ai: 'Daily limit reached for AI-assisted features.',
  ticketmaster: 'Daily limit reached for Ticketmaster lookups.',
  setlistfm: 'Daily limit reached for setlist.fm lookups.',
  deployment: 'Showbook has reached its daily limit for paid lookups.',
};

/** The `ai` kind's message when the whole app's Groq limit is what refused. */
export const AI_PAUSED_MESSAGE = 'AI features are paused for everyone until tomorrow.';

/** The `places` kind's message when the whole app's Places limit is what refused. */
export const PLACES_PAUSED_MESSAGE = 'Google venue search is paused for everyone until tomorrow.';

/** The instant every daily counter rolls over: the next UTC midnight. */
export function nextUtcMidnight(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
}

export interface DailyLimitInfo {
  limit: DailyLimitKind;
  /** ISO timestamp of the reset (the next UTC midnight). */
  resetsAt: string;
}

export class DailyLimitError extends TRPCError {
  readonly limit: DailyLimitKind;
  readonly resetsAt: string;

  constructor(limit: DailyLimitKind, now: Date = new Date(), message = MESSAGES[limit]) {
    super({
      code: 'TOO_MANY_REQUESTS',
      message: `${message} It resets at midnight UTC.`,
    });
    this.name = 'DailyLimitError';
    this.limit = limit;
    this.resetsAt = nextUtcMidnight(now).toISOString();
  }

  toInfo(): DailyLimitInfo {
    return { limit: this.limit, resetsAt: this.resetsAt };
  }
}

export function isDailyLimitError(err: unknown): err is DailyLimitError {
  return err instanceof DailyLimitError;
}

/**
 * A call the account's plan doesn't include (access-policy.ts). A kind of
 * daily-limit refusal so that everything which already carries on without the
 * lookup does so here too. The formatter in trpc.ts tells the two apart.
 */
export class PlanRequiredError extends DailyLimitError {
  constructor(limit: DailyLimitKind) {
    super(limit);
    this.name = 'PlanRequiredError';
    this.message = 'This is part of Showbook Pro.';
  }
}
