/** Where `SubscriptionGate` sends the user when something about the account changes. */

import { needsSubscription, type SubscriptionStatus } from '@showbook/shared';

export const PAYWALL = '/subscribe';

/**
 * Whether the account has to subscribe first. Never offline: the last answer
 * is kept on the phone and may be old, nobody can subscribe there, and the
 * server refuses the account anyway.
 */
export function isHeld(input: {
  signedIn: boolean;
  online: boolean;
  status: Pick<SubscriptionStatus, 'state'> | null | undefined;
}): boolean {
  return input.signedIn && input.online && needsSubscription(input.status);
}

/** `hold` goes to the subscribe screen, `release` back into the app. */
export function gateMove(input: {
  held: boolean;
  wasHeld: boolean;
  signedIn: boolean;
  pathname: string;
}): 'hold' | 'release' | null {
  if (input.held) return input.pathname === PAYWALL ? null : 'hold';
  return input.wasHeld && input.signedIn && input.pathname === PAYWALL ? 'release' : null;
}
