/**
 * Sign in with Apple, server side: the client secret, the code exchange the
 * iPhone app needs, and the token revocation Apple requires when an account
 * is deleted (TN3194).
 *
 * Off unless `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` are set.
 * One key serves both clients: the website signs in as `APPLE_WEB_CLIENT_ID`
 * (a Services ID) and the iPhone app as `APPLE_APP_CLIENT_ID` (its bundle id).
 */

import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { child } from '@showbook/observability';
import { readAppleTokens } from './apple-tokens';

const log = child({ component: 'api.apple' });

const ISSUER = 'https://appleid.apple.com';
const TIMEOUT_MS = 10_000;
// Someone is waiting on the delete sheet, and their account is already gone.
const REVOKE_TIMEOUT_MS = 4_000;
// Apple accepts up to six months. Each secret is signed for one use.
const SECRET_SECONDS = 10 * 60;

export interface AppleConfig {
  teamId: string;
  keyId: string;
  privateKey: KeyObject;
  webClientId: string;
  appClientId: string;
}

/** The .p8 file as pasted (with `\n` escapes) or as one base64 line. */
export function parsePrivateKey(raw: string): KeyObject {
  const text = raw.includes('BEGIN') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return createPrivateKey(text.replace(/\\n/g, '\n'));
}

let reportedBadKey = false;

/** Null when Sign in with Apple is not set up, or its key can't be read. */
export function appleConfig(env: NodeJS.ProcessEnv = process.env): AppleConfig | null {
  const { APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId, APPLE_PRIVATE_KEY: rawKey } = env;
  if (!teamId || !keyId || !rawKey) return null;
  try {
    return {
      teamId,
      keyId,
      privateKey: parsePrivateKey(rawKey),
      webClientId: env.APPLE_WEB_CLIENT_ID || 'me.ethanasm.showbook.web',
      appClientId: env.APPLE_APP_CLIENT_ID || 'me.ethanasm.showbook',
    };
  } catch {
    // The error text can quote the key, so it is not logged.
    if (!reportedBadKey) log.error({ event: 'apple.config_error' }, 'APPLE_PRIVATE_KEY is unreadable');
    reportedBadKey = true;
    return null;
  }
}

/** A JWT signed with one of our Apple keys. */
export function signAppleJwt(key: KeyObject, header: object, claims: object): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ alg: 'ES256', ...header })}.${part(claims)}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

/** The short-lived ES256 token Apple takes as a client secret. */
export function appleClientSecret(
  config: AppleConfig,
  clientId: string,
  now: number = Date.now(),
): string {
  const iat = Math.floor(now / 1000);
  return signAppleJwt(
    config.privateKey,
    { kid: config.keyId },
    { iss: config.teamId, iat, exp: iat + SECRET_SECONDS, aud: ISSUER, sub: clientId },
  );
}

function claimsOf(idToken: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
}

export interface AppleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  refreshToken: string | null;
}

/** The code was refused: expired, already used, or not ours. */
export class AppleCodeRejectedError extends Error {}

/**
 * Trade the one-time code from the iPhone's sign-in sheet for who it is. The
 * identity comes back from Apple over TLS in answer to our own signed
 * request, so its signature needs no separate check (OpenID Connect Core
 * 3.1.3.7), and a code works once, so a captured one can't be replayed.
 */
export async function exchangeAppleAppCode(
  config: AppleConfig,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AppleIdentity> {
  const res = await fetchImpl(`${ISSUER}/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.appClientId,
      client_secret: appleClientSecret(config, config.appClientId),
      code,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as {
    id_token?: unknown;
    refresh_token?: unknown;
    error?: unknown;
  } | null;
  if (body?.error === 'invalid_grant') throw new AppleCodeRejectedError('invalid_grant');
  if (!res.ok || typeof body?.id_token !== 'string') {
    // `invalid_client` here means the key, team or client id is wrong.
    throw new Error(`Apple token exchange failed: ${res.status} ${String(body?.error ?? '')}`.trim());
  }
  const claims = claimsOf(body.id_token);
  if (
    claims.iss !== ISSUER ||
    claims.aud !== config.appClientId ||
    typeof claims.sub !== 'string' ||
    typeof claims.email !== 'string'
  ) {
    throw new Error('Apple token exchange returned unexpected claims');
  }
  return {
    sub: claims.sub,
    email: claims.email,
    // Apple sends this as a boolean or as a string.
    emailVerified: String(claims.email_verified) === 'true',
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : null,
  };
}

/**
 * Tell Apple the account is gone, once per client that holds a token. Best
 * effort: a failure is logged and never stops the deletion, and the person can
 * still remove the app from their Apple Account settings.
 */
export async function revokeAppleAccount(
  storedTokens: string | null,
  userId: string,
  opts: { config?: AppleConfig | null; fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  const config = opts.config === undefined ? appleConfig() : opts.config;
  if (!config || !storedTokens) {
    log.warn(
      { event: 'apple.revoke_failed', userId, reason: config ? 'no_token' : 'not_configured' },
      'Apple sign-in was not revoked',
    );
    return false;
  }
  try {
    // Settled, so one that fails doesn't stop the others.
    const results = await Promise.allSettled(
      readAppleTokens(storedTokens, config.webClientId).map(async ({ clientId, token }) => {
        const res = await (opts.fetchImpl ?? fetch)(`${ISSUER}/auth/revoke`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            // A token can only be revoked by the client it was issued to.
            client_secret: appleClientSecret(config, clientId),
            token: token(),
            token_type_hint: 'refresh_token',
          }),
          signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Apple revoke answered ${res.status}`);
      }),
    );
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    log.info({ event: 'apple.revoked', userId }, 'Apple sign-in revoked');
    return true;
  } catch (err) {
    log.warn({ event: 'apple.revoke_failed', userId, reason: 'request', err }, 'Apple revoke failed');
    return false;
  }
}
