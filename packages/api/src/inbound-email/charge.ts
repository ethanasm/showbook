/**
 * Who pays for a forwarded message's LLM calls.
 *
 * Mail arrives with no session, so nothing at the request edge has charged
 * anyone. This is the one place the inbound pipeline binds its Groq calls to
 * the user who owns the address: it spends one unit of that user's daily LLM
 * call quota (`enforceLLMQuota`, the same counter chat-mode Add and the Gmail
 * scan use) before the calls run, and `withLlmRetry` meters the spend.
 *
 * When the per-user dollar cap lands (`runAsUserId` from the cost-actor
 * work), wrap `fn` in it here so the spend is charged to the user's own
 * meter instead of the system allowance. Nothing else in this folder needs
 * to change.
 */

import { TRPCError } from '@trpc/server';
import { enforceLLMQuota } from '../llm-quota';

export async function chargeToUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await enforceLLMQuota(userId);
  return fn();
}

/**
 * True for "this user is out of budget for today", whichever limit said so.
 * Every daily-limit refusal in the API is a `TRPCError` with
 * TOO_MANY_REQUESTS, so this needs no import from the limit modules.
 */
export function isDailyLimit(err: unknown): boolean {
  return err instanceof TRPCError && err.code === 'TOO_MANY_REQUESTS';
}
