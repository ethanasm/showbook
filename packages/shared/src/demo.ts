/**
 * The shared, read-only demo account (see `packages/api/src/demo.ts`).
 * Every other account id is a random UUID, so nobody can sign up as this one.
 */
export const DEMO_USER_ID = 'showbook-demo';

/** `.invalid` is reserved (RFC 2606): no mail and no Google account can match. */
export const DEMO_USER_EMAIL = 'demo@showbook.invalid';

export const DEMO_READ_ONLY_MESSAGE =
  "This is the demo, so changes aren't saved. Sign in to start your own.";

/** Server only: a client bundle has no such variable and reads false. */
export function isDemoEnabled(): boolean {
  return process.env.SHOWBOOK_DEMO_ENABLED === '1';
}

export function isDemoUserId(id: string | null | undefined): boolean {
  return id === DEMO_USER_ID;
}

/** True for the refusal every mutation gets in the demo (`data.demoReadOnly`). */
export function isDemoReadOnly(err: unknown): boolean {
  const data = (err as { data?: { demoReadOnly?: unknown } } | null | undefined)?.data;
  return data?.demoReadOnly === true;
}

/** Whether a demo cookie's payload may go on being used. */
export function demoSessionOpen(token: Record<string, unknown>): boolean {
  return isDemoEnabled() && typeof token.demoUntil === 'number' && Date.now() < token.demoUntil;
}
