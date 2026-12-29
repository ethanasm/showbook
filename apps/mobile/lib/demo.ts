/**
 * Client side of the shared, read-only demo account
 * (`packages/api/src/demo.ts`). Pure, so it runs under node:test.
 */

import { DEMO_READ_ONLY_MESSAGE, isDemoReadOnly } from '@showbook/shared';
import { demoTokenEndpoint, sessionFromTokenResponse, type SessionData } from './auth-helpers';

/** True when this server has the demo switched on. Never throws. */
export async function isDemoAvailable(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(demoTokenEndpoint(apiUrl));
    if (!res.ok) return false;
    return ((await res.json()) as { enabled?: unknown } | null)?.enabled === true;
  } catch {
    return false;
  }
}

export async function fetchDemoSession(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SessionData> {
  return sessionFromTokenResponse(
    await fetchImpl(demoTokenEndpoint(apiUrl), { method: 'POST' }),
  );
}

// A refused demo write reaches its screen as a failed call, and most screens
// answer with their own toast ("We'll follow when you're back online"), which
// is untrue here. For a moment after a refusal the demo message is the only
// toast shown.
const QUIET_MS = 1500;
let refusedAt = Number.NEGATIVE_INFINITY;

/** Record a failed call. True when it was a demo refusal. */
export function noteDemoRefusal(err: unknown, now: number = Date.now()): boolean {
  if (!isDemoReadOnly(err)) return false;
  refusedAt = now;
  return true;
}

/** Whether `text` should be dropped because a demo write was just refused. */
export function isToastSilencedByDemo(text: string, now: number = Date.now()): boolean {
  return now - refusedAt < QUIET_MS && text !== DEMO_READ_ONLY_MESSAGE;
}
