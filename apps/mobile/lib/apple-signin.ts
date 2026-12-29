/**
 * Sign in with Apple, app side. The system sheet returns a one-time code; the
 * server trades it with Apple (`apps/web/app/api/auth/apple-token/route.ts`).
 * The native module is passed in, so this runs under node:test.
 */

import { authRoute, sessionFromTokenResponse, type SessionData } from './auth-helpers';

interface AppleCredential {
  authorizationCode: string | null;
  fullName: { givenName: string | null; familyName: string | null } | null;
}

/** Null when the person closes the sheet. */
export async function requestAppleSession(args: {
  apiUrl: string;
  openSheet: () => Promise<AppleCredential>;
  fetchImpl?: typeof fetch;
}): Promise<SessionData | null> {
  let credential: AppleCredential;
  try {
    credential = await args.openSheet();
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 'ERR_REQUEST_CANCELED') return null;
    throw new Error('apple_error', { cause: err });
  }
  if (!credential.authorizationCode) throw new Error('apple_error');
  // Apple gives the name on the very first sign-in only, and only to the app. If
  // that request fails, the retry has no name and the account starts without one.
  const { givenName, familyName } = credential.fullName ?? {};
  const name = [givenName, familyName].filter(Boolean).join(' ') || null;
  const res = await (args.fetchImpl ?? fetch)(authRoute(args.apiUrl, 'apple-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: credential.authorizationCode, name }),
  });
  // A 500 here is the exchange with Apple failing; the shared message for it
  // talks about Google's settings.
  if (res.status === 401 || res.status >= 500) throw new Error('apple_error');
  return sessionFromTokenResponse(res);
}
