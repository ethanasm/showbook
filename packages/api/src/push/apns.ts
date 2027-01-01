/**
 * Apple's push service: one request per phone over HTTP/2, signed with our
 * key. Off until `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY` are set.
 */

import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';
import { child } from '@showbook/observability';

const log = child({ component: 'api.push', provider: 'apns' });

const TOPIC = 'me.ethanasm.showbook';
const TIMEOUT_MS = 10_000;
/** Apple wants a token between 20 and 60 minutes old. */
const TOKEN_MS = 50 * 60_000;

interface ApnsConfig {
  keyId: string;
  teamId: string;
  key: KeyObject;
  /** A stand-in for Apple, for tests. Never set in production. */
  origin: string | null;
}

let cached: { from: string; config: ApnsConfig | null } | null = null;

function apnsConfig(): ApnsConfig | null {
  const { APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_PRIVATE_KEY: pem, APNS_ORIGIN: origin } = process.env;
  if (!keyId || !teamId || !pem) return null;
  const from = [keyId, teamId, pem, origin].join('|');
  if (cached?.from === from) return cached.config;
  let config: ApnsConfig | null = null;
  try {
    config = { keyId, teamId, key: createPrivateKey(pem.replace(/\\n/g, '\n')), origin: origin || null };
  } catch {
    // Not the error: it can quote the key.
    log.error({ event: 'push.config_error', alert: 'action' }, 'APNS_PRIVATE_KEY is not a key, so push stays off');
  }
  cached = { from, config };
  return config;
}

export function pushConfigured(): boolean {
  return apnsConfig() !== null;
}

let bearer: { config: ApnsConfig; madeAt: number; value: string } | null = null;

function authorization(config: ApnsConfig, now = Date.now()): string {
  if (bearer?.config === config && now - bearer.madeAt < TOKEN_MS) return bearer.value;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ alg: 'ES256', kid: config.keyId })}.${part({ iss: config.teamId, iat: Math.floor(now / 1000) })}`;
  const signature = sign('sha256', Buffer.from(body), { key: config.key, dsaEncoding: 'ieee-p1363' });
  const value = `bearer ${body}.${signature.toString('base64url')}`;
  bearer = { config, madeAt: now, value };
  return value;
}

export interface PushMessage {
  token: string;
  sandbox: boolean;
  /** Two with the same id show as one on the phone, so sending again is harmless. */
  collapseId: string;
  expiresAt: Date;
  payload: object;
}

export type PushResult =
  | { kind: 'accepted' }
  /** This address is dead: the app was deleted, or it belongs to another build. */
  | { kind: 'gone'; reason: string }
  | { kind: 'retry'; reason: string }
  | { kind: 'refused'; reason: string };

const DEAD = new Set(['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic', 'ExpiredToken']);

export function readAnswer(status: number, reason: string): PushResult {
  if (status === 200) return { kind: 'accepted' };
  if (status === 410 || DEAD.has(reason)) return { kind: 'gone', reason };
  // 403 is our key, which someone can put right while the news is still news.
  if (status === 403 || status === 429 || status >= 500) return { kind: 'retry', reason };
  return { kind: 'refused', reason };
}

/** One connection for a run of messages. Close it when they are sent. */
export function openApns(): { send: (message: PushMessage) => Promise<PushResult>; close: () => void } {
  const config = apnsConfig();
  if (!config) throw new Error('Push is not configured');
  const sessions = new Map<string, ClientHttp2Session>();
  const sessionFor = (sandbox: boolean) => {
    const origin = config.origin ?? `https://api.${sandbox ? 'sandbox.' : ''}push.apple.com`;
    const open = sessions.get(origin);
    if (open && !open.closed && !open.destroyed) return open;
    const session = connect(origin);
    // Each request reports the failure itself; unhandled, this would end the process.
    session.on('error', () => {});
    sessions.set(origin, session);
    return session;
  };

  const send = (message: PushMessage) =>
    new Promise<PushResult>((resolve) => {
      let status = 0;
      let body = '';
      const session = sessionFor(message.sandbox);
      const request = session.request({
        ':method': 'POST',
        ':path': `/3/device/${message.token}`,
        authorization: authorization(config),
        'apns-topic': TOPIC,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-collapse-id': message.collapseId,
        'apns-expiration': String(Math.floor(message.expiresAt.getTime() / 1000)),
      });
      // On the whole attempt: the request's own timeout doesn't start until the
      // connection is up. A connection that said nothing is not used again.
      const timer = setTimeout(() => {
        resolve({ kind: 'retry', reason: 'NoAnswer' });
        session.destroy();
      }, TIMEOUT_MS);
      request.setEncoding('utf8');
      request.on('response', (headers) => (status = Number(headers[':status'])));
      request.on('data', (chunk: string) => (body += chunk));
      request.on('error', () => resolve({ kind: 'retry', reason: 'NoAnswer' }));
      request.on('close', () => {
        clearTimeout(timer);
        if (!status) return resolve({ kind: 'retry', reason: 'NoAnswer' });
        let reason = `HTTP${status}`;
        try {
          reason = String((JSON.parse(body) as { reason?: unknown }).reason ?? reason);
        } catch {
          // A success has no body.
        }
        resolve(readAnswer(status, reason));
      });
      request.end(JSON.stringify(message.payload));
    });

  return { send, close: () => sessions.forEach((session) => session.close()) };
}
