/**
 * Pure auth helpers — no React Native or Expo imports.
 *
 * Lives separately from auth.ts so it can be imported in node:test without
 * pulling in expo-secure-store / expo-auth-session (mirrors theme.ts /
 * theme-utils.ts split from Task 4).
 */

import { SIGNIN_EMAIL_TAKEN } from '@showbook/shared';

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
}

export interface SessionData {
  token: string;
  user: SessionUser;
}

/**
 * Exchange a Google ID token for a NextAuth-compatible JWT by calling the
 * web app's `/api/auth/mobile-token` endpoint (see
 * `apps/web/app/api/auth/mobile-token/route.ts`).
 *
 * Throws:
 *   - `invalid_google_token` (401)
 *   - `access_denied` (403, allowlist rejection)
 *   - `at_capacity` (403, new account refused: the server is at its user limit)
 *   - `email_taken` (403, another account has the address and this sign-in may not open it)
 *   - `server_error_<status>` (any other non-2xx)
 *   - `invalid_response` (malformed body)
 *   - re-raises network errors from `fetch`
 *
 * `fetchImpl` is injectable for tests; defaults to global fetch.
 */
export async function exchangeGoogleIdTokenForSession(args: {
  idToken: string;
  apiUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<SessionData> {
  const { idToken, apiUrl, fetchImpl = fetch } = args;
  const endpoints = mobileTokenEndpointCandidates(apiUrl);
  let res: Response;
  let lastNetworkError: unknown;
  let lastEndpoint = '';
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken }),
  };

  for (const endpoint of endpoints) {
    lastEndpoint = endpoint;
    try {
      res = await fetchImpl(endpoint, init);
      return await sessionFromTokenResponse(res);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      lastNetworkError = err;
    }
  }

  throw new Error(apiUnreachableErrorMessage(lastNetworkError, lastEndpoint));
}

/** Read a `{ token, user }` response, turning refusals into sign-in errors. */
export async function sessionFromTokenResponse(res: Response): Promise<SessionData> {
  if (res.status === 401) throw new Error('invalid_google_token');
  if (res.status === 403) {
    // Three refusals share the status: the allowlist, a deployment that has
    // stopped taking new accounts, and an address another account has.
    const body: unknown = await res.json().catch(() => null);
    const code =
      typeof body === 'object' && body !== null
        ? (body as { error?: unknown }).error
        : undefined;
    throw new Error(code === 'at_capacity' || code === 'email_taken' ? code : 'access_denied');
  }
  if (res.status === 429) throw new Error('rate_limited');
  if (!res.ok) throw new Error(`server_error_${res.status}`);

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new Error('invalid_response');
  }
  if (!isSessionData(data)) {
    throw new Error('invalid_response');
  }
  return data;
}

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.message.startsWith('api_unreachable:') || /network|fetch|request|connection|certificate|ssl|tls/i.test(err.message);
}

export function mobileTokenEndpointCandidates(apiUrl: string): string[] {
  const primary = mobileTokenEndpoint(apiUrl);
  const url = new URL(primary);
  const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (!isLocalhost) return [primary];

  const candidates = [primary];
  const add = (protocol: 'http:' | 'https:', hostname: string) => {
    const next = new URL(primary);
    next.protocol = protocol;
    next.hostname = hostname;
    const value = next.toString();
    if (!candidates.includes(value)) candidates.push(value);
  };

  add(url.protocol as 'http:' | 'https:', url.hostname === 'localhost' ? '127.0.0.1' : 'localhost');
  add('http:', 'localhost');
  add('http:', '127.0.0.1');
  return candidates;
}

function apiUnreachableErrorMessage(err: unknown, endpoint?: string): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'request failed';
  const detail = raw.replace(/\s+/g, ' ').slice(0, 140);
  if (endpoint) {
    return `api_unreachable:${detail || 'request failed'} (${endpoint})`;
  }
  return detail ? `api_unreachable:${detail}` : 'api_unreachable';
}

/**
 * Translate a thrown sign-in error into a human-readable, end-user message.
 * Network errors and unknown errors become a generic "couldn't sign you in".
 */
export function describeSignInError(err: unknown): string {
  if (err instanceof Error) {
    switch (err.message) {
      case 'api_url_invalid':
        return 'Sign-in is not configured: EXPO_PUBLIC_API_URL must be a full http:// or https:// URL.';
      case 'api_unreachable':
        return 'Showbook is not reachable. Start the web app and make EXPO_PUBLIC_API_URL point to it.';
      case 'expo_go_oauth_unsupported':
        return 'Google sign-in cannot run in Expo Go. Run pnpm mobile:ios to install the Showbook development client, then open Showbook.';
      case 'invalid_google_token':
        return 'Google rejected the sign-in token. Check GOOGLE_OAUTH_MOBILE_AUDIENCES on the web app.';
      case 'access_denied':
        return 'Access denied. Contact the admin to be added to the allowlist.';
      case 'at_capacity':
        return "Showbook isn't taking new accounts right now. Every place on this server is taken.";
      case 'email_taken':
        return SIGNIN_EMAIL_TAKEN;
      case 'invalid_response':
        return "The server's response wasn't what we expected. Try again.";
      case 'oauth_dismissed':
        return 'Sign-in was cancelled.';
      case 'oauth_error':
        return 'Google sign-in failed. Please try again.';
      case 'apple_error':
        return 'Apple sign-in failed. Please try again.';
      case 'rate_limited':
        return 'Too many sign-in attempts. Wait a minute and try again.';
      default:
        if (err.message.startsWith('api_unreachable:')) {
          const detail = err.message.slice('api_unreachable:'.length);
          return `Showbook is not reachable. Native fetch failed: ${detail}`;
        }
        if (err.message === 'server_error_500') {
          return 'Showbook sign-in is misconfigured. Check AUTH_SECRET and GOOGLE_OAUTH_MOBILE_AUDIENCES on the web app.';
        }
        if (err.message.startsWith('server_error_')) {
          return "We couldn't reach Showbook. Please try again in a moment.";
        }
    }
  }
  return "We couldn't sign you in. Please check your connection and try again.";
}

/**
 * E2E test mode — Maestro-only escape hatch for the sign-in flow.
 *
 * Active only when the build-time env var EXPO_PUBLIC_E2E_MODE === '1'.
 * That var is set exclusively by the `e2e` EAS profile (see eas.json) so
 * production / TestFlight / Play Store builds CAN'T enable it. Helpers are
 * inert if the env var is unset.
 *
 * Contract — when active, instead of running real Google OAuth, signIn
 * reads a pre-baked Showbook session from one of two sources, in order:
 *
 *   1. The bundle-time env vars `EXPO_PUBLIC_E2E_TEST_TOKEN` and
 *      `EXPO_PUBLIC_E2E_TEST_USER_JSON`. These are inlined at build
 *      time by the `e2e` CI workflow before `expo prebuild`, so the
 *      sign-in tap works without any in-app deeplink seeding step.
 *   2. SecureStore keys `e2e.test-token` and `e2e.test-user` — kept
 *      as a fallback so the flow YAML's `openLink` step still works
 *      if a future change reintroduces a debug deeplink handler.
 *
 * Source #1 is the path the self-hosted Maestro workflow uses today.
 * The Maestro flows therefore don't need a `runScript` + `openLink`
 * seed dance — they just `launchApp` and tap.
 */
export function isE2EMode(envValue: string | undefined = process.env.EXPO_PUBLIC_E2E_MODE): boolean {
  return envValue === '1';
}

export function mobileTokenEndpoint(apiUrl: string): string {
  return authEndpoint(apiUrl, 'mobile-token');
}

export type AuthRoute = 'options' | 'demo-token' | 'apple-token';

/** A sign-in endpoint that has no localhost fallbacks (see above for Google's). */
export function authRoute(apiUrl: string, name: AuthRoute): string {
  // The browser-test bundle has no API URL and calls its own origin, as tRPC
  // does there. On a phone a relative fetch fails, like any unreachable server.
  if (!apiUrl) return `/api/auth/${name}`;
  return authEndpoint(apiUrl, name);
}

function authEndpoint(apiUrl: string, name: string): string {
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    throw new Error('api_url_invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('api_url_invalid');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/auth/${name}`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function isExpoGoAuthUnsupported(appOwnership: string | null | undefined): boolean {
  return appOwnership === 'expo';
}

export const E2E_TOKEN_KEY = 'e2e.test-token';
export const E2E_USER_KEY = 'e2e.test-user';

export interface SecureStoreLike {
  getItemAsync: (key: string) => Promise<string | null>;
}

export interface LoadE2ETestSessionOptions {
  /** Override for `process.env.EXPO_PUBLIC_E2E_TEST_TOKEN` (testing). */
  bundledToken?: string | undefined;
  /** Override for `process.env.EXPO_PUBLIC_E2E_TEST_USER_JSON` (testing). */
  bundledUserJson?: string | undefined;
  /** Override for `process.env.EXPO_PUBLIC_E2E_SESSION_URL` (testing). */
  sessionUrl?: string | undefined;
}

/**
 * Read the Maestro-targeted test session. Tries the bundle-time env
 * vars first (the path the CI workflow uses) and falls through to
 * SecureStore (legacy path, still works if a deeplink handler is added).
 * The iPhone journey (e2e/ios-journey) asks a server on its own machine
 * instead, which lets one build sign in as more than one person.
 *
 * Returns null when neither source yields a token + a valid user blob,
 * so callers surface a sign-in error rather than silently signing in.
 */
export async function loadE2ETestSession(
  store: SecureStoreLike,
  options: LoadE2ETestSessionOptions = {},
): Promise<SessionData | null> {
  const bundledToken =
    options.bundledToken !== undefined
      ? options.bundledToken
      : process.env.EXPO_PUBLIC_E2E_TEST_TOKEN;
  const bundledUserJson =
    options.bundledUserJson !== undefined
      ? options.bundledUserJson
      : process.env.EXPO_PUBLIC_E2E_TEST_USER_JSON;
  const bundled = parseSession(bundledToken, bundledUserJson);
  if (bundled) return bundled;

  const sessionUrl =
    options.sessionUrl !== undefined ? options.sessionUrl : process.env.EXPO_PUBLIC_E2E_SESSION_URL;
  if (sessionUrl) {
    const answer = (await (await fetch(sessionUrl)).json()) as { token?: string; user?: unknown };
    return parseSession(answer.token, JSON.stringify(answer.user ?? null));
  }

  const [token, userJson] = await Promise.all([
    store.getItemAsync(E2E_TOKEN_KEY),
    store.getItemAsync(E2E_USER_KEY),
  ]);
  return parseSession(token, userJson);
}

function parseSession(
  token: string | null | undefined,
  userJson: string | null | undefined,
): SessionData | null {
  if (!token || !userJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(userJson);
  } catch {
    return null;
  }
  if (!isSessionUser(parsed)) return null;
  return { token, user: parsed };
}

function isSessionUser(value: unknown): value is SessionUser {
  if (typeof value !== 'object' || value === null) return false;
  const u = value as Record<string, unknown>;
  if (typeof u.id !== 'string' || u.id.length === 0) return false;
  if (typeof u.email !== 'string' || u.email.length === 0) return false;
  if (u.name !== null && typeof u.name !== 'string') return false;
  if (u.image !== null && typeof u.image !== 'string') return false;
  return true;
}

function isSessionData(value: unknown): value is SessionData {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.token !== 'string' || v.token.length === 0) return false;
  if (typeof v.user !== 'object' || v.user === null) return false;
  const u = v.user as Record<string, unknown>;
  if (typeof u.id !== 'string' || u.id.length === 0) return false;
  if (typeof u.email !== 'string' || u.email.length === 0) return false;
  if (u.name !== null && typeof u.name !== 'string') return false;
  if (u.image !== null && typeof u.image !== 'string') return false;
  return true;
}
