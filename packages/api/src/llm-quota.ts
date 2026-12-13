/**
 * LLM quota knobs and enforcement.
 *
 * Two different limits apply to a user-initiated LLM call:
 *
 * - The **daily call quota** here (`SHOWBOOK_LLM_CALLS_PER_DAY`, default 50),
 *   a count, enforced at the tRPC edge by `enforceLLMQuota`.
 * - The **daily spend cap** (`spend.ts`), dollars, enforced inside
 *   `withLlmRetry` for whoever the current cost actor is. That one needs no
 *   call here: it runs at the point the money is spent, so a procedure that
 *   forgets `enforceLLMQuota` is still capped.
 *
 * Counters are durable (`budget.ts`, `mcp-budget-governor` over Postgres).
 * Refusals throw `DailyLimitError` (a `TRPCError` with TOO_MANY_REQUESTS).
 */

import { enforceBulkScanQuota, enforceLLMCallQuota } from './budget';

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function llmDailyQuota(): number {
  return readPositiveInt('SHOWBOOK_LLM_CALLS_PER_DAY', 50);
}

export function bulkScanHourlyQuota(): number {
  return readPositiveInt('SHOWBOOK_BULK_SCAN_PER_HOUR', 5);
}

export function bulkScanMessageCap(): number {
  return readPositiveInt('SHOWBOOK_BULK_SCAN_MESSAGE_CAP', 200);
}

/** Admit one user-initiated LLM call against the caller's daily call quota. */
export async function enforceLLMQuota(userId: string): Promise<void> {
  await enforceLLMCallQuota(userId, llmDailyQuota());
}

export async function enforceBulkScanRateLimit(userId: string): Promise<void> {
  await enforceBulkScanQuota(userId, bulkScanHourlyQuota());
}
