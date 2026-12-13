/**
 * Who pays for a forwarded message's LLM calls.
 *
 * Mail arrives with no session, so nothing at the request edge has charged
 * anyone. This is the one place the inbound pipeline binds its Groq calls to
 * the user who owns the address. It runs them as that user (`runAsUserId`),
 * so `withLlmRetry` reserves and settles each call on the user's own daily
 * dollar meter and an exempt account is treated as exempt. Without it the
 * calls would run as the system and draw on the allowance the crons use.
 * It also spends one unit of the user's daily LLM call quota
 * (`enforceLLMQuota`, the same counter chat-mode Add and the Gmail scan
 * use) before the calls run.
 */

import { TRPCError } from '@trpc/server';
import { runAsUserId } from '../cost-actor-db';
import { enforceLLMQuota } from '../llm-quota';

export async function chargeToUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return runAsUserId(userId, async () => {
    await enforceLLMQuota(userId);
    return fn();
  });
}

/**
 * One more unit of the same quota, for the second Groq call a message can
 * make (the PDF, after the body gave nothing), so a message that costs two
 * calls counts as two.
 */
export async function chargeExtraCall(userId: string): Promise<void> {
  await enforceLLMQuota(userId);
}

/**
 * True for "this user is out of budget for today", whichever limit said so.
 * Every daily-limit refusal in the API is a `TRPCError` with
 * TOO_MANY_REQUESTS, so this needs no import from the limit modules.
 */
export function isDailyLimit(err: unknown): boolean {
  if (err instanceof TRPCError && err.code === 'TOO_MANY_REQUESTS') return true;
  // A caller that wraps the refusal in `LlmCallError`: look inside.
  const cause = (err as { underlyingCause?: unknown } | null)?.underlyingCause;
  return cause instanceof TRPCError && cause.code === 'TOO_MANY_REQUESTS';
}
