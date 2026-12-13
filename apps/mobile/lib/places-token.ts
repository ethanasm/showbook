/**
 * Mints a Google Places session token: a UUID v4 from `expo-crypto`
 * (already a dependency; Hermes has no `crypto.randomUUID`).
 *
 * Kept apart from `lib/places-session.ts` so that module stays free of
 * Expo imports and runs under node:test; callers pass this in as `mint`.
 */

import * as Crypto from 'expo-crypto';

export function newPlacesSessionToken(): string {
  return Crypto.randomUUID();
}
