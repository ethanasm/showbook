/**
 * Client side of the shared, read-only demo account
 * (`packages/api/src/demo.ts`). Pure, so it runs under node:test.
 */

import { DEMO_READ_ONLY_MESSAGE, isDemoReadOnly } from '@showbook/shared';
import { authRoute, sessionFromTokenResponse, type SessionData } from './auth-helpers';

export async function fetchDemoSession(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SessionData> {
  return sessionFromTokenResponse(
    await fetchImpl(authRoute(apiUrl, 'demo-token'), { method: 'POST' }),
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
