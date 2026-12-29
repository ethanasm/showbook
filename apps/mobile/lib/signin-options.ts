/**
 * Which ways in the server offers besides Google. Asking the server means a
 * switch there changes the sign-in screen without an app update. Pure, so it
 * runs under node:test.
 */

import { authRoute } from './auth-helpers';

export interface SignInOptions {
  demo: boolean;
  apple: boolean;
}

/** Everything off when the server can't be asked. Never throws. */
export async function fetchSignInOptions(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SignInOptions> {
  try {
    const res = await fetchImpl(authRoute(apiUrl, 'options'));
    const body = res.ok ? ((await res.json()) as Partial<SignInOptions> | null) : null;
    return { demo: body?.demo === true, apple: body?.apple === true };
  } catch {
    return { demo: false, apple: false };
  }
}
